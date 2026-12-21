-- Customer Khata credit limits and manual WhatsApp reminder controls.
alter table public.store_debtor_customer_accounts
  add column if not exists credit_limit numeric(12,2) not null default 200
    check (credit_limit >= 0 and credit_limit <= 100000),
  add column if not exists reminder_time time not null default '19:00',
  add column if not exists reminder_enabled boolean not null default true,
  add column if not exists last_reminder_sent_at timestamptz;

-- Enforce the limit inside the database, including approvals that happen after
-- a pending request was created. Manual shopkeeper entries remain unchanged.
create or replace function public.guard_customer_khata_credit_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text;
  v_limit numeric(12,2);
  v_balance numeric(12,2);
begin
  if new.entry_type <> 'debit' or new.client_request_id is null then
    return new;
  end if;

  select a.customer_mobile, a.credit_limit
    into v_mobile, v_limit
  from public.store_debtor_customer_requests r
  join public.store_debtor_customer_accounts a on a.id = r.customer_id
  where r.id = new.client_request_id;

  if not found then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_mobile, 0));
  select round(coalesce(sum(case when entry_type = 'debit' then amount else -amount end), 0), 2)
    into v_balance
  from public.store_debtor_ledger
  where customer_mobile = v_mobile;

  if round(v_balance + new.amount, 2) > v_limit then
    raise exception 'Customer ki udhaari limit ₹% hai. Current approved balance ₹% hai; pehle payment ya limit update karein.',
      to_char(v_limit, 'FM999999990.00'), to_char(v_balance, 'FM999999990.00');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_customer_khata_credit_limit on public.store_debtor_ledger;
create trigger trg_guard_customer_khata_credit_limit
before insert on public.store_debtor_ledger
for each row execute function public.guard_customer_khata_credit_limit();
revoke all on function public.guard_customer_khata_credit_limit() from public, anon, authenticated;

create or replace function public.service_customer_khata_submit_request(
  p_session_hash text, p_client_request_id uuid, p_amount numeric, p_description text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.store_debtor_customer_sessions%rowtype;
  v_account public.store_debtor_customer_accounts%rowtype;
  v_description text := btrim(coalesce(p_description, 'Customer self-entry'));
  v_request public.store_debtor_customer_requests%rowtype;
  v_balance numeric(12,2);
  v_pending numeric(12,2);
begin
  if coalesce(p_session_hash, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'Customer session invalid hai. Dobara login karein.';
  end if;
  if p_client_request_id is null then raise exception 'Request ID missing hai.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 10000 then
    raise exception 'Amount ₹1 se ₹10,000 ke beech hona chahiye.';
  end if;
  if char_length(v_description) not between 2 and 160 then
    raise exception 'Description 2-160 characters ka hona chahiye.';
  end if;

  select * into v_session
  from public.store_debtor_customer_sessions
  where token_hash = p_session_hash and revoked_at is null and expires_at > now();
  if not found then raise exception 'Customer session expire ho gaya. Dobara PIN se login karein.'; end if;

  select * into v_account
  from public.store_debtor_customer_accounts
  where id = v_session.customer_id and status = 'approved'
  for update;
  if not found then raise exception 'Khata account active nahi hai.'; end if;

  select * into v_request
  from public.store_debtor_customer_requests
  where client_request_id = p_client_request_id;
  if found then
    if v_request.customer_id <> v_account.id or v_request.amount <> round(p_amount, 2) then
      raise exception 'Request ID mismatch.';
    end if;
    return jsonb_build_object('ok', true, 'request_id', v_request.id,
      'status', v_request.status, 'already_submitted', true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_account.customer_mobile, 0));
  select round(coalesce(sum(case when entry_type = 'debit' then amount else -amount end), 0), 2)
    into v_balance
  from public.store_debtor_ledger
  where customer_mobile = v_account.customer_mobile;

  select round(coalesce(sum(amount), 0), 2)
    into v_pending
  from public.store_debtor_customer_requests
  where customer_id = v_account.id and status = 'pending';

  if round(v_balance + v_pending + p_amount, 2) > v_account.credit_limit then
    raise exception 'Aapki udhaari limit ₹% hai. Approved baki ₹% aur pending request ₹% hai. Pehle purana balance jama karein ya Admin se limit badhwayein.',
      to_char(v_account.credit_limit, 'FM999999990.00'),
      to_char(v_balance, 'FM999999990.00'),
      to_char(v_pending, 'FM999999990.00');
  end if;

  insert into public.store_debtor_customer_requests(client_request_id, customer_id, amount, description)
  values (p_client_request_id, v_account.id, round(p_amount, 2), v_description)
  returning * into v_request;

  update public.store_debtor_customer_sessions set last_seen_at = now() where id = v_session.id;
  return jsonb_build_object('ok', true, 'request_id', v_request.id,
    'status', v_request.status, 'already_submitted', false);
end;
$$;

revoke all on function public.service_customer_khata_submit_request(text, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.service_customer_khata_submit_request(text, uuid, numeric, text) to service_role;
