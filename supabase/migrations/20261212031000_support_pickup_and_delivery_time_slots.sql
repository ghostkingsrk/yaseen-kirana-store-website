-- Support separately managed home-delivery and store-pickup time slots.
-- The booking RPC locks the selected slot row before checking capacity so
-- simultaneous checkouts cannot overbook the same slot.
alter table public.store_delivery_slots
  add column if not exists order_type text not null default 'home_delivery';

alter table public.store_delivery_slots
  add constraint store_delivery_slots_order_type_check
  check (order_type in ('home_delivery','pickup'));

create unique index if not exists store_delivery_slots_active_unique_idx
  on public.store_delivery_slots (slot_date, start_time, end_time, order_type)
  where is_active = true;

create index if not exists store_delivery_slots_type_date_idx
  on public.store_delivery_slots (order_type, slot_date, is_active);

create or replace function public.get_available_store_slots(
  p_order_type text,
  p_from date default ((now() at time zone 'Asia/Kolkata')::date),
  p_to date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.store_delivery_slot_settings%rowtype;
  v_slots jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_order_type not in ('home_delivery','pickup') then
    raise exception 'Order type invalid hai.';
  end if;
  select * into v_settings from public.store_delivery_slot_settings where id = 1;
  if not found then
    return jsonb_build_object('enabled', false, 'advance_days', 7, 'slots', '[]'::jsonb);
  end if;
  p_to := coalesce(p_to, v_today + v_settings.advance_days);
  if p_from is null or p_to is null or p_from < v_today or p_to < p_from
     or p_to > v_today + v_settings.advance_days or p_to - p_from > 30 then
    raise exception 'Slot date range invalid hai.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'order_type', x.order_type, 'slot_date', x.slot_date,
    'start_time', x.start_time, 'end_time', x.end_time,
    'capacity', x.capacity, 'remaining', greatest(x.capacity - x.booked, 0)
  ) order by x.slot_date, x.start_time), '[]'::jsonb)
  into v_slots
  from (
    select s.id, s.order_type, s.slot_date, s.start_time, s.end_time,
           s.capacity, count(o.id)::integer as booked
    from public.store_delivery_slots s
    left join public.store_orders o
      on o.delivery_slot_id = s.id and o.order_status <> 'cancelled'
    where s.is_active and s.order_type = p_order_type
      and s.slot_date between p_from and p_to
    group by s.id, s.order_type, s.slot_date, s.start_time, s.end_time, s.capacity
    having s.capacity - count(o.id) > 0
  ) x;
  return jsonb_build_object(
    'enabled', v_settings.enabled, 'advance_days', v_settings.advance_days,
    'slots', coalesce(v_slots, '[]'::jsonb)
  );
end;
$function$;

revoke all on function public.get_available_store_slots(text,date,date) from public;
grant execute on function public.get_available_store_slots(text,date,date) to anon, authenticated;

create or replace function public.place_store_order_with_delivery_slot(
  p_customer_name text, p_customer_mobile text, p_order_type text,
  p_delivery_address text, p_pickup_time text, p_payment_method text,
  p_customer_note text, p_items jsonb,
  p_customer_latitude double precision default null,
  p_customer_longitude double precision default null,
  p_packing_preference jsonb default '{}'::jsonb,
  p_delivery_slot_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.store_delivery_slot_settings%rowtype;
  v_slot public.store_delivery_slots%rowtype;
  v_result jsonb;
  v_order_id uuid;
  v_reserved integer;
  v_label text;
  v_pickup_time text;
begin
  if coalesce(p_order_type, '') not in ('home_delivery','pickup') then
    raise exception 'Order type invalid hai.';
  end if;
  select * into v_settings from public.store_delivery_slot_settings where id = 1;
  if coalesce(v_settings.enabled, false) then
    if p_delivery_slot_id is null then
      raise exception 'Available time slot select karein.';
    end if;
    select * into v_slot from public.store_delivery_slots
      where id = p_delivery_slot_id and order_type = p_order_type and is_active
      for update;
    if not found then
      raise exception 'Selected time slot ab available nahi hai. Dusra slot select karein.';
    end if;
    if v_slot.slot_date < (now() at time zone 'Asia/Kolkata')::date
       or v_slot.slot_date > (now() at time zone 'Asia/Kolkata')::date + coalesce(v_settings.advance_days, 7) then
      raise exception 'Selected time slot date invalid hai.';
    end if;
    select count(*) into v_reserved from public.store_orders
      where delivery_slot_id = p_delivery_slot_id and order_status <> 'cancelled';
    if v_reserved >= v_slot.capacity then
      raise exception 'Ye time slot full ho gaya hai. Dusra slot select karein.';
    end if;
    v_label := to_char(v_slot.slot_date, 'DD Mon YYYY') || ' · ' ||
      to_char(v_slot.start_time, 'HH12:MI AM') || '–' ||
      to_char(v_slot.end_time, 'HH12:MI AM');
  else
    if p_delivery_slot_id is not null then
      raise exception 'Time slot scheduling disabled hai. Checkout refresh karein.';
    end if;
    if p_order_type = 'pickup' and length(trim(coalesce(p_pickup_time,''))) < 2 then
      raise exception 'Pickup ka time batayein.';
    end if;
  end if;
  v_pickup_time := case when p_order_type = 'pickup' and v_label is not null then v_label else p_pickup_time end;
  v_result := public.place_store_order_with_options(
    p_customer_name, p_customer_mobile, p_order_type, p_delivery_address,
    v_pickup_time, p_payment_method, p_customer_note, p_items,
    p_customer_latitude, p_customer_longitude, p_packing_preference
  );
  v_order_id := (v_result->>'order_id')::uuid;
  if p_delivery_slot_id is not null then
    update public.store_orders
       set delivery_slot_id = p_delivery_slot_id, delivery_slot_label = v_label
     where id = v_order_id;
  end if;
  return v_result || jsonb_build_object('delivery_slot_label', v_label);
end;
$function$;

revoke all on function public.place_store_order_with_delivery_slot(text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb,uuid) from public;
grant execute on function public.place_store_order_with_delivery_slot(text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb,uuid) to anon, authenticated;
