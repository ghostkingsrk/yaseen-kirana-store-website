create table if not exists public.store_delivery_slot_settings (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  advance_days smallint not null default 7 check (advance_days between 1 and 30),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public.store_delivery_slot_settings(id, enabled, advance_days)
values (1, false, 7) on conflict (id) do nothing;

create table if not exists public.store_delivery_slots (
  id uuid primary key default gen_random_uuid(),
  slot_date date not null,
  start_time time not null,
  end_time time not null,
  capacity integer not null check (capacity between 1 and 500),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  constraint store_delivery_slots_time_check check (end_time > start_time),
  constraint store_delivery_slots_unique unique (slot_date, start_time, end_time)
);
create index if not exists store_delivery_slots_date_active_idx on public.store_delivery_slots(slot_date, is_active);
alter table public.store_delivery_slots enable row level security;
alter table public.store_delivery_slot_settings enable row level security;

drop policy if exists "Admins manage delivery slots" on public.store_delivery_slots;
create policy "Admins manage delivery slots" on public.store_delivery_slots for all to authenticated
  using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
drop policy if exists "Admins manage delivery slot settings" on public.store_delivery_slot_settings;
create policy "Admins manage delivery slot settings" on public.store_delivery_slot_settings for all to authenticated
  using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

alter table public.store_orders
  add column if not exists delivery_slot_id uuid references public.store_delivery_slots(id),
  add column if not exists delivery_slot_label text;

create or replace function public.get_available_store_delivery_slots(
  p_from date default ((now() at time zone 'Asia/Kolkata')::date),
  p_to date default (((now() at time zone 'Asia/Kolkata')::date) + 7)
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
revoke all on function public.get_available_store_delivery_slots(date, date) from public;
grant execute on function public.get_available_store_delivery_slots(date, date) to anon, authenticated;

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
revoke all on function public.place_store_order_with_delivery_slot(text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb,uuid) from public;
grant execute on function public.place_store_order_with_delivery_slot(text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb,uuid) to anon, authenticated;

create or replace function public.admin_list_store_orders()
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare result jsonb;
begin
  if auth.uid() is null or not exists (select 1 from public.store_admin_users a where a.user_id = auth.uid()) then
    raise exception 'Admin access required.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'customer_name', o.customer_name,
    'customer_mobile', o.customer_mobile, 'order_type', o.order_type,
    'delivery_address', o.delivery_address, 'pickup_time', o.pickup_time,
    'delivery_slot_label', o.delivery_slot_label,
    'payment_method', o.payment_method, 'payment_status', o.payment_status,
    'payment_reference', o.payment_reference, 'paid_at', o.paid_at,
    'packing_preference', o.packing_preference, 'packing_checklist', o.packing_checklist,
    'packing_verified_at', o.packing_verified_at, 'order_status', o.order_status,
    'subtotal', o.subtotal, 'delivery_charge', o.delivery_charge, 'total', o.total,
    'customer_note', o.customer_note, 'created_at', o.created_at, 'delivery_otp', o.delivery_otp,
    'customer_latitude', o.customer_latitude, 'customer_longitude', o.customer_longitude,
    'delivery_location', (select jsonb_build_object('latitude', t.latitude, 'longitude', t.longitude, 'updated_at', t.updated_at) from public.store_delivery_tracking t where t.order_id = o.id),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product_id', i.product_id, 'product_name', i.product_name, 'unit', i.unit, 'quantity', i.quantity, 'unit_price', i.unit_price, 'line_total', i.line_total) order by i.id) from public.store_order_items i where i.order_id = o.id), '[]'::jsonb)
  ) order by o.created_at desc), '[]'::jsonb)
  into result from (select * from public.store_orders order by created_at desc limit 100) o;
  return result;
end;
$function$;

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
