create or replace function public.get_customer_store_orders(p_mobile text)
returns jsonb language sql security definer set search_path = ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',o.id,'order_number',o.order_number,'customer_name',o.customer_name,'order_type',o.order_type,
    'delivery_address',o.delivery_address,'pickup_time',o.pickup_time,'delivery_slot_label',o.delivery_slot_label,
    'payment_method',o.payment_method,'payment_status',o.payment_status,'order_status',o.order_status,
    'subtotal',o.subtotal,'delivery_charge',o.delivery_charge,'total',o.total,'customer_note',o.customer_note,'created_at',o.created_at,
    'delivery_otp',case when o.order_status='completed' then null else o.delivery_otp end,
    'bill_revision_note',(select a.reason from public.store_order_bill_audit a where a.order_id=o.id order by a.created_at desc limit 1),
    'customer_latitude',o.customer_latitude,'customer_longitude',o.customer_longitude,
    'delivery_location',(select jsonb_build_object('latitude',t.latitude,'longitude',t.longitude,'updated_at',t.updated_at) from public.store_delivery_tracking t where t.order_id=o.id),
    'status_history',(select coalesce(jsonb_agg(jsonb_build_object('status',h.new_status,'changed_at',h.changed_at) order by h.changed_at),'[]'::jsonb) from public.store_order_status_history h where h.order_id=o.id),
    'items',coalesce((select jsonb_agg(jsonb_build_object('product_id',i.product_id,'product_name',i.product_name,'unit',i.unit,'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total) order by i.id) from public.store_order_items i where i.order_id=o.id),'[]'::jsonb)
  ) order by o.created_at desc),'[]'::jsonb)
  from (select so.* from public.store_orders so where regexp_replace(coalesce(so.customer_mobile,''),'[^0-9]','','g')=regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g')
    and length(regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g')) between 10 and 15 order by so.created_at desc limit 20) o;
$function$;

create or replace function public.get_customer_store_orders_secure(p_mobile text, p_access_key text)
returns jsonb language sql security definer set search_path = ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',o.id,'order_number',o.order_number,'customer_name',o.customer_name,'order_type',o.order_type,
    'delivery_address',o.delivery_address,'pickup_time',o.pickup_time,'delivery_slot_label',o.delivery_slot_label,
    'payment_method',o.payment_method,'payment_status',o.payment_status,'order_status',o.order_status,
    'subtotal',o.subtotal,'delivery_charge',o.delivery_charge,'total',o.total,'customer_note',o.customer_note,'created_at',o.created_at,
    'delivery_otp',case when o.order_status='completed' then null else o.delivery_otp end,
    'bill_revision_note',(select a.reason from public.store_order_bill_audit a where a.order_id=o.id order by a.created_at desc limit 1),
    'customer_latitude',o.customer_latitude,'customer_longitude',o.customer_longitude,
    'delivery_location',(select jsonb_build_object('latitude',t.latitude,'longitude',t.longitude,'updated_at',t.updated_at) from public.store_delivery_tracking t where t.order_id=o.id),
    'status_history',(select coalesce(jsonb_agg(jsonb_build_object('status',h.new_status,'changed_at',h.changed_at) order by h.changed_at),'[]'::jsonb) from public.store_order_status_history h where h.order_id=o.id),
    'items',coalesce((select jsonb_agg(jsonb_build_object('product_id',i.product_id,'product_name',i.product_name,'unit',i.unit,'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total) order by i.id) from public.store_order_items i where i.order_id=o.id),'[]'::jsonb)
  ) order by o.created_at desc),'[]'::jsonb)
  from (select so.* from public.store_orders so
    join public.store_customer_order_access a on a.order_id=so.id
    where regexp_replace(coalesce(so.customer_mobile,''),'[^0-9]','','g')=regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g')
      and a.access_key_hash=encode(extensions.digest(coalesce(p_access_key,''),'sha256'),'hex')
    order by so.created_at desc limit 30) o;
$function$;
