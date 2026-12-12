-- Include the source label in the admin order queue response.
create or replace function public.admin_list_store_orders()
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare result jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then
    raise exception 'Admin access required.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',o.id,'order_number',o.order_number,'customer_name',o.customer_name,
    'customer_mobile',o.customer_mobile,'order_type',o.order_type,'order_source',o.order_source,
    'delivery_address',o.delivery_address,'pickup_time',o.pickup_time,'delivery_slot_label',o.delivery_slot_label,
    'payment_method',o.payment_method,'payment_status',o.payment_status,'payment_reference',o.payment_reference,
    'paid_at',o.paid_at,'packing_preference',o.packing_preference,'packing_checklist',o.packing_checklist,
    'packing_verified_at',o.packing_verified_at,'packing_verified_by',o.packing_verified_by,
    'packing_bag_count',o.packing_bag_count,'packing_note',o.packing_note,'order_status',o.order_status,
    'subtotal',o.subtotal,'delivery_charge',o.delivery_charge,'total',o.total,'customer_note',o.customer_note,
    'created_at',o.created_at,'delivery_otp',o.delivery_otp,'customer_latitude',o.customer_latitude,
    'customer_longitude',o.customer_longitude,
    'delivery_location',(select jsonb_build_object('latitude',t.latitude,'longitude',t.longitude,'updated_at',t.updated_at)
      from public.store_delivery_tracking t where t.order_id=o.id),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'product_id',i.product_id,'product_name',i.product_name,'unit',i.unit,
      'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total
    ) order by i.id) from public.store_order_items i where i.order_id=o.id),'[]'::jsonb)
  ) order by o.created_at desc),'[]'::jsonb)
  into result from (select * from public.store_orders order by created_at desc limit 100) o;
  return result;
end;
$function$;
revoke all on function public.admin_list_store_orders() from anon, public;
grant execute on function public.admin_list_store_orders() to authenticated;
