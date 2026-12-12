
create or replace function public.admin_list_store_orders()
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required.'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',o.id,'order_number',o.order_number,'customer_name',o.customer_name,'customer_mobile',o.customer_mobile,
 'order_type',o.order_type,'delivery_address',o.delivery_address,'pickup_time',o.pickup_time,
 'payment_method',o.payment_method,'payment_status',o.payment_status,'order_status',o.order_status,
 'subtotal',o.subtotal,'delivery_charge',o.delivery_charge,'total',o.total,'customer_note',o.customer_note,
 'created_at',o.created_at,'delivery_otp',o.delivery_otp,'customer_latitude',o.customer_latitude,'customer_longitude',o.customer_longitude,
 'delivery_location',(select jsonb_build_object('latitude',t.latitude,'longitude',t.longitude,'updated_at',t.updated_at) from public.store_delivery_tracking t where t.order_id=o.id),
 'items',coalesce((select jsonb_agg(jsonb_build_object('product_id',i.product_id,'product_name',i.product_name,'unit',i.unit,'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total) order by i.id) from public.store_order_items i where i.order_id=o.id),'[]'::jsonb)
 ) order by o.created_at desc),'[]'::jsonb) into result
 from (select * from public.store_orders order by created_at desc limit 100) o;
 return result;
end $function$;
