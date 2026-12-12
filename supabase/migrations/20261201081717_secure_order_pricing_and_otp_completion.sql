
alter table public.store_orders add column if not exists otp_verified_at timestamptz;

create or replace function public.track_store_order_status()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.order_status is distinct from old.order_status then
  if new.order_status='accepted' and old.order_status <> 'accepted' then
   new.accepted_at:=coalesce(new.accepted_at,now());
   if new.order_type='home_delivery' and new.delivery_otp is null then
    new.delivery_otp:=lpad((floor(random()*1000000))::bigint::text,6,'0');
   end if;
  end if;
  if new.order_status='completed' and new.order_type='home_delivery' and new.otp_verified_at is null then
   raise exception 'Home delivery complete karne ke liye customer OTP verify karein';
  end if;
  if new.order_status='completed' then
   new.completed_at:=coalesce(new.completed_at,now());
   delete from public.store_delivery_tracking where order_id=new.id;
  end if;
  if new.order_status in ('cancelled','completed') then delete from public.store_delivery_tracking where order_id=new.id; end if;
  insert into public.store_order_status_history(order_id,old_status,new_status,changed_by)
  values(new.id,old.order_status,new.order_status,auth.uid());
 end if;
 return new;
end $$;

create or replace function public.admin_verify_delivery_otp(p_order_id uuid,p_otp text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_order public.store_orders%rowtype;
begin
 if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required'; end if;
 select * into v_order from public.store_orders where id=p_order_id for update;
 if not found then raise exception 'Order nahi mila'; end if;
 if v_order.order_type<>'home_delivery' then raise exception 'Pickup order mein delivery OTP nahi hota'; end if;
 if v_order.order_status<>'out_for_delivery' then raise exception 'Order Out for Delivery status mein nahi hai'; end if;
 if v_order.delivery_otp is null or v_order.delivery_otp<>trim(coalesce(p_otp,'')) then raise exception 'OTP galat hai'; end if;
 update public.store_orders set otp_verified_at=now(),order_status='completed' where id=p_order_id;
 return jsonb_build_object('ok',true,'order_number',v_order.order_number,'completed',true);
end $$;

drop function if exists public.place_store_order(text,text,text,text,text,text,text,jsonb);
create function public.place_store_order(
 p_customer_name text,p_customer_mobile text,p_order_type text,p_delivery_address text,p_pickup_time text,
 p_payment_method text,p_customer_note text,p_items jsonb,
 p_customer_latitude double precision default null,p_customer_longitude double precision default null)
returns jsonb language plpgsql security definer set search_path='public'
as $$
declare
 v_order_id uuid; v_order_number bigint; v_subtotal numeric(12,2):=0; v_delivery numeric(12,2):=0; v_total numeric(12,2):=0;
 v_item jsonb; v_product public.store_products%rowtype; v_qty numeric(12,3); v_line numeric(12,2);
 v_unit_price numeric(12,2); v_unit text; v_option public.store_product_price_options%rowtype;
 v_pricing public.store_product_pricing%rowtype; v_settings public.store_delivery_settings%rowtype;
 v_option_id uuid; v_grams integer;
begin
 if length(trim(coalesce(p_customer_name,'')))<2 then raise exception 'Customer name required hai.'; end if;
 if length(regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g')) not between 10 and 15 then raise exception 'Valid mobile number dalein.'; end if;
 if p_order_type not in ('home_delivery','pickup') then raise exception 'Invalid order type.'; end if;
 if p_payment_method not in ('cash','upi') then raise exception 'Invalid payment method.'; end if;
 if p_order_type='home_delivery' and length(trim(coalesce(p_delivery_address,'')))<8 then raise exception 'Home delivery ke liye complete address zaroori hai.'; end if;
 if p_order_type='pickup' and length(trim(coalesce(p_pickup_time,'')))<2 then raise exception 'Pickup arrival time dalein.'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'Cart khaali hai.'; end if;
 if p_customer_latitude is not null and p_customer_latitude not between -90 and 90 then raise exception 'Customer latitude invalid hai'; end if;
 if p_customer_longitude is not null and p_customer_longitude not between -180 and 180 then raise exception 'Customer longitude invalid hai'; end if;
 for v_item in select value from jsonb_array_elements(p_items) loop
  select * into v_product from public.store_products where id=(v_item->>'product_id')::uuid and is_available=true;
  if not found then raise exception 'Ek product ab available nahi hai. Cart refresh karein.'; end if;
  v_qty:=(v_item->>'quantity')::numeric;
  if v_qty<=0 or v_qty>1000 then raise exception 'Invalid product quantity.'; end if;
  v_unit:=coalesce(v_product.unit,'piece'); v_unit_price:=v_product.price;
  v_option_id:=nullif(v_item->>'option_id','')::uuid;
  v_grams:=nullif(v_item->>'custom_weight_grams','')::integer;
  if v_option_id is not null then
   select * into v_option from public.store_product_price_options where id=v_option_id and product_id=v_product.id and is_active=true;
   if not found then raise exception 'Selected pack ab available nahi hai'; end if;
   v_unit_price:=v_option.price; v_unit:=v_option.label;
  elsif v_grams is not null then
   select * into v_pricing from public.store_product_pricing where product_id=v_product.id;
   if not found or not v_pricing.custom_weight_enabled or v_pricing.custom_weight_rate_per_kg is null then raise exception 'Custom weight is product ke liye available nahi hai'; end if;
   if v_grams<v_pricing.custom_weight_min_grams or (v_pricing.custom_weight_max_grams is not null and v_grams>v_pricing.custom_weight_max_grams) or mod(v_grams-v_pricing.custom_weight_min_grams,v_pricing.custom_weight_step_grams)<>0 then raise exception 'Selected custom weight allowed range/step mein nahi hai'; end if;
   v_unit_price:=round(v_pricing.custom_weight_rate_per_kg*v_grams/1000,2); v_unit:=v_grams::text||'g';
  else
   select * into v_pricing from public.store_product_pricing where product_id=v_product.id;
   if found and v_pricing.pricing_mode='quantity' and v_pricing.single_unit_price is not null and v_pricing.bundle_quantity is not null and v_pricing.bundle_price is not null then
    v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);
    v_unit_price:=case when v_qty=0 then 0 else round(v_line/v_qty,2) end;
   end if;
  end if;
  if v_item ? 'custom_unit_price' then raise exception 'Client price is not accepted'; end if;
  if v_option_id is not null or v_grams is not null then v_line:=round(v_unit_price*v_qty,2);
  elsif v_pricing.pricing_mode='quantity' and v_pricing.single_unit_price is not null and v_pricing.bundle_quantity is not null and v_pricing.bundle_price is not null then v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);
  else v_line:=round(v_unit_price*v_qty,2); end if;
  v_subtotal:=v_subtotal+v_line;
 end loop;
 if p_order_type='home_delivery' then
  select * into v_settings from public.store_delivery_settings where id=1;
  if not found or not v_settings.delivery_enabled then raise exception 'Home delivery abhi available nahi hai.'; end if;
  if v_settings.minimum_order_amount is not null and v_subtotal<v_settings.minimum_order_amount then raise exception 'Minimum home delivery order ₹% hai.',v_settings.minimum_order_amount; end if;
  if v_settings.free_delivery_minimum is null or v_subtotal<v_settings.free_delivery_minimum then v_delivery:=coalesce(v_settings.delivery_charge,0); end if;
 end if;
 v_total:=v_subtotal+v_delivery;
 insert into public.store_orders(customer_name,customer_mobile,order_type,delivery_address,pickup_time,payment_method,payment_status,subtotal,delivery_charge,total,customer_note,customer_latitude,customer_longitude)
 values(trim(p_customer_name),regexp_replace(p_customer_mobile,'[^0-9]','','g'),p_order_type,nullif(trim(coalesce(p_delivery_address,'')),''),nullif(trim(coalesce(p_pickup_time,'')),''),p_payment_method,'pending',v_subtotal,v_delivery,v_total,nullif(trim(coalesce(p_customer_note,'')),''),p_customer_latitude,p_customer_longitude)
 returning id,order_number into v_order_id,v_order_number;
 for v_item in select value from jsonb_array_elements(p_items) loop
  select * into v_product from public.store_products where id=(v_item->>'product_id')::uuid;
  v_qty:=(v_item->>'quantity')::numeric; v_unit:=coalesce(v_product.unit,'piece'); v_unit_price:=v_product.price;
  v_option_id:=nullif(v_item->>'option_id','')::uuid; v_grams:=nullif(v_item->>'custom_weight_grams','')::integer;
  if v_option_id is not null then select * into v_option from public.store_product_price_options where id=v_option_id; v_unit_price:=v_option.price;v_unit:=v_option.label;
  elsif v_grams is not null then select * into v_pricing from public.store_product_pricing where product_id=v_product.id;v_unit_price:=round(v_pricing.custom_weight_rate_per_kg*v_grams/1000,2);v_unit:=v_grams::text||'g';
  else select * into v_pricing from public.store_product_pricing where product_id=v_product.id; if found and v_pricing.pricing_mode='quantity' and v_pricing.single_unit_price is not null and v_pricing.bundle_quantity is not null and v_pricing.bundle_price is not null then v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);v_unit_price:=case when v_qty=0 then 0 else round(v_line/v_qty,2) end;end if; end if;
  if v_option_id is not null or v_grams is not null then v_line:=round(v_unit_price*v_qty,2);
  elsif v_pricing.pricing_mode='quantity' and v_pricing.single_unit_price is not null and v_pricing.bundle_quantity is not null and v_pricing.bundle_price is not null then v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);
  else v_line:=round(v_unit_price*v_qty,2);end if;
  insert into public.store_order_items(order_id,product_id,product_name,unit,quantity,unit_price,line_total)
  values(v_order_id,v_product.id,coalesce(v_product.name_hi,v_product.name_en),v_unit,v_qty,v_unit_price,v_line);
 end loop;
 return jsonb_build_object('order_id',v_order_id,'order_number',v_order_number,'subtotal',v_subtotal,'delivery_charge',v_delivery,'total',v_total);
end $$;
grant execute on function public.place_store_order(text,text,text,text,text,text,text,jsonb,double precision,double precision) to anon,authenticated;
