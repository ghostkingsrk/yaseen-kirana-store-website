-- Combined customer checkout RPC for the native app: preserve manually claimed
-- offers, packing preferences, and capacity-controlled pickup/delivery slots.
create or replace function public.place_store_order_with_offer_and_delivery_slot(
  p_customer_name text,p_customer_mobile text,p_order_type text,p_delivery_address text,
  p_pickup_time text,p_payment_method text,p_customer_note text,p_items jsonb,
  p_customer_latitude double precision default null,p_customer_longitude double precision default null,
  p_claim_offer boolean default false,p_offer_id uuid default null,
  p_packing_preference jsonb default '{}'::jsonb,p_delivery_slot_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_settings public.store_delivery_slot_settings%rowtype; v_slot public.store_delivery_slots%rowtype;
  v_result jsonb; v_order_id uuid; v_reserved integer; v_label text; v_pickup_time text;
  v_note text; v_preference jsonb;
begin
  if coalesce(p_order_type,'') not in ('home_delivery','pickup') then raise exception 'Order type invalid hai.'; end if;
  if p_packing_preference is not null and jsonb_typeof(p_packing_preference)<>'object' then raise exception 'Packing preference format invalid hai.'; end if;
  v_note:=nullif(trim(coalesce(p_packing_preference->>'note','')),'');
  if v_note is not null and char_length(v_note)>300 then raise exception 'Packing note 300 characters se chhota hona chahiye.'; end if;
  v_preference:=jsonb_build_object(
    'keep_items_together',coalesce((p_packing_preference->>'keep_items_together')::boolean,false),
    'separate_heavy_light',coalesce((p_packing_preference->>'separate_heavy_light')::boolean,false),
    'cleaning_away_from_food',coalesce((p_packing_preference->>'cleaning_away_from_food')::boolean,false),
    'less_plastic',coalesce((p_packing_preference->>'less_plastic')::boolean,false),'note',v_note
  );
  select * into v_settings from public.store_delivery_slot_settings where id=1;
  if coalesce(v_settings.enabled,false) then
    if p_delivery_slot_id is null then raise exception 'Available time slot select karein.'; end if;
    select * into v_slot from public.store_delivery_slots where id=p_delivery_slot_id and order_type=p_order_type and is_active for update;
    if not found then raise exception 'Selected time slot ab available nahi hai. Dusra slot select karein.'; end if;
    if v_slot.slot_date<(now() at time zone 'Asia/Kolkata')::date or v_slot.slot_date>(now() at time zone 'Asia/Kolkata')::date+coalesce(v_settings.advance_days,7) then raise exception 'Selected time slot date invalid hai.'; end if;
    select count(*) into v_reserved from public.store_orders where delivery_slot_id=p_delivery_slot_id and order_status<>'cancelled';
    if v_reserved>=v_slot.capacity then raise exception 'Ye time slot full ho gaya hai. Dusra slot select karein.'; end if;
    v_label:=to_char(v_slot.slot_date,'DD Mon YYYY')||' · '||to_char(v_slot.start_time,'HH12:MI AM')||'–'||to_char(v_slot.end_time,'HH12:MI AM');
  else
    if p_delivery_slot_id is not null then raise exception 'Time slot scheduling disabled hai. Checkout refresh karein.'; end if;
    if p_order_type='pickup' and length(trim(coalesce(p_pickup_time,'')))<2 then raise exception 'Pickup ka time batayein.'; end if;
  end if;
  v_pickup_time:=case when p_order_type='pickup' and v_label is not null then v_label else p_pickup_time end;
  v_result:=public.place_store_order_with_offer(
    p_customer_name,p_customer_mobile,p_order_type,p_delivery_address,v_pickup_time,p_payment_method,
    p_customer_note,p_items,p_customer_latitude,p_customer_longitude,coalesce(p_claim_offer,false),p_offer_id
  );
  v_order_id:=(v_result->>'order_id')::uuid;
  update public.store_orders set packing_preference=v_preference,
    delivery_slot_id=case when p_delivery_slot_id is null then delivery_slot_id else p_delivery_slot_id end,
    delivery_slot_label=case when p_delivery_slot_id is null then delivery_slot_label else v_label end
  where id=v_order_id;
  return v_result||jsonb_build_object('delivery_slot_label',v_label,'packing_preference',v_preference);
end;
$function$;
revoke all on function public.place_store_order_with_offer_and_delivery_slot(text,text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid) from public;
grant execute on function public.place_store_order_with_offer_and_delivery_slot(text,text,text,text,text,text,text,jsonb,double precision,double precision,boolean,uuid,jsonb,uuid) to anon, authenticated;
