-- Customer self-service Khata: PIN-backed accounts, remembered devices and admin-approved requests.
-- Customer data is accessed only through the customer-khata Edge Function.
create table if not exists public.store_debtor_customer_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (char_length(btrim(customer_name)) between 2 and 120),
  customer_mobile text not null unique check (customer_mobile ~ '^[0-9]{10,15}$'),
  pin_hash text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 100),
  locked_until timestamptz,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);
create index if not exists store_debtor_customer_accounts_status_created_idx
  on public.store_debtor_customer_accounts(status, created_at desc);

create table if not exists public.store_debtor_customer_sessions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.store_debtor_customer_accounts(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create index if not exists store_debtor_customer_sessions_customer_idx
  on public.store_debtor_customer_sessions(customer_id, expires_at desc);

create table if not exists public.store_debtor_customer_requests (
  id uuid primary key default gen_random_uuid(),
  client_request_id uuid not null unique,
  customer_id uuid not null references public.store_debtor_customer_accounts(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0 and amount <= 10000),
  description text not null default 'Customer self-entry' check (char_length(btrim(description)) between 2 and 160),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  admin_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  ledger_entry_id uuid references public.store_debtor_ledger(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index if not exists store_debtor_customer_requests_status_created_idx
  on public.store_debtor_customer_requests(status, created_at desc);
create index if not exists store_debtor_customer_requests_customer_created_idx
  on public.store_debtor_customer_requests(customer_id, created_at desc);

alter table public.store_debtor_customer_accounts enable row level security;
alter table public.store_debtor_customer_sessions enable row level security;
alter table public.store_debtor_customer_requests enable row level security;

drop policy if exists "Admins read debtor customer accounts" on public.store_debtor_customer_accounts;
create policy "Admins read debtor customer accounts"
  on public.store_debtor_customer_accounts for select to authenticated
  using (public.is_store_admin());

drop policy if exists "Admins read debtor customer requests" on public.store_debtor_customer_requests;
create policy "Admins read debtor customer requests"
  on public.store_debtor_customer_requests for select to authenticated
  using (public.is_store_admin());

revoke all on public.store_debtor_customer_accounts from anon, authenticated;
revoke all on public.store_debtor_customer_sessions from anon, authenticated;
revoke all on public.store_debtor_customer_requests from anon, authenticated;
grant select on public.store_debtor_customer_accounts, public.store_debtor_customer_requests to authenticated;

-- All customer PIN/session operations are callable only by the server-side Edge Function.
create or replace function public.service_customer_khata_register(
  p_customer_name text, p_customer_mobile text, p_pin text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_existing public.store_debtor_customer_accounts%rowtype;
begin
  if char_length(v_name) not between 2 and 120 then raise exception 'Naam 2-120 characters ka hona chahiye.'; end if;
  if char_length(v_mobile) not between 10 and 15 then raise exception 'Valid mobile number enter karein.'; end if;
  if coalesce(p_pin,'') !~ '^[0-9]{6}$' then raise exception 'PIN exactly 6 digits ka hona chahiye.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
  select * into v_existing from public.store_debtor_customer_accounts where customer_mobile=v_mobile;
  if found then
    return jsonb_build_object('ok',false,'status',v_existing.status,'error',
      case when v_existing.status='pending' then 'Aapka registration pehle se approval mein hai.'
           when v_existing.status='approved' then 'Account pehle se bana hua hai. Login karein.'
           else 'Is mobile ka account pehle se maujood hai. Dukaan par Admin se sampark karein.' end);
  end if;
  insert into public.store_debtor_customer_accounts(customer_name,customer_mobile,pin_hash)
  values(v_name,v_mobile,extensions.crypt(p_pin,extensions.gen_salt('bf',12)));
  return jsonb_build_object('ok',true,'status','pending');
end;
$$;
revoke all on function public.service_customer_khata_register(text,text,text) from public, anon, authenticated;
grant execute on function public.service_customer_khata_register(text,text,text) to service_role;

create or replace function public.service_customer_khata_login(
  p_customer_mobile text, p_pin text, p_session_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account public.store_debtor_customer_accounts%rowtype;
  v_session_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15 or coalesce(p_pin,'') !~ '^[0-9]{6}$'
     or coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  select * into v_account from public.store_debtor_customer_accounts
    where customer_mobile=v_mobile for update;
  if not found then return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.'); end if;
  if v_account.locked_until is not null and v_account.locked_until>now() then
    return jsonb_build_object('ok',false,'locked_until',v_account.locked_until,'error','Bahut attempts hue. 15 minute baad try karein.');
  end if;
  if extensions.crypt(p_pin,v_account.pin_hash)<>v_account.pin_hash then
    update public.store_debtor_customer_accounts
      set failed_attempts=least(failed_attempts+1,100),
          locked_until=case when failed_attempts+1>=5 then now()+interval '15 minutes' else null end,
          updated_at=now()
      where id=v_account.id;
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.status<>'approved' then
    return jsonb_build_object('ok',false,'status',v_account.status,
      'error',case when v_account.status='pending' then 'Aapka Khata registration Admin approval ka intezar kar raha hai.' else 'Khata registration approve nahi hua. Dukaan par sampark karein.' end);
  end if;
  insert into public.store_debtor_customer_sessions(customer_id,token_hash,expires_at)
    values(v_account.id,p_session_hash,now()+interval '180 days') returning id into v_session_id;
  update public.store_debtor_customer_accounts
    set failed_attempts=0,locked_until=null,last_login_at=now(),updated_at=now()
    where id=v_account.id;
  return jsonb_build_object('ok',true,'session_id',v_session_id,'customer_id',v_account.id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile);
end;
$$;
revoke all on function public.service_customer_khata_login(text,text,text) from public, anon, authenticated;
grant execute on function public.service_customer_khata_login(text,text,text) to service_role;

create or replace function public.service_customer_khata_submit_request(
  p_session_hash text, p_client_request_id uuid, p_amount numeric, p_description text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_session public.store_debtor_customer_sessions%rowtype;
  v_account public.store_debtor_customer_accounts%rowtype;
  v_description text := btrim(coalesce(p_description,'Customer self-entry'));
  v_request public.store_debtor_customer_requests%rowtype;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then raise exception 'Customer session invalid hai. Dobara login karein.'; end if;
  if p_client_request_id is null then raise exception 'Request ID missing hai.'; end if;
  if p_amount is null or p_amount<=0 or p_amount>10000 then raise exception 'Amount ₹1 se ₹10,000 ke beech hona chahiye.'; end if;
  if char_length(v_description) not between 2 and 160 then raise exception 'Description 2-160 characters ka hona chahiye.'; end if;
  select * into v_session from public.store_debtor_customer_sessions
    where token_hash=p_session_hash and revoked_at is null and expires_at>now();
  if not found then raise exception 'Customer session expire ho gaya. Dobara PIN se login karein.'; end if;
  select * into v_account from public.store_debtor_customer_accounts
    where id=v_session.customer_id and status='approved';
  if not found then raise exception 'Khata account active nahi hai.'; end if;
  select * into v_request from public.store_debtor_customer_requests where client_request_id=p_client_request_id;
  if found then
    if v_request.customer_id<>v_account.id or v_request.amount<>round(p_amount,2) then raise exception 'Request ID mismatch.'; end if;
    return jsonb_build_object('ok',true,'request_id',v_request.id,'status',v_request.status,'already_submitted',true);
  end if;
  insert into public.store_debtor_customer_requests(client_request_id,customer_id,amount,description)
  values(p_client_request_id,v_account.id,round(p_amount,2),v_description) returning * into v_request;
  update public.store_debtor_customer_sessions set last_seen_at=now() where id=v_session.id;
  return jsonb_build_object('ok',true,'request_id',v_request.id,'status',v_request.status,'already_submitted',false);
end;
$$;
revoke all on function public.service_customer_khata_submit_request(text,uuid,numeric,text) from public, anon, authenticated;
grant execute on function public.service_customer_khata_submit_request(text,uuid,numeric,text) to service_role;

create or replace function public.service_review_customer_khata_request(
  p_request_id uuid, p_admin_user_id uuid, p_decision text, p_admin_note text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_request public.store_debtor_customer_requests%rowtype;
  v_account public.store_debtor_customer_accounts%rowtype;
  v_mobile text;
  v_balance numeric(12,2);
  v_ledger_id uuid;
  v_decision text := lower(btrim(coalesce(p_decision,'')));
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then
    raise exception 'Admin access required.';
  end if;
  if v_decision not in ('approve','reject') then raise exception 'Decision approve ya reject hona chahiye.'; end if;
  select * into v_request from public.store_debtor_customer_requests where id=p_request_id for update;
  if not found then raise exception 'Khata request nahi mili.'; end if;
  if v_request.status<>'pending' then
    return jsonb_build_object('ok',true,'status',v_request.status,'already_reviewed',true);
  end if;
  select * into v_account from public.store_debtor_customer_accounts where id=v_request.customer_id for update;
  if not found or v_account.status<>'approved' then raise exception 'Customer Khata approved nahi hai.'; end if;
  if v_decision='approve' then
    v_mobile:=v_account.customer_mobile;
    perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
    select round(coalesce(sum(case when entry_type='debit' then amount else -amount end),0),2)
      into v_balance from public.store_debtor_ledger where customer_mobile=v_mobile;
    insert into public.store_debtor_ledger(client_request_id,customer_name,customer_mobile,entry_type,amount,description,balance_after,created_by)
    values(v_request.id,v_account.customer_name,v_mobile,'debit',v_request.amount,
      'Customer self-entry: '||v_request.description,round(v_balance+v_request.amount,2),p_admin_user_id)
    returning id into v_ledger_id;
    update public.store_debtor_customer_requests
      set status='approved',admin_note=nullif(btrim(coalesce(p_admin_note,'')),''),reviewed_by=p_admin_user_id,
          reviewed_at=now(),ledger_entry_id=v_ledger_id
      where id=v_request.id;
    return jsonb_build_object('ok',true,'status','approved','ledger_entry_id',v_ledger_id,'balance_after',round(v_balance+v_request.amount,2));
  end if;
  update public.store_debtor_customer_requests
    set status='rejected',admin_note=nullif(btrim(coalesce(p_admin_note,'')),''),reviewed_by=p_admin_user_id,reviewed_at=now()
    where id=v_request.id;
  return jsonb_build_object('ok',true,'status','rejected');
end;
$$;
revoke all on function public.service_review_customer_khata_request(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.service_review_customer_khata_request(uuid,uuid,text,text) to service_role;

create or replace function public.service_customer_khata_reset_pin(
  p_customer_id uuid, p_new_pin text, p_admin_user_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then raise exception 'Admin access required.'; end if;
  if coalesce(p_new_pin,'') !~ '^[0-9]{6}$' then raise exception 'PIN exactly 6 digits ka hona chahiye.'; end if;
  update public.store_debtor_customer_accounts
    set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),failed_attempts=0,locked_until=null,updated_at=now()
    where id=p_customer_id and status='approved';
  if not found then raise exception 'Approved Khata customer nahi mila.'; end if;
  update public.store_debtor_customer_sessions set revoked_at=now()
    where customer_id=p_customer_id and revoked_at is null;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.service_customer_khata_reset_pin(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.service_customer_khata_reset_pin(uuid,text,uuid) to service_role;
