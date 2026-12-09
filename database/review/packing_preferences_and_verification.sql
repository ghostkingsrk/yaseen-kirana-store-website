-- Customer packing instructions and a fast Admin packing checklist.
alter table public.store_orders
  add column if not exists packing_preference jsonb not null default '{}'::jsonb,
  add column if not exists packing_checklist jsonb not null default '[]'::jsonb,
  add column if not exists packing_verified_at timestamptz,
  add column if not exists packing_verified_by uuid references auth.users(id);

create or replace function public.place_store_order_with_options(
  p_customer_name text,
  p_customer_mobile text,
  p_order_type text,
  p_delivery_address text,
  p_pickup_time text,
  p_payment_method text,
  p_customer_note text,
  p_items jsonb,
  p_customer_latitude double precision default null,
  p_customer_longitude double precision default null,
  p_packing_preference jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_result jsonb;
  v_order_id uuid;
  v_preference jsonb;
  v_note text;
begin
  if p_packing_preference is not null and jsonb_typeof(p_packing_preference) <> 'object' then
    raise exception 'Packing preference format invalid hai.';
  end if;

  v_note := nullif(trim(coalesce(p_packing_preference->>'note', '')), '');
  if v_note is not null and char_length(v_note) > 300 then
    raise exception 'Packing note 300 characters se chhota hona chahiye.';
  end if;

  v_preference := jsonb_build_object(
    'keep_items_together', coalesce((p_packing_preference->>'keep_items_together')::boolean, false),
    'separate_heavy_light', coalesce((p_packing_preference->>'separate_heavy_light')::boolean, false),
    'cleaning_away_from_food', coalesce((p_packing_preference->>'cleaning_away_from_food')::boolean, false),
    'less_plastic', coalesce((p_packing_preference->>'less_plastic')::boolean, false),
    'note', v_note
  );

  v_result := public.place_store_order(
    p_customer_name, p_customer_mobile, p_order_type, p_delivery_address,
    p_pickup_time, p_payment_method, p_customer_note, p_items,
    p_customer_latitude, p_customer_longitude
  );
  v_order_id := (v_result->>'order_id')::uuid;

  update public.store_orders
     set packing_preference = v_preference
   where id = v_order_id;

  return v_result || jsonb_build_object('packing_preference', v_preference);
end;
$function$;

revoke all on function public.place_store_order_with_options(text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb) from public;
grant execute on function public.place_store_order_with_options(text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb) to anon, authenticated;

create or replace function public.admin_list_store_orders()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  result jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then
    raise exception 'Admin access required.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'customer_name', o.customer_name,
    'customer_mobile', o.customer_mobile,
    'order_type', o.order_type,
    'delivery_address', o.delivery_address,
    'pickup_time', o.pickup_time,
    'payment_method', o.payment_method,
    'payment_status', o.payment_status,
    'payment_reference', o.payment_reference,
    'paid_at', o.paid_at,
    'packing_preference', o.packing_preference,
    'packing_checklist', o.packing_checklist,
    'packing_verified_at', o.packing_verified_at,
    'order_status', o.order_status,
    'subtotal', o.subtotal,
    'delivery_charge', o.delivery_charge,
    'total', o.total,
    'customer_note', o.customer_note,
    'created_at', o.created_at,
    'delivery_otp', o.delivery_otp,
    'customer_latitude', o.customer_latitude,
    'customer_longitude', o.customer_longitude,
    'delivery_location', (
      select jsonb_build_object(
        'latitude', t.latitude,
        'longitude', t.longitude,
        'updated_at', t.updated_at
      )
      from public.store_delivery_tracking t
      where t.order_id = o.id
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_id', i.product_id,
        'product_name', i.product_name,
        'unit', i.unit,
        'quantity', i.quantity,
        'unit_price', i.unit_price,
        'line_total', i.line_total
      ) order by i.id)
      from public.store_order_items i
      where i.order_id = o.id
    ), '[]'::jsonb)
  ) order by o.created_at desc), '[]'::jsonb)
    into result
    from (select * from public.store_orders order by created_at desc limit 100) o;

  return result;
end;
$function$;
