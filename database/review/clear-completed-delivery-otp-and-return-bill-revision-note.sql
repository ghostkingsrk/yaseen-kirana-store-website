-- REVIEW SCRIPT ONLY — do not run against production until approved.
-- Intended behavior:
-- 1) Clear delivery_otp as soon as the Admin successfully verifies it.
-- 2) Hide any legacy OTPs for already-completed orders.
-- 3) Return the latest customer-facing bill revision reason in both customer order RPCs.
--
-- This preserves each function's existing body, grants, SECURITY DEFINER setting,
-- and search_path by deriving the current definition and replacing only the
-- exact expressions that need changing.

do $review$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_old := 'update public.store_orders set otp_verified_at=now(),order_status=''completed'' where id=p_order_id;';
  v_new := 'update public.store_orders set otp_verified_at=now(),order_status=''completed'',delivery_otp=null where id=p_order_id;';
  select pg_get_functiondef('public.admin_verify_delivery_otp(uuid,text)'::regprocedure) into v_def;
  if position(v_old in v_def)=0 then
    raise exception 'admin_verify_delivery_otp source changed; review the function manually.';
  end if;
  execute replace(v_def,v_old,v_new);

  update public.store_orders
     set delivery_otp=null
   where order_status='completed'
     and delivery_otp is not null;

  v_old := '''delivery_otp'',o.delivery_otp,''customer_latitude''';
  v_new := '''delivery_otp'',case when o.order_status=''completed'' then null else o.delivery_otp end,''bill_revision_note'',(select a.reason from public.store_order_bill_audit a where a.order_id=o.id order by a.created_at desc limit 1),''customer_latitude''';

  select pg_get_functiondef('public.get_customer_store_orders(text)'::regprocedure) into v_def;
  if position(v_old in v_def)=0 then
    raise exception 'get_customer_store_orders source changed; review the function manually.';
  end if;
  execute replace(v_def,v_old,v_new);

  select pg_get_functiondef('public.get_customer_store_orders_secure(text,text)'::regprocedure) into v_def;
  if position(v_old in v_def)=0 then
    raise exception 'get_customer_store_orders_secure source changed; review the function manually.';
  end if;
  execute replace(v_def,v_old,v_new);
end
$review$;
