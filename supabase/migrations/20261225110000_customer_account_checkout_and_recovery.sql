-- Follow-up security and compatibility functions for unified customer accounts.
-- This migration is additive; legacy order access and Khata records remain intact.

alter table public.store_customer_pin_reset_requests
  add column reset_token_hash text unique
    check (reset_token_hash is null or reset_token_hash ~ '^[0-9a-f]{64}$'),
  add column reset_token_expires_at timestamptz,
  add column reset_token_used_at timestamptz;

drop function if exists public.service_store_customer_reset_pin(uuid,text,uuid);

create or replace function public.service_store_customer_issue_pin_reset(
  p_request_id uuid, p_admin_user_id uuid, p_reset_token_hash text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then
    raise exception 'Admin access required.';
  end if;
  if coalesce(p_reset_token_hash,'') !~ '^[0-9a-f]{64}$' then
    raise exception 'Reset token invalid hai.';
  end if;
  update public.store_customer_pin_reset_requests
  set status='approved', reviewed_by=p_admin_user_id, reviewed_at=now(),
      reset_token_hash=p_reset_token_hash,
      reset_token_expires_at=now()+interval '15 minutes',
      reset_token_used_at=null
  where id=p_request_id and status='pending';
  if not found then raise exception 'Pending PIN reset request nahi mili.'; end if;
  return jsonb_build_object('ok',true,'expires_in_minutes',15);
end;
$$;

create or replace function public.service_store_customer_complete_pin_reset(
  p_customer_mobile text, p_reset_token_hash text, p_new_pin text
) returns jsonb
language plpgsql security definer set search_path = ''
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
  order by reviewed_at desc limit 1 for update;
  if not found then
    return jsonb_build_object('ok',false,'error','Reset code invalid ya expire ho gaya hai.');
  end if;
  update public.store_customer_accounts
  set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),
      failed_attempts=0, locked_until=null, updated_at=now()
  where id=v_customer_id;
  update public.store_customer_sessions
  set revoked_at=now()
  where customer_id=v_customer_id and revoked_at is null;
  update public.store_customer_pin_reset_requests
  set reset_token_used_at=now() where id=v_request.id;
  return jsonb_build_object('ok',true,'sessions_revoked',true);
end;
$$;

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
language plpgsql security definer set search_path = ''
as $$
declare
  v_account public.store_customer_accounts%rowtype;
  v_result jsonb;
  v_order_id uuid;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    raise exception 'Customer login required. Dobara login karein.';
  end if;
  select a.* into v_account
  from public.store_customer_sessions s
  join public.store_customer_accounts a on a.id=s.customer_id
  where s.token_hash=p_session_hash and s.revoked_at is null
    and s.expires_at>now() and a.status='active'
  for update of s;
  if not found then
    raise exception 'Customer session expire ya revoke ho gaya. Dobara login karein.';
  end if;

  v_result:=public.place_store_order_with_offer_and_delivery_slot(
    v_account.customer_name, v_account.customer_mobile, p_order_type,
    p_delivery_address, p_pickup_time, p_payment_method, p_customer_note,
    p_items, p_customer_latitude, p_customer_longitude,
    coalesce(p_claim_offer,false), p_offer_id,
    coalesce(p_packing_preference,'{}'::jsonb), p_delivery_slot_id
  );
  v_order_id:=(v_result->>'order_id')::uuid;
  update public.store_orders set customer_account_id=v_account.id where id=v_order_id;
  if not found then raise exception 'Order account ownership link save nahi hua.'; end if;
  update public.store_customer_sessions set last_seen_at=now()
  where token_hash=p_session_hash and revoked_at is null;
  return v_result||jsonb_build_object('customer_account_id',v_account.id);
end;
$$;

revoke all on function public.place_store_order_with_account_and_offer_and_delivery_slot(
  text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) from public, authenticated;
grant execute on function public.place_store_order_with_account_and_offer_and_delivery_slot(
  text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid
) to anon, authenticated;

-- Only orders already protected by the same high-entropy device access key can be claimed.
-- A matching mobile number by itself never attaches historical orders.
create or replace function public.service_store_customer_claim_legacy_orders(
  p_session_hash text, p_access_key text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_account public.store_customer_accounts%rowtype;
  v_key_hash text;
  v_claimed integer := 0;
begin
  if coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$'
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
      where a.order_id=o.id and a.access_key_hash=v_key_hash
        and regexp_replace(coalesce(a.customer_mobile,''),'[^0-9]','','g')=v_account.customer_mobile
    );
  get diagnostics v_claimed=row_count;
  return jsonb_build_object('ok',true,'claimed_orders',v_claimed);
end;
$$;

revoke all on function public.service_store_customer_issue_pin_reset(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_complete_pin_reset(text,text,text) from public, anon, authenticated;
revoke all on function public.service_store_customer_claim_legacy_orders(text,text) from public, anon, authenticated;
grant execute on function public.service_store_customer_issue_pin_reset(uuid,uuid,text) to service_role;
grant execute on function public.service_store_customer_complete_pin_reset(text,text,text) to service_role;
grant execute on function public.service_store_customer_claim_legacy_orders(text,text) to service_role;
