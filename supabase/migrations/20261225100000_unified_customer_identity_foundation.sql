-- Unified shopping customer identity foundation.
-- Additive only: legacy order-access and Khata tables remain intact.
-- Historical orders are deliberately NOT linked to accounts by mobile number.

create table public.store_customer_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (char_length(btrim(customer_name)) between 2 and 120),
  customer_mobile text not null unique check (customer_mobile ~ '^[0-9]{10,15}$'),
  pin_hash text not null,
  status text not null default 'active' check (status in ('active','suspended')),
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 100),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);

create index store_customer_accounts_created_idx
  on public.store_customer_accounts(created_at desc);

create table public.store_customer_sessions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.store_customer_accounts(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  platform text not null check (platform in ('web','android')),
  device_label text not null default 'Unknown device' check (char_length(device_label) between 1 and 120),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create index store_customer_sessions_customer_idx
  on public.store_customer_sessions(customer_id, expires_at desc);

create table public.store_customer_pin_reset_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.store_customer_accounts(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  request_channel text not null default 'customer_app' check (request_channel in ('website','customer_app')),
  admin_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  reset_token_hash text unique check (reset_token_hash is null or reset_token_hash ~ '^[0-9a-f]{64}

create index store_customer_pin_reset_pending_idx
  on public.store_customer_pin_reset_requests(status, created_at desc);
create index store_customer_pin_reset_customer_idx
  on public.store_customer_pin_reset_requests(customer_id, created_at desc);

-- Khata remains a separate permission. A link is created only after manual Admin verification.
create table public.store_customer_khata_links (
  id uuid primary key default gen_random_uuid(),
  customer_account_id uuid not null references public.store_customer_accounts(id) on delete cascade,
  khata_account_id uuid not null references public.store_debtor_customer_accounts(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  admin_note text,
  unique(customer_account_id),
  unique(khata_account_id)
);

-- Nullable compatibility link for NEW authenticated orders only.
-- Existing orders remain unclaimed until ownership is verified separately.
alter table public.store_orders
  add column customer_account_id uuid
  references public.store_customer_accounts(id) on delete set null;

create index store_orders_customer_account_created_idx
  on public.store_orders(customer_account_id, created_at desc)
  where customer_account_id is not null;

alter table public.store_customer_accounts enable row level security;
alter table public.store_customer_sessions enable row level security;
alter table public.store_customer_pin_reset_requests enable row level security;
alter table public.store_customer_khata_links enable row level security;

revoke all on public.store_customer_accounts from public, anon, authenticated;
revoke all on public.store_customer_sessions from public, anon, authenticated;
revoke all on public.store_customer_pin_reset_requests from public, anon, authenticated;
revoke all on public.store_customer_khata_links from public, anon, authenticated;
grant all on public.store_customer_accounts to service_role;
grant all on public.store_customer_sessions to service_role;
grant all on public.store_customer_pin_reset_requests to service_role;
grant all on public.store_customer_khata_links to service_role;

create or replace function public.service_store_customer_register(
  p_customer_name text,
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account_id uuid;
  v_session_id uuid;
begin
  if char_length(v_name) not between 2 and 120 then
    return jsonb_build_object('ok',false,'error','Naam 2 se 120 characters ka hona chahiye.');
  end if;
  if char_length(v_mobile) not between 10 and 15 then
    return jsonb_build_object('ok',false,'error','Valid mobile number enter karein.');
  end if;
  if coalesce(p_pin,'') !~ '^[0-9]{6}$' then
    return jsonb_build_object('ok',false,'error','PIN exactly 6 digits ka hona chahiye.');
  end if;
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Secure session details invalid hain.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
  if exists(select 1 from public.store_customer_accounts where customer_mobile=v_mobile) then
    return jsonb_build_object('ok',false,'code','ACCOUNT_EXISTS',
      'error','Is mobile number ka account pehle se hai. Login karein.');
  end if;

  insert into public.store_customer_accounts(customer_name,customer_mobile,pin_hash)
  values(v_name,v_mobile,extensions.crypt(p_pin,extensions.gen_salt('bf',12)))
  returning id into v_account_id;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account_id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts set last_login_at=now() where id=v_account_id;
  return jsonb_build_object('ok',true,'customer_id',v_account_id,'session_id',v_session_id,
    'customer_name',v_name,'customer_mobile',v_mobile,'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_login(
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account public.store_customer_accounts%rowtype;
  v_session_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_pin,'') !~ '^[0-9]{6}$'
     or coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;

  select * into v_account
  from public.store_customer_accounts
  where customer_mobile=v_mobile
  for update;

  if not found then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.locked_until is not null and v_account.locked_until>now() then
    return jsonb_build_object('ok',false,'locked_until',v_account.locked_until,
      'error','Bahut attempts hue. 15 minute baad try karein.');
  end if;
  if extensions.crypt(p_pin,v_account.pin_hash)<>v_account.pin_hash then
    update public.store_customer_accounts
    set failed_attempts=least(v_account.failed_attempts+1,100),
        locked_until=case when v_account.failed_attempts+1>=5
          then now()+interval '15 minutes' else null end,
        updated_at=now()
    where id=v_account.id;
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.status<>'active' then
    return jsonb_build_object('ok',false,'error','Account filhaal active nahi hai. Dukaan par sampark karein.');
  end if;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account.id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts
  set failed_attempts=0,locked_until=null,last_login_at=now(),updated_at=now()
  where id=v_account.id;

  return jsonb_build_object('ok',true,'customer_id',v_account.id,'session_id',v_session_id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_validate_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.store_customer_sessions%rowtype;
  v_account public.store_customer_accounts%rowtype;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Customer session invalid hai.');
  end if;

  select * into v_session from public.store_customer_sessions
  where token_hash=p_session_hash and revoked_at is null and expires_at>now()
  for update;
  if not found then return jsonb_build_object('ok',false,'error','Session expire ya revoke ho gaya. Dobara login karein.'); end if;

  select * into v_account from public.store_customer_accounts
  where id=v_session.customer_id and status='active';
  if not found then return jsonb_build_object('ok',false,'error','Customer account active nahi hai.'); end if;

  update public.store_customer_sessions set last_seen_at=now() where id=v_session.id;
  return jsonb_build_object('ok',true,'customer_id',v_account.id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'session_id',v_session.id,'platform',v_session.platform,'expires_at',v_session.expires_at);
end;
$$;

create or replace function public.service_store_customer_revoke_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Session invalid hai.');
  end if;
  update public.store_customer_sessions
  set revoked_at=now()
  where token_hash=p_session_hash and revoked_at is null;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.service_store_customer_request_pin_reset(
  p_customer_mobile text,
  p_request_channel text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_customer_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_request_channel,'') not in ('website','customer_app') then
    return jsonb_build_object('ok',true,
      'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pin-reset:'||v_mobile,0));
  select id into v_customer_id from public.store_customer_accounts
  where customer_mobile=v_mobile and status='active';

  if v_customer_id is not null and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and status='pending'
  ) and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and created_at>now()-interval '24 hours'
  ) then
    insert into public.store_customer_pin_reset_requests(customer_id,request_channel)
    values(v_customer_id,p_request_channel);
  end if;

  -- Same response whether or not the mobile number has an account.
  return jsonb_build_object('ok',true,
    'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
end;
$$;

create or replace function public.service_store_customer_issue_pin_reset(
  p_request_id uuid,
  p_admin_user_id uuid,
  p_reset_token_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then
    raise exception 'Admin access required.';
  end if;
  if coalesce(p_reset_token_hash,'') !~ '^[0-9a-f]{64}$' then
    raise exception 'Reset token invalid hai.';
  end if;

  update public.store_customer_pin_reset_requests
  set status='approved',reviewed_by=p_admin_user_id,reviewed_at=now(),
      reset_token_hash=p_reset_token_hash,
      reset_token_expires_at=now()+interval '15 minutes',
      reset_token_used_at=null
  where id=p_request_id and status='pending';
  if not found then raise exception 'Pending PIN reset request nahi mili.'; end if;

  return jsonb_build_object('ok',true,'expires_in_minutes',15);
end;
$$;

create or replace function public.service_store_customer_complete_pin_reset(
  p_customer_mobile text,
  p_reset_token_hash text,
  p_new_pin text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_request public.store_customer_pin_reset_requests%rowtype;
  v_customer_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_reset_token_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_new_pin,'') !~ '^[0-9]{6}$' then
    return jsonb_build_object('ok',false,'error','Reset details valid nahi hain.');
  end if;

  select id into v_customer_id from public.store_customer_accounts
  where customer_mobile=v_mobile and status='active';
  if not found then
    return jsonb_build_object('ok',false,'error','Reset code invalid ya expire ho gaya hai.');
  end if;

  select * into v_request
  from public.store_customer_pin_reset_requests
  where customer_id=v_customer_id and status='approved'
    and reset_token_hash=p_reset_token_hash
    and reset_token_used_at is null
    and reset_token_expires_at>now()
  order by reviewed_at desc
  limit 1
  for update;
  if not found then
    return jsonb_build_object('ok',false,'error','Reset code invalid ya expire ho gaya hai.');
  end if;

  update public.store_customer_accounts
  set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),
      failed_attempts=0,locked_until=null,updated_at=now()
  where id=v_customer_id;

  update public.store_customer_sessions
  set revoked_at=now()
  where customer_id=v_customer_id and revoked_at is null;

  update public.store_customer_pin_reset_requests
  set reset_token_used_at=now()
  where id=v_request.id;

  return jsonb_build_object('ok',true,'sessions_revoked',true);
end;
$$;

-- These RPCs are service-role-only; Edge Functions must authenticate customers/Admins first.
revoke all on function public.service_store_customer_register(text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_login(text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_validate_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_revoke_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_request_pin_reset(text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_issue_pin_reset(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_complete_pin_reset(text,text,text) from public, anon, authenticated;

grant execute on function public.service_store_customer_register(text,text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_login(text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_validate_session(text) to service_role;
grant execute on function public.service_store_customer_revoke_session(text) to service_role;
grant execute on function public.service_store_customer_request_pin_reset(text,text) to service_role;
grant execute on function public.service_store_customer_issue_pin_reset(uuid,uuid,text) to service_role;
grant execute on function public.service_store_customer_complete_pin_reset(text,text,text) to service_role;


-- Authenticated checkout wrapper. It derives customer name/mobile from the
-- validated account session and never trusts client-supplied identity fields.
create or replace function public.place_store_order_with_account_and_offer_and_delivery_slot(
  p_session_hash text,
  p_order_type text,
  p_delivery_address text,
  p_pickup_time text,
  p_payment_method text,
  p_customer_note text,
  p_items jsonb,
  p_customer_latitude double precision default null,
  p_customer_longitude double precision default null,
  p_claim_offer boolean default false,
  p_offer_id uuid default null,
  p_packing_preference jsonb default '{}'::jsonb,
  p_delivery_slot_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $
declare
  v_account public.store_customer_accounts%rowtype;
  v_result jsonb;
  v_order_id uuid;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}
  'Canonical shopping customer identity. PIN hashes and account records are accessed only by trusted server-side functions.';
comment on table public.store_customer_sessions is
  'Opaque revocable customer sessions; only SHA-256 token hashes are stored.';
comment on table public.store_customer_khata_links is
  'Explicit Admin-reviewed link between shopping identity and a separate Khata account.';
comment on column public.store_orders.customer_account_id is
  'Nullable canonical account owner for authenticated orders created after account rollout; legacy orders intentionally remain unclaimed.';
),
  reset_token_expires_at timestamptz,
  reset_token_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index store_customer_pin_reset_pending_idx
  on public.store_customer_pin_reset_requests(status, created_at desc);
create index store_customer_pin_reset_customer_idx
  on public.store_customer_pin_reset_requests(customer_id, created_at desc);

-- Khata remains a separate permission. A link is created only after manual Admin verification.
create table public.store_customer_khata_links (
  id uuid primary key default gen_random_uuid(),
  customer_account_id uuid not null references public.store_customer_accounts(id) on delete cascade,
  khata_account_id uuid not null references public.store_debtor_customer_accounts(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  admin_note text,
  unique(customer_account_id),
  unique(khata_account_id)
);

-- Nullable compatibility link for NEW authenticated orders only.
-- Existing orders remain unclaimed until ownership is verified separately.
alter table public.store_orders
  add column customer_account_id uuid
  references public.store_customer_accounts(id) on delete set null;

create index store_orders_customer_account_created_idx
  on public.store_orders(customer_account_id, created_at desc)
  where customer_account_id is not null;

alter table public.store_customer_accounts enable row level security;
alter table public.store_customer_sessions enable row level security;
alter table public.store_customer_pin_reset_requests enable row level security;
alter table public.store_customer_khata_links enable row level security;

revoke all on public.store_customer_accounts from public, anon, authenticated;
revoke all on public.store_customer_sessions from public, anon, authenticated;
revoke all on public.store_customer_pin_reset_requests from public, anon, authenticated;
revoke all on public.store_customer_khata_links from public, anon, authenticated;
grant all on public.store_customer_accounts to service_role;
grant all on public.store_customer_sessions to service_role;
grant all on public.store_customer_pin_reset_requests to service_role;
grant all on public.store_customer_khata_links to service_role;

create or replace function public.service_store_customer_register(
  p_customer_name text,
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account_id uuid;
  v_session_id uuid;
begin
  if char_length(v_name) not between 2 and 120 then
    return jsonb_build_object('ok',false,'error','Naam 2 se 120 characters ka hona chahiye.');
  end if;
  if char_length(v_mobile) not between 10 and 15 then
    return jsonb_build_object('ok',false,'error','Valid mobile number enter karein.');
  end if;
  if coalesce(p_pin,'') !~ '^[0-9]{6}$' then
    return jsonb_build_object('ok',false,'error','PIN exactly 6 digits ka hona chahiye.');
  end if;
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Secure session details invalid hain.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
  if exists(select 1 from public.store_customer_accounts where customer_mobile=v_mobile) then
    return jsonb_build_object('ok',false,'code','ACCOUNT_EXISTS',
      'error','Is mobile number ka account pehle se hai. Login karein.');
  end if;

  insert into public.store_customer_accounts(customer_name,customer_mobile,pin_hash)
  values(v_name,v_mobile,extensions.crypt(p_pin,extensions.gen_salt('bf',12)))
  returning id into v_account_id;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account_id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts set last_login_at=now() where id=v_account_id;
  return jsonb_build_object('ok',true,'customer_id',v_account_id,'session_id',v_session_id,
    'customer_name',v_name,'customer_mobile',v_mobile,'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_login(
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account public.store_customer_accounts%rowtype;
  v_session_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_pin,'') !~ '^[0-9]{6}$'
     or coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;

  select * into v_account
  from public.store_customer_accounts
  where customer_mobile=v_mobile
  for update;

  if not found then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.locked_until is not null and v_account.locked_until>now() then
    return jsonb_build_object('ok',false,'locked_until',v_account.locked_until,
      'error','Bahut attempts hue. 15 minute baad try karein.');
  end if;
  if extensions.crypt(p_pin,v_account.pin_hash)<>v_account.pin_hash then
    update public.store_customer_accounts
    set failed_attempts=least(v_account.failed_attempts+1,100),
        locked_until=case when v_account.failed_attempts+1>=5
          then now()+interval '15 minutes' else null end,
        updated_at=now()
    where id=v_account.id;
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.status<>'active' then
    return jsonb_build_object('ok',false,'error','Account filhaal active nahi hai. Dukaan par sampark karein.');
  end if;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account.id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts
  set failed_attempts=0,locked_until=null,last_login_at=now(),updated_at=now()
  where id=v_account.id;

  return jsonb_build_object('ok',true,'customer_id',v_account.id,'session_id',v_session_id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_validate_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.store_customer_sessions%rowtype;
  v_account public.store_customer_accounts%rowtype;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Customer session invalid hai.');
  end if;

  select * into v_session from public.store_customer_sessions
  where token_hash=p_session_hash and revoked_at is null and expires_at>now()
  for update;
  if not found then return jsonb_build_object('ok',false,'error','Session expire ya revoke ho gaya. Dobara login karein.'); end if;

  select * into v_account from public.store_customer_accounts
  where id=v_session.customer_id and status='active';
  if not found then return jsonb_build_object('ok',false,'error','Customer account active nahi hai.'); end if;

  update public.store_customer_sessions set last_seen_at=now() where id=v_session.id;
  return jsonb_build_object('ok',true,'customer_id',v_account.id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'session_id',v_session.id,'platform',v_session.platform,'expires_at',v_session.expires_at);
end;
$$;

create or replace function public.service_store_customer_revoke_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Session invalid hai.');
  end if;
  update public.store_customer_sessions
  set revoked_at=now()
  where token_hash=p_session_hash and revoked_at is null;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.service_store_customer_request_pin_reset(
  p_customer_mobile text,
  p_request_channel text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_customer_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_request_channel,'') not in ('website','customer_app') then
    return jsonb_build_object('ok',true,
      'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pin-reset:'||v_mobile,0));
  select id into v_customer_id from public.store_customer_accounts
  where customer_mobile=v_mobile and status='active';

  if v_customer_id is not null and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and status='pending'
  ) and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and created_at>now()-interval '24 hours'
  ) then
    insert into public.store_customer_pin_reset_requests(customer_id,request_channel)
    values(v_customer_id,p_request_channel);
  end if;

  -- Same response whether or not the mobile number has an account.
  return jsonb_build_object('ok',true,
    'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
end;
$$;

create or replace function public.service_store_customer_reset_pin(
  p_customer_id uuid,
  p_new_pin text,
  p_admin_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then
    raise exception 'Admin access required.';
  end if;
  if coalesce(p_new_pin,'') !~ '^[0-9]{6}$' then
    raise exception 'PIN exactly 6 digits ka hona chahiye.';
  end if;

  update public.store_customer_accounts
  set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),
      failed_attempts=0,locked_until=null,updated_at=now()
  where id=p_customer_id and status='active';
  if not found then raise exception 'Active customer account nahi mila.'; end if;

  update public.store_customer_sessions
  set revoked_at=now()
  where customer_id=p_customer_id and revoked_at is null;

  update public.store_customer_pin_reset_requests
  set status='approved',reviewed_by=p_admin_user_id,reviewed_at=now()
  where customer_id=p_customer_id and status='pending';

  return jsonb_build_object('ok',true,'sessions_revoked',true);
end;
$$;

-- These RPCs are service-role-only; Edge Functions must authenticate customers/Admins first.
revoke all on function public.service_store_customer_register(text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_login(text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_validate_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_revoke_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_request_pin_reset(text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_reset_pin(uuid,text,uuid) from public, anon, authenticated;

grant execute on function public.service_store_customer_register(text,text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_login(text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_validate_session(text) to service_role;
grant execute on function public.service_store_customer_revoke_session(text) to service_role;
grant execute on function public.service_store_customer_request_pin_reset(text,text) to service_role;
grant execute on function public.service_store_customer_reset_pin(uuid,text,uuid) to service_role;


-- Claim only legacy orders already protected by the same high-entropy device key.
-- Mobile number alone is never sufficient to attach historical orders.
create or replace function public.service_store_customer_claim_legacy_orders(
  p_session_hash text,
  p_access_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $
declare
  v_account public.store_customer_accounts%rowtype;
  v_key_hash text;
  v_claimed integer := 0;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}
  'Canonical shopping customer identity. PIN hashes and account records are accessed only by trusted server-side functions.';
comment on table public.store_customer_sessions is
  'Opaque revocable customer sessions; only SHA-256 token hashes are stored.';
comment on table public.store_customer_khata_links is
  'Explicit Admin-reviewed link between shopping identity and a separate Khata account.';
comment on column public.store_orders.customer_account_id is
  'Nullable canonical account owner for authenticated orders created after account rollout; legacy orders intentionally remain unclaimed.';
 then
    raise exception 'Customer login required. Dobara login karein.';
  end if;

  select a.* into v_account
  from public.store_customer_sessions s
  join public.store_customer_accounts a on a.id=s.customer_id
  where s.token_hash=p_session_hash
    and s.revoked_at is null
    and s.expires_at>now()
    and a.status='active'
  for update of s;

  if not found then
    raise exception 'Customer session expire ya revoke ho gaya. Dobara login karein.';
  end if;

  v_result:=public.place_store_order_with_offer_and_delivery_slot(
    v_account.customer_name,
    v_account.customer_mobile,
    p_order_type,
    p_delivery_address,
    p_pickup_time,
    p_payment_method,
    p_customer_note,
    p_items,
    p_customer_latitude,
    p_customer_longitude,
    coalesce(p_claim_offer,false),
    p_offer_id,
    coalesce(p_packing_preference,'{}'::jsonb),
    p_delivery_slot_id
  );

  v_order_id:=(v_result->>'order_id')::uuid;
  update public.store_orders
  set customer_account_id=v_account.id
  where id=v_order_id;

  if not found then
    raise exception 'Order account ownership link save nahi hua.';
  end if;

  update public.store_customer_sessions set last_seen_at=now()
  where token_hash=p_session_hash and revoked_at is null;

  return v_result||jsonb_build_object('customer_account_id',v_account.id);
end;
$;

revoke all on function public.place_store_order_with_account_and_offer_and_delivery_slot(
  text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) from public, authenticated;
grant execute on function public.place_store_order_with_account_and_offer_and_delivery_slot(
  text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) to anon, authenticated;

comment on table public.store_customer_accounts is
  'Canonical shopping customer identity. PIN hashes and account records are accessed only by trusted server-side functions.';
comment on table public.store_customer_sessions is
  'Opaque revocable customer sessions; only SHA-256 token hashes are stored.';
comment on table public.store_customer_khata_links is
  'Explicit Admin-reviewed link between shopping identity and a separate Khata account.';
comment on column public.store_orders.customer_account_id is
  'Nullable canonical account owner for authenticated orders created after account rollout; legacy orders intentionally remain unclaimed.';
),
  reset_token_expires_at timestamptz,
  reset_token_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index store_customer_pin_reset_pending_idx
  on public.store_customer_pin_reset_requests(status, created_at desc);
create index store_customer_pin_reset_customer_idx
  on public.store_customer_pin_reset_requests(customer_id, created_at desc);

-- Khata remains a separate permission. A link is created only after manual Admin verification.
create table public.store_customer_khata_links (
  id uuid primary key default gen_random_uuid(),
  customer_account_id uuid not null references public.store_customer_accounts(id) on delete cascade,
  khata_account_id uuid not null references public.store_debtor_customer_accounts(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  admin_note text,
  unique(customer_account_id),
  unique(khata_account_id)
);

-- Nullable compatibility link for NEW authenticated orders only.
-- Existing orders remain unclaimed until ownership is verified separately.
alter table public.store_orders
  add column customer_account_id uuid
  references public.store_customer_accounts(id) on delete set null;

create index store_orders_customer_account_created_idx
  on public.store_orders(customer_account_id, created_at desc)
  where customer_account_id is not null;

alter table public.store_customer_accounts enable row level security;
alter table public.store_customer_sessions enable row level security;
alter table public.store_customer_pin_reset_requests enable row level security;
alter table public.store_customer_khata_links enable row level security;

revoke all on public.store_customer_accounts from public, anon, authenticated;
revoke all on public.store_customer_sessions from public, anon, authenticated;
revoke all on public.store_customer_pin_reset_requests from public, anon, authenticated;
revoke all on public.store_customer_khata_links from public, anon, authenticated;
grant all on public.store_customer_accounts to service_role;
grant all on public.store_customer_sessions to service_role;
grant all on public.store_customer_pin_reset_requests to service_role;
grant all on public.store_customer_khata_links to service_role;

create or replace function public.service_store_customer_register(
  p_customer_name text,
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account_id uuid;
  v_session_id uuid;
begin
  if char_length(v_name) not between 2 and 120 then
    return jsonb_build_object('ok',false,'error','Naam 2 se 120 characters ka hona chahiye.');
  end if;
  if char_length(v_mobile) not between 10 and 15 then
    return jsonb_build_object('ok',false,'error','Valid mobile number enter karein.');
  end if;
  if coalesce(p_pin,'') !~ '^[0-9]{6}$' then
    return jsonb_build_object('ok',false,'error','PIN exactly 6 digits ka hona chahiye.');
  end if;
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Secure session details invalid hain.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
  if exists(select 1 from public.store_customer_accounts where customer_mobile=v_mobile) then
    return jsonb_build_object('ok',false,'code','ACCOUNT_EXISTS',
      'error','Is mobile number ka account pehle se hai. Login karein.');
  end if;

  insert into public.store_customer_accounts(customer_name,customer_mobile,pin_hash)
  values(v_name,v_mobile,extensions.crypt(p_pin,extensions.gen_salt('bf',12)))
  returning id into v_account_id;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account_id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts set last_login_at=now() where id=v_account_id;
  return jsonb_build_object('ok',true,'customer_id',v_account_id,'session_id',v_session_id,
    'customer_name',v_name,'customer_mobile',v_mobile,'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_login(
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account public.store_customer_accounts%rowtype;
  v_session_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_pin,'') !~ '^[0-9]{6}$'
     or coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;

  select * into v_account
  from public.store_customer_accounts
  where customer_mobile=v_mobile
  for update;

  if not found then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.locked_until is not null and v_account.locked_until>now() then
    return jsonb_build_object('ok',false,'locked_until',v_account.locked_until,
      'error','Bahut attempts hue. 15 minute baad try karein.');
  end if;
  if extensions.crypt(p_pin,v_account.pin_hash)<>v_account.pin_hash then
    update public.store_customer_accounts
    set failed_attempts=least(v_account.failed_attempts+1,100),
        locked_until=case when v_account.failed_attempts+1>=5
          then now()+interval '15 minutes' else null end,
        updated_at=now()
    where id=v_account.id;
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.status<>'active' then
    return jsonb_build_object('ok',false,'error','Account filhaal active nahi hai. Dukaan par sampark karein.');
  end if;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account.id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts
  set failed_attempts=0,locked_until=null,last_login_at=now(),updated_at=now()
  where id=v_account.id;

  return jsonb_build_object('ok',true,'customer_id',v_account.id,'session_id',v_session_id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_validate_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.store_customer_sessions%rowtype;
  v_account public.store_customer_accounts%rowtype;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Customer session invalid hai.');
  end if;

  select * into v_session from public.store_customer_sessions
  where token_hash=p_session_hash and revoked_at is null and expires_at>now()
  for update;
  if not found then return jsonb_build_object('ok',false,'error','Session expire ya revoke ho gaya. Dobara login karein.'); end if;

  select * into v_account from public.store_customer_accounts
  where id=v_session.customer_id and status='active';
  if not found then return jsonb_build_object('ok',false,'error','Customer account active nahi hai.'); end if;

  update public.store_customer_sessions set last_seen_at=now() where id=v_session.id;
  return jsonb_build_object('ok',true,'customer_id',v_account.id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'session_id',v_session.id,'platform',v_session.platform,'expires_at',v_session.expires_at);
end;
$$;

create or replace function public.service_store_customer_revoke_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Session invalid hai.');
  end if;
  update public.store_customer_sessions
  set revoked_at=now()
  where token_hash=p_session_hash and revoked_at is null;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.service_store_customer_request_pin_reset(
  p_customer_mobile text,
  p_request_channel text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_customer_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_request_channel,'') not in ('website','customer_app') then
    return jsonb_build_object('ok',true,
      'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pin-reset:'||v_mobile,0));
  select id into v_customer_id from public.store_customer_accounts
  where customer_mobile=v_mobile and status='active';

  if v_customer_id is not null and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and status='pending'
  ) and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and created_at>now()-interval '24 hours'
  ) then
    insert into public.store_customer_pin_reset_requests(customer_id,request_channel)
    values(v_customer_id,p_request_channel);
  end if;

  -- Same response whether or not the mobile number has an account.
  return jsonb_build_object('ok',true,
    'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
end;
$$;

create or replace function public.service_store_customer_reset_pin(
  p_customer_id uuid,
  p_new_pin text,
  p_admin_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then
    raise exception 'Admin access required.';
  end if;
  if coalesce(p_new_pin,'') !~ '^[0-9]{6}$' then
    raise exception 'PIN exactly 6 digits ka hona chahiye.';
  end if;

  update public.store_customer_accounts
  set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),
      failed_attempts=0,locked_until=null,updated_at=now()
  where id=p_customer_id and status='active';
  if not found then raise exception 'Active customer account nahi mila.'; end if;

  update public.store_customer_sessions
  set revoked_at=now()
  where customer_id=p_customer_id and revoked_at is null;

  update public.store_customer_pin_reset_requests
  set status='approved',reviewed_by=p_admin_user_id,reviewed_at=now()
  where customer_id=p_customer_id and status='pending';

  return jsonb_build_object('ok',true,'sessions_revoked',true);
end;
$$;

-- These RPCs are service-role-only; Edge Functions must authenticate customers/Admins first.
revoke all on function public.service_store_customer_register(text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_login(text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_validate_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_revoke_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_request_pin_reset(text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_reset_pin(uuid,text,uuid) from public, anon, authenticated;

grant execute on function public.service_store_customer_register(text,text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_login(text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_validate_session(text) to service_role;
grant execute on function public.service_store_customer_revoke_session(text) to service_role;
grant execute on function public.service_store_customer_request_pin_reset(text,text) to service_role;
grant execute on function public.service_store_customer_reset_pin(uuid,text,uuid) to service_role;

comment on table public.store_customer_accounts is
  'Canonical shopping customer identity. PIN hashes and account records are accessed only by trusted server-side functions.';
comment on table public.store_customer_sessions is
  'Opaque revocable customer sessions; only SHA-256 token hashes are stored.';
comment on table public.store_customer_khata_links is
  'Explicit Admin-reviewed link between shopping identity and a separate Khata account.';
comment on column public.store_orders.customer_account_id is
  'Nullable canonical account owner for authenticated orders created after account rollout; legacy orders intentionally remain unclaimed.';

     or char_length(coalesce(p_access_key,''))<32 then
    return jsonb_build_object('ok',false,'error','Customer verification invalid hai.');
  end if;

  select a.* into v_account
  from public.store_customer_sessions s
  join public.store_customer_accounts a on a.id=s.customer_id
  where s.token_hash=p_session_hash and s.revoked_at is null
    and s.expires_at>now() and a.status='active';
  if not found then
    return jsonb_build_object('ok',false,'error','Customer session expire ya revoke ho gaya.');
  end if;

  v_key_hash:=encode(extensions.digest(p_access_key,'sha256'),'hex');
  update public.store_orders o
  set customer_account_id=v_account.id
  where (o.customer_account_id is null or o.customer_account_id=v_account.id)
    and regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=v_account.customer_mobile
    and exists(
      select 1 from public.store_customer_order_access a
      where a.order_id=o.id
        and a.access_key_hash=v_key_hash
        and regexp_replace(coalesce(a.customer_mobile,''),'[^0-9]','','g')=v_account.customer_mobile
    );
  get diagnostics v_claimed=row_count;
  return jsonb_build_object('ok',true,'claimed_orders',v_claimed);
end;
$;

revoke all on function public.service_store_customer_claim_legacy_orders(text,text) from public, anon, authenticated;
grant execute on function public.service_store_customer_claim_legacy_orders(text,text) to service_role;

comment on table public.store_customer_accounts is
  'Canonical shopping customer identity. PIN hashes and account records are accessed only by trusted server-side functions.';
comment on table public.store_customer_sessions is
  'Opaque revocable customer sessions; only SHA-256 token hashes are stored.';
comment on table public.store_customer_khata_links is
  'Explicit Admin-reviewed link between shopping identity and a separate Khata account.';
comment on column public.store_orders.customer_account_id is
  'Nullable canonical account owner for authenticated orders created after account rollout; legacy orders intentionally remain unclaimed.';
 then
    raise exception 'Customer login required. Dobara login karein.';
  end if;

  select a.* into v_account
  from public.store_customer_sessions s
  join public.store_customer_accounts a on a.id=s.customer_id
  where s.token_hash=p_session_hash
    and s.revoked_at is null
    and s.expires_at>now()
    and a.status='active'
  for update of s;

  if not found then
    raise exception 'Customer session expire ya revoke ho gaya. Dobara login karein.';
  end if;

  v_result:=public.place_store_order_with_offer_and_delivery_slot(
    v_account.customer_name,
    v_account.customer_mobile,
    p_order_type,
    p_delivery_address,
    p_pickup_time,
    p_payment_method,
    p_customer_note,
    p_items,
    p_customer_latitude,
    p_customer_longitude,
    coalesce(p_claim_offer,false),
    p_offer_id,
    coalesce(p_packing_preference,'{}'::jsonb),
    p_delivery_slot_id
  );

  v_order_id:=(v_result->>'order_id')::uuid;
  update public.store_orders
  set customer_account_id=v_account.id
  where id=v_order_id;

  if not found then
    raise exception 'Order account ownership link save nahi hua.';
  end if;

  update public.store_customer_sessions set last_seen_at=now()
  where token_hash=p_session_hash and revoked_at is null;

  return v_result||jsonb_build_object('customer_account_id',v_account.id);
end;
$;

revoke all on function public.place_store_order_with_account_and_offer_and_delivery_slot(
  text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) from public, authenticated;
grant execute on function public.place_store_order_with_account_and_offer_and_delivery_slot(
  text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) to anon, authenticated;

comment on table public.store_customer_accounts is
  'Canonical shopping customer identity. PIN hashes and account records are accessed only by trusted server-side functions.';
comment on table public.store_customer_sessions is
  'Opaque revocable customer sessions; only SHA-256 token hashes are stored.';
comment on table public.store_customer_khata_links is
  'Explicit Admin-reviewed link between shopping identity and a separate Khata account.';
comment on column public.store_orders.customer_account_id is
  'Nullable canonical account owner for authenticated orders created after account rollout; legacy orders intentionally remain unclaimed.';
),
  reset_token_expires_at timestamptz,
  reset_token_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index store_customer_pin_reset_pending_idx
  on public.store_customer_pin_reset_requests(status, created_at desc);
create index store_customer_pin_reset_customer_idx
  on public.store_customer_pin_reset_requests(customer_id, created_at desc);

-- Khata remains a separate permission. A link is created only after manual Admin verification.
create table public.store_customer_khata_links (
  id uuid primary key default gen_random_uuid(),
  customer_account_id uuid not null references public.store_customer_accounts(id) on delete cascade,
  khata_account_id uuid not null references public.store_debtor_customer_accounts(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  admin_note text,
  unique(customer_account_id),
  unique(khata_account_id)
);

-- Nullable compatibility link for NEW authenticated orders only.
-- Existing orders remain unclaimed until ownership is verified separately.
alter table public.store_orders
  add column customer_account_id uuid
  references public.store_customer_accounts(id) on delete set null;

create index store_orders_customer_account_created_idx
  on public.store_orders(customer_account_id, created_at desc)
  where customer_account_id is not null;

alter table public.store_customer_accounts enable row level security;
alter table public.store_customer_sessions enable row level security;
alter table public.store_customer_pin_reset_requests enable row level security;
alter table public.store_customer_khata_links enable row level security;

revoke all on public.store_customer_accounts from public, anon, authenticated;
revoke all on public.store_customer_sessions from public, anon, authenticated;
revoke all on public.store_customer_pin_reset_requests from public, anon, authenticated;
revoke all on public.store_customer_khata_links from public, anon, authenticated;
grant all on public.store_customer_accounts to service_role;
grant all on public.store_customer_sessions to service_role;
grant all on public.store_customer_pin_reset_requests to service_role;
grant all on public.store_customer_khata_links to service_role;

create or replace function public.service_store_customer_register(
  p_customer_name text,
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account_id uuid;
  v_session_id uuid;
begin
  if char_length(v_name) not between 2 and 120 then
    return jsonb_build_object('ok',false,'error','Naam 2 se 120 characters ka hona chahiye.');
  end if;
  if char_length(v_mobile) not between 10 and 15 then
    return jsonb_build_object('ok',false,'error','Valid mobile number enter karein.');
  end if;
  if coalesce(p_pin,'') !~ '^[0-9]{6}$' then
    return jsonb_build_object('ok',false,'error','PIN exactly 6 digits ka hona chahiye.');
  end if;
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Secure session details invalid hain.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
  if exists(select 1 from public.store_customer_accounts where customer_mobile=v_mobile) then
    return jsonb_build_object('ok',false,'code','ACCOUNT_EXISTS',
      'error','Is mobile number ka account pehle se hai. Login karein.');
  end if;

  insert into public.store_customer_accounts(customer_name,customer_mobile,pin_hash)
  values(v_name,v_mobile,extensions.crypt(p_pin,extensions.gen_salt('bf',12)))
  returning id into v_account_id;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account_id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts set last_login_at=now() where id=v_account_id;
  return jsonb_build_object('ok',true,'customer_id',v_account_id,'session_id',v_session_id,
    'customer_name',v_name,'customer_mobile',v_mobile,'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_login(
  p_customer_mobile text,
  p_pin text,
  p_session_hash text,
  p_platform text,
  p_device_label text default 'Customer device'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account public.store_customer_accounts%rowtype;
  v_session_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_pin,'') !~ '^[0-9]{6}$'
     or coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_platform,'') not in ('web','android') then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;

  select * into v_account
  from public.store_customer_accounts
  where customer_mobile=v_mobile
  for update;

  if not found then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.locked_until is not null and v_account.locked_until>now() then
    return jsonb_build_object('ok',false,'locked_until',v_account.locked_until,
      'error','Bahut attempts hue. 15 minute baad try karein.');
  end if;
  if extensions.crypt(p_pin,v_account.pin_hash)<>v_account.pin_hash then
    update public.store_customer_accounts
    set failed_attempts=least(v_account.failed_attempts+1,100),
        locked_until=case when v_account.failed_attempts+1>=5
          then now()+interval '15 minutes' else null end,
        updated_at=now()
    where id=v_account.id;
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.status<>'active' then
    return jsonb_build_object('ok',false,'error','Account filhaal active nahi hai. Dukaan par sampark karein.');
  end if;

  insert into public.store_customer_sessions(customer_id,token_hash,platform,device_label,expires_at)
  values(v_account.id,p_session_hash,p_platform,
    left(coalesce(nullif(btrim(p_device_label),''),'Customer device'),120),
    now()+interval '180 days')
  returning id into v_session_id;

  update public.store_customer_accounts
  set failed_attempts=0,locked_until=null,last_login_at=now(),updated_at=now()
  where id=v_account.id;

  return jsonb_build_object('ok',true,'customer_id',v_account.id,'session_id',v_session_id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'expires_in_days',180);
end;
$$;

create or replace function public.service_store_customer_validate_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.store_customer_sessions%rowtype;
  v_account public.store_customer_accounts%rowtype;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Customer session invalid hai.');
  end if;

  select * into v_session from public.store_customer_sessions
  where token_hash=p_session_hash and revoked_at is null and expires_at>now()
  for update;
  if not found then return jsonb_build_object('ok',false,'error','Session expire ya revoke ho gaya. Dobara login karein.'); end if;

  select * into v_account from public.store_customer_accounts
  where id=v_session.customer_id and status='active';
  if not found then return jsonb_build_object('ok',false,'error','Customer account active nahi hai.'); end if;

  update public.store_customer_sessions set last_seen_at=now() where id=v_session.id;
  return jsonb_build_object('ok',true,'customer_id',v_account.id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile,
    'session_id',v_session.id,'platform',v_session.platform,'expires_at',v_session.expires_at);
end;
$$;

create or replace function public.service_store_customer_revoke_session(
  p_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Session invalid hai.');
  end if;
  update public.store_customer_sessions
  set revoked_at=now()
  where token_hash=p_session_hash and revoked_at is null;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.service_store_customer_request_pin_reset(
  p_customer_mobile text,
  p_request_channel text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_customer_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_request_channel,'') not in ('website','customer_app') then
    return jsonb_build_object('ok',true,
      'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pin-reset:'||v_mobile,0));
  select id into v_customer_id from public.store_customer_accounts
  where customer_mobile=v_mobile and status='active';

  if v_customer_id is not null and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and status='pending'
  ) and not exists(
    select 1 from public.store_customer_pin_reset_requests
    where customer_id=v_customer_id
      and created_at>now()-interval '24 hours'
  ) then
    insert into public.store_customer_pin_reset_requests(customer_id,request_channel)
    values(v_customer_id,p_request_channel);
  end if;

  -- Same response whether or not the mobile number has an account.
  return jsonb_build_object('ok',true,
    'message','Agar account maujood hai to Admin ko reset request bhej di gayi hai.');
end;
$$;

create or replace function public.service_store_customer_reset_pin(
  p_customer_id uuid,
  p_new_pin text,
  p_admin_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then
    raise exception 'Admin access required.';
  end if;
  if coalesce(p_new_pin,'') !~ '^[0-9]{6}$' then
    raise exception 'PIN exactly 6 digits ka hona chahiye.';
  end if;

  update public.store_customer_accounts
  set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),
      failed_attempts=0,locked_until=null,updated_at=now()
  where id=p_customer_id and status='active';
  if not found then raise exception 'Active customer account nahi mila.'; end if;

  update public.store_customer_sessions
  set revoked_at=now()
  where customer_id=p_customer_id and revoked_at is null;

  update public.store_customer_pin_reset_requests
  set status='approved',reviewed_by=p_admin_user_id,reviewed_at=now()
  where customer_id=p_customer_id and status='pending';

  return jsonb_build_object('ok',true,'sessions_revoked',true);
end;
$$;

-- These RPCs are service-role-only; Edge Functions must authenticate customers/Admins first.
revoke all on function public.service_store_customer_register(text,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_login(text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_validate_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_revoke_session(text) from public, anon, authenticated;
revoke all on function public.service_store_customer_request_pin_reset(text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_reset_pin(uuid,text,uuid) from public, anon, authenticated;

grant execute on function public.service_store_customer_register(text,text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_login(text,text,text,text,text) to service_role;
grant execute on function public.service_store_customer_validate_session(text) to service_role;
grant execute on function public.service_store_customer_revoke_session(text) to service_role;
grant execute on function public.service_store_customer_request_pin_reset(text,text) to service_role;
grant execute on function public.service_store_customer_reset_pin(uuid,text,uuid) to service_role;

comment on table public.store_customer_accounts is
  'Canonical shopping customer identity. PIN hashes and account records are accessed only by trusted server-side functions.';
comment on table public.store_customer_sessions is
  'Opaque revocable customer sessions; only SHA-256 token hashes are stored.';
comment on table public.store_customer_khata_links is
  'Explicit Admin-reviewed link between shopping identity and a separate Khata account.';
comment on column public.store_orders.customer_account_id is
  'Nullable canonical account owner for authenticated orders created after account rollout; legacy orders intentionally remain unclaimed.';
