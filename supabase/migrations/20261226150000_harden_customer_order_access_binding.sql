-- Require an authenticated store-customer session before binding a device key to an order.
-- Existing guest access rows remain valid; this prevents mobile + order ID alone from claiming an unbound order.

create or replace function public.bind_customer_order_access(
  p_order_id uuid,
  p_mobile text,
  p_access_key text,
  p_customer_session_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g');
  v_key_hash text;
  v_existing text;
  v_order_customer_id uuid;
  v_session_customer_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15
     or coalesce(p_access_key,'') !~ '^[0-9a-f]{64}$'
     or coalesce(p_customer_session_hash,'') !~ '^[0-9a-f]{64}$' then
    raise exception 'Customer account verification required.';
  end if;

  select o.customer_account_id into v_order_customer_id
  from public.store_orders o
  where o.id=p_order_id
    and regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=v_mobile
  for update;
  if not found or v_order_customer_id is null then
    raise exception 'Account-owned order/mobile verification failed.';
  end if;

  select s.customer_id into v_session_customer_id
  from public.store_customer_sessions s
  join public.store_customer_accounts a on a.id=s.customer_id
  where s.token_hash=p_customer_session_hash
    and s.revoked_at is null
    and s.expires_at>now()
    and a.status='active';
  if not found or v_session_customer_id<>v_order_customer_id then
    raise exception 'Customer session is not the order owner.';
  end if;

  v_key_hash:=encode(extensions.digest(p_access_key,'sha256'),'hex');
  select a.access_key_hash into v_existing
  from public.store_customer_order_access a
  where a.order_id=p_order_id;
  if v_existing is not null and v_existing<>v_key_hash then
    raise exception 'Order access is already bound to another device.';
  end if;

  insert into public.store_customer_order_access(order_id,customer_mobile,access_key_hash)
  values(p_order_id,v_mobile,v_key_hash)
  on conflict(order_id) do nothing;

  return jsonb_build_object('ok',true);
end;
$$;

revoke all on function public.bind_customer_order_access(uuid,text,text) from public, anon, authenticated;
revoke all on function public.bind_customer_order_access(uuid,text,text,text) from public;
grant execute on function public.bind_customer_order_access(uuid,text,text,text) to anon, authenticated;

comment on function public.bind_customer_order_access(uuid,text,text,text) is
  'Device access binding requires an active customer-account session belonging to the account-owned order; mobile and order ID alone cannot claim an unbound order.';
