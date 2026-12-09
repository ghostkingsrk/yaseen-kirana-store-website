create or replace function public.get_available_store_delivery_slots(
  p_from date default ((now() at time zone 'Asia/Kolkata')::date),
  p_to date default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_settings public.store_delivery_slot_settings%rowtype;
  v_slots jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into v_settings from public.store_delivery_slot_settings where id = 1;
  if not found then return jsonb_build_object('enabled', false, 'advance_days', 7, 'slots', '[]'::jsonb); end if;
  p_to := coalesce(p_to, v_today + v_settings.advance_days);
  if p_from is null or p_to is null or p_from < v_today or p_to < p_from
     or p_to > v_today + v_settings.advance_days or p_to - p_from > 30 then
    raise exception 'Delivery slot date range invalid hai.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'slot_date', x.slot_date, 'start_time', x.start_time,
    'end_time', x.end_time, 'capacity', x.capacity,
    'remaining', greatest(x.capacity - x.booked, 0)
  ) order by x.slot_date, x.start_time), '[]'::jsonb)
  into v_slots
  from (
    select s.id, s.slot_date, s.start_time, s.end_time, s.capacity, count(o.id)::integer as booked
    from public.store_delivery_slots s
    left join public.store_orders o on o.delivery_slot_id = s.id and o.order_status <> 'cancelled'
    where s.is_active and s.slot_date between p_from and p_to
    group by s.id, s.slot_date, s.start_time, s.end_time, s.capacity
    having s.capacity - count(o.id) > 0
  ) x;
  return jsonb_build_object('enabled', v_settings.enabled, 'advance_days', v_settings.advance_days, 'slots', coalesce(v_slots, '[]'::jsonb));
end;
$function$;

create or replace function public.place_store_order_with_delivery_slot(
  p_customer_name text, p_customer_mobile text, p_order_type text,
  p_delivery_address text, p_pickup_time text, p_payment_method text,
  p_customer_note text, p_items jsonb,
  p_customer_latitude double precision default null,
  p_customer_longitude double precision default null,
  p_packing_preference jsonb default '{}'::jsonb,
  p_delivery_slot_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_settings public.store_delivery_slot_settings%rowtype;
  v_slot public.store_delivery_slots%rowtype;
  v_result jsonb;
  v_order_id uuid;
  v_reserved integer;
  v_label text;
begin
  select * into v_settings from public.store_delivery_slot_settings where id = 1;
  if coalesce(p_order_type, '') = 'pickup' then
    if p_delivery_slot_id is not null then raise exception 'Store pickup ke liye delivery slot select nahi karna.'; end if;
  elsif coalesce(p_order_type, '') = 'home_delivery' then
    if coalesce(v_settings.enabled, false) and p_delivery_slot_id is null then
      raise exception 'Home delivery ke liye available delivery slot select karein.';
    end if;
    if not coalesce(v_settings.enabled, false) and p_delivery_slot_id is not null then
      raise exception 'Delivery slot scheduling abhi disabled hai. Checkout refresh karein.';
    end if;
    if p_delivery_slot_id is not null then
      select * into v_slot from public.store_delivery_slots where id = p_delivery_slot_id for update;
      if not found or not v_slot.is_active then raise exception 'Selected delivery slot ab available nahi hai.'; end if;
      if v_slot.slot_date < (now() at time zone 'Asia/Kolkata')::date
         or v_slot.slot_date > (now() at time zone 'Asia/Kolkata')::date + coalesce(v_settings.advance_days, 7) then
        raise exception 'Selected delivery slot date invalid hai.';
      end if;
      select count(*) into v_reserved from public.store_orders
       where delivery_slot_id = p_delivery_slot_id and order_status <> 'cancelled';
      if v_reserved >= v_slot.capacity then raise exception 'Ye delivery slot ab full ho gaya hai. Dusra slot select karein.'; end if;
      v_label := to_char(v_slot.slot_date, 'DD Mon YYYY') || ' · ' ||
        to_char(v_slot.start_time, 'HH12:MI AM') || '–' || to_char(v_slot.end_time, 'HH12:MI AM');
    end if;
  else raise exception 'Order type invalid hai.'; end if;
  v_result := public.place_store_order_with_options(
    p_customer_name, p_customer_mobile, p_order_type, p_delivery_address,
    p_pickup_time, p_payment_method, p_customer_note, p_items,
    p_customer_latitude, p_customer_longitude, p_packing_preference
  );
  v_order_id := (v_result->>'order_id')::uuid;
  if p_delivery_slot_id is not null then
    update public.store_orders set delivery_slot_id = p_delivery_slot_id, delivery_slot_label = v_label where id = v_order_id;
  end if;
  return v_result || jsonb_build_object('delivery_slot_label', v_label);
end;
$function$;