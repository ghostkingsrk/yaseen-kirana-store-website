-- Admin-approved, device-bound Khata access without SMS OTP or customer PIN.
-- The customer creates a one-time request on their own device; Admin approves it in person.
create table if not exists public.store_debtor_customer_access_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.store_debtor_customer_accounts(id) on delete cascade,
  customer_name text not null check (char_length(btrim(customer_name)) between 2 and 120),
  customer_mobile text not null check (customer_mobile ~ '^[0-9]{10,15}$'),
  device_secret_hash text not null check (device_secret_hash ~ '^[0-9a-f]{64}$'),
  platform text not null default 'android' check (platform in ('web','android')),
  device_label text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists store_debtor_access_requests_status_created_idx
  on public.store_debtor_customer_access_requests(status, created_at desc);
create index if not exists store_debtor_access_requests_customer_created_idx
  on public.store_debtor_customer_access_requests(customer_id, created_at desc);
create unique index if not exists store_debtor_access_requests_one_pending_mobile_idx
  on public.store_debtor_customer_access_requests(customer_mobile) where status = 'pending';

alter table public.store_debtor_customer_access_requests enable row level security;
revoke all on public.store_debtor_customer_access_requests from anon, authenticated;

create or replace function public.service_customer_khata_request_access(
  p_customer_name text,
  p_customer_mobile text,
  p_device_secret_hash text,
  p_platform text default 'android',
  p_device_label text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_secret text := lower(coalesce(p_device_secret_hash,''));
  v_platform text := lower(coalesce(p_platform,'android'));
  v_account public.store_debtor_customer_accounts%rowtype;
  v_request public.store_debtor_customer_access_requests%rowtype;
begin
  if char_length(v_name) not between 2 and 120 then raise exception 'Naam 2-120 characters ka hona chahiye.'; end if;
  if char_length(v_mobile) not between 10 and 15 then raise exception 'Valid mobile number enter karein.'; end if;
  if v_secret !~ '^[0-9a-f]{64}$' then raise exception 'Device request secure nahi hai. Dobara try karein.'; end if;
  if v_platform not in ('web','android') then raise exception 'Unsupported device platform.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
  update public.store_debtor_customer_access_requests set status='expired'
    where customer_mobile=v_mobile and status='pending' and expires_at<=now();
  select * into v_account from public.store_debtor_customer_accounts where customer_mobile=v_mobile for update;
  if not found then
    insert into public.store_debtor_customer_accounts(customer_name,customer_mobile,pin_hash,status)
    values(v_name,v_mobile,extensions.crypt(encode(extensions.gen_random_bytes(32),'hex'),extensions.gen_salt('bf',12)),'pending')
    returning * into v_account;
  end if;
  select * into v_request from public.store_debtor_customer_access_requests
    where customer_mobile=v_mobile and status='pending' and expires_at>now() for update;
  if found then
    if v_request.device_secret_hash=v_secret then
      return jsonb_build_object('ok',true,'request_id',v_request.id,'status','pending','already_submitted',true);
    end if;
    raise exception 'Is mobile number ki Khata access request pehle se Admin approval mein hai.';
  end if;
  insert into public.store_debtor_customer_access_requests(
    customer_id,customer_name,customer_mobile,device_secret_hash,platform,device_label
  ) values (
    v_account.id,v_name,v_mobile,v_secret,v_platform,left(nullif(btrim(coalesce(p_device_label,'')),''),120)
  ) returning * into v_request;
  return jsonb_build_object('ok',true,'request_id',v_request.id,'status','pending','already_submitted',false);
end;
$$;
revoke all on function public.service_customer_khata_request_access(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.service_customer_khata_request_access(text,text,text,text,text) to service_role;

create or replace function public.service_customer_khata_review_access_request(
  p_request_id uuid,
  p_admin_user_id uuid,
  p_decision text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_request public.store_debtor_customer_access_requests%rowtype;
  v_account public.store_debtor_customer_accounts%rowtype;
  v_decision text := lower(btrim(coalesce(p_decision,'')));
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then
    raise exception 'Admin access required.';
  end if;
  if v_decision not in ('approve','reject') then raise exception 'Decision approve ya reject hona chahiye.'; end if;
  select * into v_request from public.store_debtor_customer_access_requests where id=p_request_id for update;
  if not found then raise exception 'Khata access request nahi mili.'; end if;
  if v_request.status<>'pending' or v_request.expires_at<=now() then
    if v_request.status='pending' then
      update public.store_debtor_customer_access_requests set status='expired' where id=v_request.id;
    end if;
    return jsonb_build_object('ok',false,'status','expired','error','Request expire ho gayi. Customer se dobara request bhejwayein.');
  end if;
  select * into v_account from public.store_debtor_customer_accounts where id=v_request.customer_id for update;
  if not found then raise exception 'Customer Khata account nahi mila.'; end if;
  if v_decision='approve' then
    update public.store_debtor_customer_accounts
      set status='approved',
          approved_by=p_admin_user_id,
          approved_at=coalesce(approved_at,now()),
          updated_at=now()
      where id=v_account.id;
    update public.store_debtor_customer_access_requests
      set status='approved',reviewed_by=p_admin_user_id,reviewed_at=now()
      where id=v_request.id;
  else
    update public.store_debtor_customer_access_requests
      set status='rejected',reviewed_by=p_admin_user_id,reviewed_at=now()
      where id=v_request.id;
    if v_account.status='pending' and not exists(
      select 1 from public.store_debtor_customer_access_requests
      where customer_id=v_account.id and status='approved'
    ) then
      update public.store_debtor_customer_accounts set status='rejected',updated_at=now() where id=v_account.id;
    end if;
  end if;
  return jsonb_build_object('ok',true,'status',case when v_decision='approve' then 'approved' else 'rejected' end,
    'customer_id',v_account.id,'request_id',v_request.id);
end;
$$;
revoke all on function public.service_customer_khata_review_access_request(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.service_customer_khata_review_access_request(uuid,uuid,text) to service_role;

create or replace function public.service_customer_khata_claim_access(
  p_device_secret_hash text,
  p_session_hash text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_request public.store_debtor_customer_access_requests%rowtype;
  v_account public.store_debtor_customer_accounts%rowtype;
  v_session_id uuid;
  v_secret text := lower(coalesce(p_device_secret_hash,''));
  v_session text := lower(coalesce(p_session_hash,''));
begin
  if v_secret !~ '^[0-9a-f]{64}$' or v_session !~ '^[0-9a-f]{64}$' then
    raise exception 'Device session invalid hai. Dobara request bhejein.';
  end if;
  select * into v_request from public.store_debtor_customer_access_requests
    where device_secret_hash=v_secret
    order by created_at desc limit 1 for update;
  if not found or v_request.expires_at<=now() then
    return jsonb_build_object('ok',false,'status','expired','error','Request expire ho gayi. Dobara request bhejein.');
  end if;
  if v_request.status='pending' then return jsonb_build_object('ok',true,'status','pending'); end if;
  if v_request.status='rejected' or v_request.status='expired' then
    return jsonb_build_object('ok',false,'status',v_request.status,'error','Khata access request approve nahi hui. Dukaan par sampark karein.');
  end if;
  select * into v_account from public.store_debtor_customer_accounts
    where id=v_request.customer_id and status='approved';
  if not found then raise exception 'Approved Khata account nahi mila.'; end if;
  insert into public.store_debtor_customer_sessions(customer_id,token_hash,expires_at)
    values(v_account.id,v_session,now()+interval '180 days')
    on conflict(token_hash) do update set last_seen_at=now()
      where public.store_debtor_customer_sessions.customer_id=excluded.customer_id
        and public.store_debtor_customer_sessions.revoked_at is null
    returning id into v_session_id;
  if v_session_id is null then raise exception 'Device session conflict. Dobara request bhejein.'; end if;
  update public.store_debtor_customer_accounts set last_login_at=now(),updated_at=now() where id=v_account.id;
  return jsonb_build_object('ok',true,'status','approved','session_id',v_session_id,
    'customer_id',v_account.id,'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile);
end;
$$;
revoke all on function public.service_customer_khata_claim_access(text,text) from public, anon, authenticated;
grant execute on function public.service_customer_khata_claim_access(text,text) to service_role;
