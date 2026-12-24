-- Name-only Khata accounts and secure, expiring ledger receipt photos.
-- Mobile-based accounts and their existing ledger rows remain unchanged.

create table if not exists public.store_debtor_name_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (char_length(btrim(customer_name)) between 2 and 120),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.store_debtor_name_accounts enable row level security;
drop policy if exists "Admins read name-only debtor accounts" on public.store_debtor_name_accounts;
create policy "Admins read name-only debtor accounts"
  on public.store_debtor_name_accounts for select to authenticated
  using (public.is_store_admin());
revoke all on public.store_debtor_name_accounts from anon, authenticated;
grant select on public.store_debtor_name_accounts to authenticated;

alter table public.store_debtor_ledger
  alter column customer_mobile drop not null;
alter table public.store_debtor_ledger
  add column if not exists manual_account_id uuid references public.store_debtor_name_accounts(id) on delete restrict,
  add column if not exists receipt_storage_path text,
  add column if not exists receipt_uploaded_at timestamptz,
  add column if not exists receipt_expires_at timestamptz;

alter table public.store_debtor_ledger
  drop constraint if exists store_debtor_ledger_account_identity_check;
alter table public.store_debtor_ledger
  add constraint store_debtor_ledger_account_identity_check check (
    (manual_account_id is null and customer_mobile is not null)
    or (manual_account_id is not null and customer_mobile is null)
  );
alter table public.store_debtor_ledger
  drop constraint if exists store_debtor_ledger_receipt_metadata_check;
alter table public.store_debtor_ledger
  add constraint store_debtor_ledger_receipt_metadata_check check (
    (receipt_storage_path is null and receipt_uploaded_at is null and receipt_expires_at is null)
    or
    (receipt_storage_path is not null and receipt_uploaded_at is not null and receipt_expires_at is not null)
  );

create index if not exists store_debtor_ledger_manual_account_created_idx
  on public.store_debtor_ledger(manual_account_id, created_at desc)
  where manual_account_id is not null;
create index if not exists store_debtor_ledger_receipt_expiry_idx
  on public.store_debtor_ledger(receipt_expires_at)
  where receipt_storage_path is not null;

