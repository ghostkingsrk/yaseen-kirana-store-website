-- Harden the UPI payment RPC: run as the caller so store_orders RLS
-- remains the final authorization boundary. Only authenticated admins can
-- update orders because the existing store_orders policy checks store_admin_users.

create or replace function public.admin_mark_store_order_paid(
  p_order_id uuid,
  p_payment_reference text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_order public.store_orders%rowtype;
  v_reference text := nullif(trim(coalesce(p_payment_reference, '')), '');
  v_already_paid boolean := false;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then
    raise exception 'Admin access required.';
  end if;
  if p_order_id is null then raise exception 'Order ID required.'; end if;
  if v_reference is not null and char_length(v_reference) > 100 then
    raise exception 'UPI reference 100 characters se chhota hona chahiye.';
  end if;

  select * into v_order
    from public.store_orders
   where id = p_order_id
   for update;
  if not found then raise exception 'Order nahi mila.'; end if;
  if lower(coalesce(v_order.payment_method, '')) <> 'upi' then
    raise exception 'Sirf UPI order ko is action se Paid mark kar sakte hain.';
  end if;
  if v_order.order_status = 'cancelled' then
    raise exception 'Cancelled order ko Paid mark nahi kar sakte. Refund/payment ko alag handle karein.';
  end if;

  if v_order.payment_status = 'paid' then
    v_already_paid := true;
    if v_order.paid_at is null then
      update public.store_orders
         set paid_at = coalesce(updated_at, created_at),
             payment_reference = coalesce(payment_reference, v_reference),
             payment_verified_by = coalesce(payment_verified_by, auth.uid())
       where id = p_order_id
       returning * into v_order;
    end if;
  elsif v_order.payment_status = 'pending' then
    update public.store_orders
       set payment_status = 'paid',
           paid_at = now(),
           payment_reference = v_reference,
           payment_verified_by = auth.uid(),
           updated_at = now()
     where id = p_order_id
     returning * into v_order;
  else
    raise exception 'Is order ka payment status % hai; pehle payment details check karein.', v_order.payment_status;
  end if;

  return jsonb_build_object(
    'success', true,
    'already_paid', v_already_paid,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'total', v_order.total,
    'payment_status', v_order.payment_status,
    'paid_at', v_order.paid_at,
    'payment_reference', v_order.payment_reference
  );
end;
$function$;

revoke all on function public.admin_mark_store_order_paid(uuid, text) from public;
revoke all on function public.admin_mark_store_order_paid(uuid, text) from anon;
grant execute on function public.admin_mark_store_order_paid(uuid, text) to authenticated;
