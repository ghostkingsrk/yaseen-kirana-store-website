-- Keep the legacy delivery-only slot RPC from exposing pickup slots.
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
  select * into v_settings from public.store_delivery_slot_settings where id=1;
  if not found then return jsonb_build_object('enabled',false,'advance_days',7,'slots','[]'::jsonb); end if;
  p_to:=coalesce(p_to,v_today+v_settings.advance_days);
  if p_from is null or p_to is null or p_from<v_today or p_to<p_from or p_to>v_today+v_settings.advance_days or p_to-p_from>30 then
    raise exception 'Delivery slot date range invalid hai.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',x.id,'slot_date',x.slot_date,'start_time',x.start_time,'end_time',x.end_time,
    'capacity',x.capacity,'remaining',greatest(x.capacity-x.booked,0)
  ) order by x.slot_date,x.start_time),'[]'::jsonb)
  into v_slots
  from (
    select s.id,s.slot_date,s.start_time,s.end_time,s.capacity,count(o.id)::integer as booked
    from public.store_delivery_slots s
    left join public.store_orders o on o.delivery_slot_id=s.id and o.order_status<>'cancelled'
    where s.is_active and s.order_type='home_delivery' and s.slot_date between p_from and p_to
    group by s.id,s.slot_date,s.start_time,s.end_time,s.capacity
    having s.capacity-count(o.id)>0
  ) x;
  return jsonb_build_object('enabled',v_settings.enabled,'advance_days',v_settings.advance_days,'slots',coalesce(v_slots,'[]'::jsonb));
end;
$function$;