-- Private bucket: clients never receive direct list/upload/delete access.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('khata-receipts', 'khata-receipts', false, 4194304, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = 4194304,
    allowed_mime_types = array['image/jpeg','image/png','image/webp'];

create or replace function public.admin_create_name_only_debtor_account(p_customer_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_account public.store_debtor_name_accounts%rowtype;
begin
  if auth.uid() is null or not public.is_store_admin() then
    raise exception 'Admin access required.';
  end if;
  if char_length(v_name) not between 2 and 120 then
    raise exception 'Customer name 2-120 characters ka hona chahiye.';
  end if;
  insert into public.store_debtor_name_accounts(customer_name, created_by)
  values (v_name, auth.uid())
  returning * into v_account;
  return jsonb_build_object('ok', true, 'account', jsonb_build_object(
    'id', v_account.id, 'customer_name', v_account.customer_name, 'created_at', v_account.created_at
  ));
end;
$$;
revoke all on function public.admin_create_name_only_debtor_account(text) from public, anon;
grant execute on function public.admin_create_name_only_debtor_account(text) to authenticated;

create or replace function public.admin_add_name_only_debtor_ledger_entry(
  p_client_request_id uuid,
  p_account_id uuid,
  p_entry_type text,
  p_amount numeric,
  p_description text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account public.store_debtor_name_accounts%rowtype;
  v_type text := lower(btrim(coalesce(p_entry_type,'')));
  v_description text := btrim(coalesce(p_description,''));
  v_existing public.store_debtor_ledger%rowtype;
  v_balance numeric(12,2) := 0;
  v_after numeric(12,2);
  v_id uuid;
  v_cashbook_id uuid;
begin
  if auth.uid() is null or not public.is_store_admin() then
    raise exception 'Admin access required.';
  end if;
  if p_client_request_id is null then raise exception 'Request ID required.'; end if;
  if p_account_id is null then raise exception 'Name-only Khata account select karein.'; end if;
  if v_type not in ('debit','payment') then raise exception 'Entry type debit ya payment hona chahiye.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000000 then
    raise exception 'Amount positive aur valid hona chahiye.';
  end if;
  if char_length(v_description) not between 2 and 240 then
    raise exception 'Description 2-240 characters ka hona chahiye.';
  end if;
  select * into v_account from public.store_debtor_name_accounts where id = p_account_id for update;
  if not found then raise exception 'Name-only Khata account nahi mila.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_account_id::text, 0));
  select * into v_existing from public.store_debtor_ledger where client_request_id = p_client_request_id;
  if found then
    if v_existing.manual_account_id is distinct from p_account_id
       or v_existing.entry_type <> v_type or v_existing.amount <> round(p_amount,2) then
      raise exception 'Request ID pehle kisi doosri ledger entry ke liye use ho chuki hai.';
    end if;
    return jsonb_build_object('ok',true,'id',v_existing.id,'balance_after',v_existing.balance_after,'already_synced',true);
  end if;

  select round(coalesce(sum(case when entry_type='debit' then amount else -amount end),0),2)
    into v_balance
    from public.store_debtor_ledger
    where manual_account_id = p_account_id;
  if v_type = 'payment' and p_amount > v_balance then
    raise exception 'Jama amount outstanding balance se zyada nahi ho sakta. Current bakaya ₹%.', v_balance;
  end if;
  v_after := round(v_balance + case when v_type='debit' then p_amount else -p_amount end, 2);

  if v_type = 'payment' then
    insert into public.store_cashbook_entries(business_date,entry_type,category,description,amount,created_by)
    values ((now() at time zone 'Asia/Kolkata')::date, 'income', 'Debtor collection',
      'Name-only customer: ' || v_account.customer_name || ' • ' || v_description,
      round(p_amount,2), auth.uid())
    returning id into v_cashbook_id;
  end if;

  insert into public.store_debtor_ledger(
    client_request_id,customer_name,customer_mobile,manual_account_id,entry_type,amount,
    description,balance_after,created_by,cashbook_entry_id
  )
  values (
    p_client_request_id,v_account.customer_name,null,p_account_id,v_type,round(p_amount,2),
    v_description,v_after,auth.uid(),v_cashbook_id
  )
  returning id into v_id;

  return jsonb_build_object('ok',true,'id',v_id,'balance_after',v_after,'cashbook_entry_id',v_cashbook_id,'already_synced',false);
end;
$$;
revoke all on function public.admin_add_name_only_debtor_ledger_entry(uuid,uuid,text,numeric,text) from public, anon;
grant execute on function public.admin_add_name_only_debtor_ledger_entry(uuid,uuid,text,numeric,text) to authenticated;

create or replace function public.admin_get_debtor_balances(p_customer_mobile text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_result jsonb;
begin
  if auth.uid() is null or not public.is_store_admin() then
    raise exception 'Admin access required.';
  end if;
  if v_mobile <> '' then
    select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) into v_result
    from (
      select null::uuid as manual_account_id, 'mobile'::text as account_type,
        customer_mobile, max(customer_name) as customer_name,
        round(sum(case when entry_type='debit' then amount else -amount end),2) as balance,
        max(created_at) as created_at
      from public.store_debtor_ledger
      where customer_mobile = v_mobile and manual_account_id is null
      group by customer_mobile
      having round(sum(case when entry_type='debit' then amount else -amount end),2) > 0
    ) x;
  else
    select coalesce(jsonb_agg(to_jsonb(x) order by x.customer_name),'[]'::jsonb) into v_result
    from (
      select null::uuid as manual_account_id, 'mobile'::text as account_type,
        customer_mobile, max(customer_name) as customer_name,
        round(sum(case when entry_type='debit' then amount else -amount end),2) as balance,
        max(created_at) as created_at
      from public.store_debtor_ledger
      where customer_mobile is not null and manual_account_id is null
      group by customer_mobile
      having round(sum(case when entry_type='debit' then amount else -amount end),2) > 0
      union all
      select a.id as manual_account_id, 'name_only'::text as account_type,
        null::text as customer_mobile, a.customer_name,
        round(sum(case when l.entry_type='debit' then l.amount else -l.amount end),2) as balance,
        max(l.created_at) as created_at
      from public.store_debtor_name_accounts a
      join public.store_debtor_ledger l on l.manual_account_id = a.id
      group by a.id, a.customer_name
      having round(sum(case when l.entry_type='debit' then l.amount else -l.amount end),2) > 0
    ) x;
  end if;
  return coalesce(v_result,'[]'::jsonb);
end;
$$;
revoke all on function public.admin_get_debtor_balances(text) from public, anon;
grant execute on function public.admin_get_debtor_balances(text) to authenticated;

-- A narrow token protects the scheduled cleanup endpoint. Only postgres can read it;
-- the Edge Function validates it through a service-role-only RPC.
create schema if not exists private;
create table if not exists private.khata_receipt_cleanup_secrets (
  secret text primary key,
  created_at timestamptz not null default now()
);
revoke all on schema private from public, anon, authenticated;
revoke all on private.khata_receipt_cleanup_secrets from public, anon, authenticated;
insert into private.khata_receipt_cleanup_secrets(secret)
values (encode(extensions.gen_random_bytes(32),'hex'))
on conflict do nothing;

create or replace function public.verify_khata_receipt_cleanup_token(p_token text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.khata_receipt_cleanup_secrets s
    where s.secret = p_token
  );
$$;
revoke all on function public.verify_khata_receipt_cleanup_token(text) from public, anon, authenticated;
grant execute on function public.verify_khata_receipt_cleanup_token(text) to service_role;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
select cron.unschedule(jobid) from cron.job where jobname = 'khata-receipt-expiry';
select cron.schedule(
  'khata-receipt-expiry',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := 'https://ijlakzfwilussjrrkpfr.supabase.co/functions/v1/customer-khata',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'apikey','sb_publishable_4I3c2y9_ieT3gzhsextedw_eca-AgP8',
        'x-khata-cleanup-token',(select secret from private.khata_receipt_cleanup_secrets limit 1)
      ),
      body := jsonb_build_object('action','cleanup-expired-receipts')
    );
  $job$
);
