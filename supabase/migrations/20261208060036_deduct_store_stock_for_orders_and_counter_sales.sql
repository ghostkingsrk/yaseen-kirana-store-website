
alter table public.store_orders
  add column if not exists inventory_deducted boolean not null default false;

alter table public.store_order_items
  add column if not exists stock_quantity numeric(12,3) not null default 0;

alter table public.store_counter_sale_items
  add column if not exists stock_quantity numeric(12,3) not null default 0;

create or replace function public.calculate_store_stock_quantity(
  p_product_id uuid,
  p_quantity numeric,
  p_unit_label text default null,
  p_weight_grams integer default null
)
returns numeric
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_unit text;
  v_label text := lower(btrim(coalesce(p_unit_label,'')));
  v_amount numeric;
  v_measure text;
begin
  if p_product_id is null or p_quantity is null or p_quantity <= 0 then
    return 0;
  end if;

  select lower(btrim(coalesce(p.unit,'piece')))
    into v_unit
    from public.store_products p
   where p.id = p_product_id;

  if not found then
    raise exception 'Product not found for stock calculation';
  end if;

  if p_weight_grams is not null and p_weight_grams > 0 then
    v_amount := p_weight_grams;
    v_measure := 'g';
  elsif v_label ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(kg|kgs|kilogram|kilograms)$' then
    v_amount := substring(v_label from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_measure := 'kg';
  elsif v_label ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(g|gm|gms|gram|grams)$' then
    v_amount := substring(v_label from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_measure := 'g';
  else
    return round(p_quantity,3);
  end if;

  if v_unit in ('kg','kgs','kilogram','kilograms') then
    return round(p_quantity * case when v_measure='kg' then v_amount else v_amount/1000 end,3);
  elsif v_unit in ('g','gm','gms','gram','grams') then
    return round(p_quantity * case when v_measure='kg' then v_amount*1000 else v_amount end,3);
  end if;

  -- Piece/packet stock is counted as one base unit per selected pack.
  return round(p_quantity,3);
end;
$function$;

grant execute on function public.calculate_store_stock_quantity(uuid,numeric,text,integer) to authenticated;

create or replace function public.place_store_order(
 p_customer_name text,
 p_customer_mobile text,
 p_order_type text,
 p_delivery_address text,
 p_pickup_time text,
 p_payment_method text,
 p_customer_note text,
 p_items jsonb,
 p_customer_latitude double precision default null,
 p_customer_longitude double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
 v_order_id uuid;
 v_order_number bigint;
 v_subtotal numeric(12,2):=0;
 v_delivery numeric(12,2):=0;
 v_total numeric(12,2):=0;
 v_item jsonb;
 v_product public.store_products%rowtype;
 v_qty numeric(12,3);
 v_line numeric(12,2);
 v_unit_price numeric(12,2);
 v_unit text;
 v_option public.store_product_price_options%rowtype;
 v_pricing public.store_product_pricing%rowtype;
 v_settings public.store_delivery_settings%rowtype;
 v_option_id uuid;
 v_grams integer;
 v_stock_quantity numeric(12,3);
 v_stock_after numeric(12,3);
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

 -- Recalculate prices from the catalogue; client-supplied prices are never trusted.
 for v_item in select value from jsonb_array_elements(p_items) loop
  select * into v_product
    from public.store_products
   where id=(v_item->>'product_id')::uuid and is_available=true;
  if not found then raise exception 'Ek product ab available nahi hai. Cart refresh karein.'; end if;

  v_qty:=(v_item->>'quantity')::numeric;
  if v_qty is null or v_qty<=0 or v_qty>1000 then raise exception 'Invalid product quantity.'; end if;
  v_unit:=coalesce(v_product.unit,'piece');
  v_unit_price:=v_product.price;
  v_option_id:=nullif(v_item->>'option_id','')::uuid;
  v_grams:=nullif(v_item->>'custom_weight_grams','')::integer;

  if v_option_id is not null then
   select * into v_option
     from public.store_product_price_options
    where id=v_option_id and product_id=v_product.id and is_active=true;
   if not found then raise exception 'Selected pack ab available nahi hai'; end if;
   v_unit_price:=v_option.price;
   v_unit:=v_option.label;
  elsif v_grams is not null then
   select * into v_pricing from public.store_product_pricing where product_id=v_product.id;
   if not found or not v_pricing.custom_weight_enabled or v_pricing.custom_weight_rate_per_kg is null then raise exception 'Custom weight is product ke liye available nahi hai'; end if;
   if v_grams<v_pricing.custom_weight_min_grams
      or (v_pricing.custom_weight_max_grams is not null and v_grams>v_pricing.custom_weight_max_grams)
      or mod(v_grams-v_pricing.custom_weight_min_grams,v_pricing.custom_weight_step_grams)<>0 then
     raise exception 'Selected custom weight allowed range/step mein nahi hai';
   end if;
   v_unit_price:=round(v_pricing.custom_weight_rate_per_kg*v_grams/1000,2);
   v_unit:=v_grams::text||'g';
  else
   select * into v_pricing from public.store_product_pricing where product_id=v_product.id;
   if found and v_pricing.pricing_mode='quantity'
      and v_pricing.single_unit_price is not null
      and v_pricing.bundle_quantity is not null
      and v_pricing.bundle_price is not null then
    v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);
    v_unit_price:=round(v_line/v_qty,2);
   end if;
  end if;

  if v_item ? 'custom_unit_price' then raise exception 'Client price is not accepted'; end if;
  if v_option_id is not null or v_grams is not null then
   v_line:=round(v_unit_price*v_qty,2);
  elsif v_pricing.pricing_mode='quantity'
     and v_pricing.single_unit_price is not null
     and v_pricing.bundle_quantity is not null
     and v_pricing.bundle_price is not null then
   v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);
  else
   v_line:=round(v_unit_price*v_qty,2);
  end if;
  v_subtotal:=v_subtotal+v_line;
 end loop;

 if p_order_type='home_delivery' then
  select * into v_settings from public.store_delivery_settings where id=1;
  if not found or not v_settings.delivery_enabled then raise exception 'Home delivery abhi available nahi hai.'; end if;
  if v_settings.minimum_order_amount is not null and v_subtotal<v_settings.minimum_order_amount then
   raise exception 'Minimum home delivery order ₹% hai.',v_settings.minimum_order_amount;
  end if;
  if v_settings.free_delivery_minimum is null or v_subtotal<v_settings.free_delivery_minimum then
   v_delivery:=coalesce(v_settings.delivery_charge,0);
  end if;
 end if;

 v_total:=v_subtotal+v_delivery;
 insert into public.store_orders(
  customer_name,customer_mobile,order_type,delivery_address,pickup_time,
  payment_method,payment_status,subtotal,delivery_charge,total,customer_note,
  customer_latitude,customer_longitude,inventory_deducted
 ) values (
  trim(p_customer_name),regexp_replace(p_customer_mobile,'[^0-9]','','g'),p_order_type,
  nullif(trim(coalesce(p_delivery_address,'')),''),nullif(trim(coalesce(p_pickup_time,'')),''),
  p_payment_method,'pending',v_subtotal,v_delivery,v_total,
  nullif(trim(coalesce(p_customer_note,'')),''),p_customer_latitude,p_customer_longitude,false
 ) returning id,order_number into v_order_id,v_order_number;

 -- Deduct inventory inside the same transaction as the order. Conditional UPDATE
 -- serializes concurrent orders and prevents stock from going below zero.
 for v_item in select value from jsonb_array_elements(p_items) loop
  select * into v_product from public.store_products where id=(v_item->>'product_id')::uuid;
  if not found then raise exception 'Product not found while reserving stock'; end if;

  v_qty:=(v_item->>'quantity')::numeric;
  v_unit:=coalesce(v_product.unit,'piece');
  v_unit_price:=v_product.price;
  v_option_id:=nullif(v_item->>'option_id','')::uuid;
  v_grams:=nullif(v_item->>'custom_weight_grams','')::integer;
  v_stock_quantity:=v_qty;

  if v_option_id is not null then
   select * into v_option from public.store_product_price_options
    where id=v_option_id and product_id=v_product.id and is_active=true;
   if not found then raise exception 'Selected pack ab available nahi hai'; end if;
   v_unit:=v_option.label;
   v_unit_price:=v_option.price;
   v_stock_quantity:=public.calculate_store_stock_quantity(v_product.id,v_qty,v_unit,v_option.weight_grams);
  elsif v_grams is not null then
   select * into v_pricing from public.store_product_pricing where product_id=v_product.id;
   if not found then raise exception 'Custom weight pricing not found'; end if;
   v_unit:=v_grams::text||'g';
   v_unit_price:=round(v_pricing.custom_weight_rate_per_kg*v_grams/1000,2);
   v_stock_quantity:=public.calculate_store_stock_quantity(v_product.id,v_qty,v_unit,v_grams);
  else
   select * into v_pricing from public.store_product_pricing where product_id=v_product.id;
   if found and v_pricing.pricing_mode='quantity'
      and v_pricing.single_unit_price is not null
      and v_pricing.bundle_quantity is not null
      and v_pricing.bundle_price is not null then
    v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);
    v_unit_price:=round(v_line/v_qty,2);
   end if;
  end if;

  if v_option_id is not null or v_grams is not null then
   v_line:=round(v_unit_price*v_qty,2);
  elsif v_pricing.pricing_mode='quantity'
     and v_pricing.single_unit_price is not null
     and v_pricing.bundle_quantity is not null
     and v_pricing.bundle_price is not null then
   v_line:=public.calculate_store_quantity_price(v_qty::integer,v_pricing.single_unit_price,v_pricing.bundle_quantity,v_pricing.bundle_price);
  else
   v_line:=round(v_unit_price*v_qty,2);
  end if;

  if v_stock_quantity<=0 then raise exception 'Invalid stock quantity for %',v_product.name_en; end if;
  update public.store_products
     set stock_qty=stock_qty-v_stock_quantity,updated_at=now()
   where id=v_product.id and is_available=true and stock_qty>=v_stock_quantity
   returning stock_qty into v_stock_after;
  if not found then
   select stock_qty into v_stock_after from public.store_products where id=v_product.id;
   raise exception 'Stock insufficient for %. Available: %, required: % %',
     v_product.name_en,coalesce(v_stock_after,0),v_stock_quantity,v_product.unit;
  end if;

  insert into public.store_order_items(
   order_id,product_id,product_name,unit,quantity,unit_price,line_total,stock_quantity
  ) values (
   v_order_id,v_product.id,coalesce(v_product.name_hi,v_product.name_en),
   v_unit,v_qty,v_unit_price,v_line,v_stock_quantity
  );
 end loop;

 update public.store_orders set inventory_deducted=true where id=v_order_id;
 return jsonb_build_object('order_id',v_order_id,'order_number',v_order_number,
   'subtotal',v_subtotal,'delivery_charge',v_delivery,'total',v_total);
end;
$function$;

create or replace function public.place_store_order_with_offer(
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
 p_claim_offer boolean default false,
 p_offer_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
 v_result jsonb;
 v_order_id uuid;
 v_mobile text;
 v_offer public.store_offers%rowtype;
 v_product public.store_products%rowtype;
 v_base numeric;
 v_new_subtotal numeric;
 v_delivery_charge numeric;
 v_free_minimum numeric;
 v_stock_quantity numeric(12,3);
 v_stock_after numeric(12,3);
begin
 v_result:=public.place_store_order(
  p_customer_name,p_customer_mobile,p_order_type,p_delivery_address,p_pickup_time,
  p_payment_method,p_customer_note,p_items,p_customer_latitude,p_customer_longitude
 );

 if coalesce(p_claim_offer,false) then
  if p_offer_id is null then raise exception 'Select an offer to claim'; end if;
  select * into v_offer from public.store_offers
   where id=p_offer_id and is_active=true
    and (starts_at is null or starts_at<=now())
    and (ends_at is null or ends_at>=now())
   for share;
  if not found then raise exception 'Offer is no longer active'; end if;

  v_order_id:=(v_result->>'order_id')::uuid;
  v_base:=coalesce((v_result->>'subtotal')::numeric,0);
  if v_base<v_offer.minimum_order then raise exception 'Offer ke liye minimum cart ₹% hai',v_offer.minimum_order; end if;

  v_mobile:=regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  if v_offer.is_first_order_only and exists(
    select 1 from public.store_orders o
     where regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=v_mobile
       and o.id<>v_order_id and o.order_status<>'cancelled'
  ) then raise exception 'Welcome offer sirf first order par available hai'; end if;

  if v_offer.reward_product_id is null then raise exception 'Offer reward product set nahi hai'; end if;
  select * into v_product from public.store_products
   where id=v_offer.reward_product_id and is_available=true;
  if not found then raise exception 'Offer reward product ab available nahi hai'; end if;

  v_stock_quantity:=public.calculate_store_stock_quantity(v_product.id,1,coalesce(v_product.unit,'piece'),null);
  update public.store_products
     set stock_qty=stock_qty-v_stock_quantity,updated_at=now()
   where id=v_product.id and is_available=true and stock_qty>=v_stock_quantity
   returning stock_qty into v_stock_after;
  if not found then
   select stock_qty into v_stock_after from public.store_products where id=v_product.id;
   raise exception 'Offer reward stock insufficient for %. Available: % %',
     v_product.name_en,coalesce(v_stock_after,0),v_product.unit;
  end if;

  insert into public.store_order_items(
   order_id,product_id,product_name,unit,quantity,unit_price,line_total,stock_quantity
  ) values (
   v_order_id,v_product.id,coalesce(v_product.name_hi,v_product.name_en),
   coalesce(v_product.unit,'piece'),1,v_offer.reward_price,v_offer.reward_price,v_stock_quantity
  );

  v_new_subtotal:=v_base+v_offer.reward_price;
  v_delivery_charge:=coalesce((v_result->>'delivery_charge')::numeric,0);
  select free_delivery_minimum into v_free_minimum from public.store_delivery_settings where id=1;
  if p_order_type='home_delivery' and v_free_minimum is not null and v_new_subtotal>=v_free_minimum then
   v_delivery_charge:=0;
  end if;
  update public.store_orders set subtotal=v_new_subtotal,delivery_charge=v_delivery_charge,
    total=v_new_subtotal+v_delivery_charge where id=v_order_id;
  v_result:=v_result||jsonb_build_object('subtotal',v_new_subtotal,
    'delivery_charge',v_delivery_charge,'total',v_new_subtotal+v_delivery_charge,
    'claimed_offer_id',p_offer_id);
 end if;
 return v_result;
end;
$function$;

create or replace function public.create_counter_sale_idempotent(
 p_client_bill_id uuid,
 p_customer_name text,
 p_customer_mobile text,
 p_payment_method text,
 p_payment_status text,
 p_notes text,
 p_items jsonb
)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
 v_sale_id uuid;
 v_counter_number bigint;
 v_subtotal numeric(12,2):=0;
 v_item jsonb;
 v_name text;
 v_unit text;
 v_qty numeric(12,3);
 v_price numeric(12,2);
 v_product_id uuid;
 v_is_custom boolean;
 v_line numeric(12,2);
 v_existing public.store_counter_sales%rowtype;
 v_product public.store_products%rowtype;
 v_stock_quantity numeric(12,3);
 v_stock_after numeric(12,3);
begin
 if auth.uid() is null or not exists (
   select 1 from public.store_admin_users where user_id=auth.uid()
 ) then raise exception 'Admin access required'; end if;
 if p_client_bill_id is null then raise exception 'Bill ID required'; end if;

 select * into v_existing from public.store_counter_sales where client_request_id=p_client_bill_id;
 if found then
  return jsonb_build_object('id',v_existing.id,'counter_number',v_existing.counter_number,
   'subtotal',v_existing.subtotal,'total',v_existing.total,'already_synced',true);
 end if;

 if p_payment_method not in ('cash','upi','card','credit') then raise exception 'Invalid payment method'; end if;
 if p_payment_status not in ('paid','pending') then raise exception 'Invalid payment status'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then
  raise exception 'Bill mein kam se kam ek item add karein';
 end if;

 insert into public.store_counter_sales(
  client_request_id,customer_name,customer_mobile,payment_method,payment_status,notes
 ) values (
  p_client_bill_id,nullif(trim(p_customer_name),''),nullif(trim(p_customer_mobile),''),
  p_payment_method,p_payment_status,nullif(trim(p_notes),'')
 ) returning id,counter_number into v_sale_id,v_counter_number;

 for v_item in select value from jsonb_array_elements(p_items) loop
  v_name:=nullif(trim(v_item->>'product_name'),'');
  v_unit:=coalesce(nullif(trim(v_item->>'unit'),''),'piece');
  v_qty:=(v_item->>'quantity')::numeric;
  v_price:=(v_item->>'unit_price')::numeric;
  v_is_custom:=coalesce((v_item->>'is_custom')::boolean,false);
  v_product_id:=nullif(v_item->>'product_id','')::uuid;

  if v_name is null or v_qty is null or v_qty<=0 or v_price is null or v_price<0 then
   raise exception 'Item ka naam, valid quantity aur price check karein';
  end if;

  v_stock_quantity:=0;
  if v_product_id is not null then
   select * into v_product from public.store_products where id=v_product_id for update;
   if not found then raise exception 'Selected product nahi mila'; end if;
   v_stock_quantity:=public.calculate_store_stock_quantity(v_product_id,v_qty,v_unit,null);
   if v_stock_quantity<=0 then raise exception 'Invalid stock quantity for %',v_name; end if;
   update public.store_products set stock_qty=stock_qty-v_stock_quantity,updated_at=now()
    where id=v_product_id and stock_qty>=v_stock_quantity
    returning stock_qty into v_stock_after;
   if not found then
    select stock_qty into v_stock_after from public.store_products where id=v_product_id;
    raise exception 'Stock insufficient for %. Available: %, required: % %',
      v_name,coalesce(v_stock_after,0),v_stock_quantity,v_product.unit;
   end if;
  else
   v_is_custom:=true;
  end if;

  v_line:=round(v_qty*v_price,2);
  v_subtotal:=v_subtotal+v_line;
  insert into public.store_counter_sale_items(
   sale_id,product_id,product_name,unit,quantity,unit_price,line_total,is_custom,stock_quantity
  ) values (
   v_sale_id,v_product_id,v_name,v_unit,v_qty,v_price,v_line,v_is_custom,v_stock_quantity
  );
 end loop;

 update public.store_counter_sales set subtotal=v_subtotal,total=v_subtotal where id=v_sale_id;
 return jsonb_build_object('id',v_sale_id,'counter_number',v_counter_number,
  'subtotal',v_subtotal,'total',v_subtotal,'already_synced',false);
end;
$function$;

create or replace function public.create_counter_sale(
 p_customer_name text,
 p_customer_mobile text,
 p_payment_method text,
 p_payment_status text,
 p_notes text,
 p_items jsonb
)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
begin
 return public.create_counter_sale_idempotent(
  gen_random_uuid(),p_customer_name,p_customer_mobile,p_payment_method,p_payment_status,p_notes,p_items
 );
end;
$function$;

create or replace function public.admin_edit_store_order_bill(
 p_order_id uuid,
 p_items jsonb,
 p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
 v_uid uuid:=auth.uid();
 v_order public.store_orders%rowtype;
 v_old_items jsonb;
 v_new_items jsonb;
 v_subtotal numeric(12,2);
 v_old_subtotal numeric(12,2);
 v_old_total numeric(12,2);
 v_total numeric(12,2);
 v_old_lines text;
 v_new_lines text;
 v_body text;
 v_item jsonb;
 v_product_id uuid;
 v_product public.store_products%rowtype;
 v_qty numeric(12,3);
 v_price numeric(12,2);
 v_unit text;
 v_stock_quantity numeric(12,3);
 v_stock_after numeric(12,3);
begin
 if v_uid is null or not public.is_store_admin() then raise exception 'Admin access required'; end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'Bill must contain at least one item'; end if;

 select * into v_order from public.store_orders where id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 if v_order.order_status in ('completed','cancelled') then raise exception 'Completed/cancelled bill cannot be edited'; end if;

 select coalesce(jsonb_agg(jsonb_build_object(
   'id',id,'product_id',product_id,'product_name',product_name,'unit',unit,
   'quantity',quantity,'unit_price',unit_price,'line_total',line_total,'stock_quantity',stock_quantity
 ) order by id),'[]'::jsonb)
 into v_old_items from public.store_order_items where order_id=p_order_id;

 v_old_subtotal:=v_order.subtotal;
 v_old_total:=v_order.total;

 if exists (
  select 1 from jsonb_array_elements(p_items) x
   where coalesce(x->>'product_name','')=''
      or coalesce(x->>'unit','')=''
      or coalesce((x->>'quantity')::numeric,0)<=0
      or coalesce((x->>'unit_price')::numeric,-1)<0
 ) then raise exception 'Invalid bill item'; end if;

 -- Releasing the original reservation and reserving the revised bill happen atomically.
 if v_order.inventory_deducted then
  for v_item in select value from jsonb_array_elements(v_old_items) loop
   v_product_id:=nullif(v_item->>'product_id','')::uuid;
   if v_product_id is not null then
    v_stock_quantity:=coalesce(nullif((v_item->>'stock_quantity')::numeric,0),
      public.calculate_store_stock_quantity(v_product_id,(v_item->>'quantity')::numeric,v_item->>'unit',null));
    update public.store_products set stock_qty=stock_qty+v_stock_quantity,updated_at=now()
     where id=v_product_id;
   end if;
  end loop;
 end if;

 delete from public.store_order_items where order_id=p_order_id;
 v_subtotal:=0;

 for v_item in select value from jsonb_array_elements(p_items) loop
  v_product_id:=nullif(v_item->>'product_id','')::uuid;
  v_qty:=(v_item->>'quantity')::numeric;
  v_price:=(v_item->>'unit_price')::numeric;
  v_unit:=v_item->>'unit';
  v_stock_quantity:=0;

  if v_product_id is not null then
   select * into v_product from public.store_products where id=v_product_id for update;
   if not found then raise exception 'Bill product not found'; end if;
   v_stock_quantity:=public.calculate_store_stock_quantity(v_product_id,v_qty,v_unit,null);
   if v_stock_quantity<=0 then raise exception 'Invalid stock quantity for %',v_item->>'product_name'; end if;
   update public.store_products set stock_qty=stock_qty-v_stock_quantity,updated_at=now()
    where id=v_product_id and stock_qty>=v_stock_quantity
    returning stock_qty into v_stock_after;
   if not found then
    select stock_qty into v_stock_after from public.store_products where id=v_product_id;
    raise exception 'Stock insufficient for %. Available: %, required: % %',
      v_item->>'product_name',coalesce(v_stock_after,0),v_stock_quantity,v_product.unit;
   end if;
  end if;

  insert into public.store_order_items(
   order_id,product_id,product_name,unit,quantity,unit_price,line_total,stock_quantity
  ) values (
   p_order_id,v_product_id,v_item->>'product_name',v_unit,v_qty,v_price,
   round(v_qty*v_price,2),v_stock_quantity
  );
  v_subtotal:=v_subtotal+round(v_qty*v_price,2);
 end loop;

 v_total:=v_subtotal+v_order.delivery_charge;
 update public.store_orders set subtotal=v_subtotal,total=v_total,
  inventory_deducted=true,updated_at=now() where id=p_order_id;

 select coalesce(jsonb_agg(jsonb_build_object(
   'id',id,'product_id',product_id,'product_name',product_name,'unit',unit,
   'quantity',quantity,'unit_price',unit_price,'line_total',line_total,'stock_quantity',stock_quantity
 ) order by id),'[]'::jsonb)
 into v_new_items from public.store_order_items where order_id=p_order_id;

 insert into public.store_order_bill_audit(
  order_id,admin_user_id,reason,old_items,new_items,old_subtotal,new_subtotal,old_total,new_total
 ) values (
  p_order_id,v_uid,nullif(trim(coalesce(p_reason,'')),''),v_old_items,v_new_items,
  v_old_subtotal,v_subtotal,v_old_total,v_total
 );

 select coalesce(string_agg(
   coalesce(x->>'product_name','Item')||' ('||coalesce(x->>'unit','')||') × '||
   coalesce(x->>'quantity','0')||' @ ₹'||coalesce(x->>'unit_price','0')||
   ' = ₹'||coalesce(x->>'line_total','0'),E'\n'
 ),'—') into v_old_lines from jsonb_array_elements(v_old_items) x;

 select coalesce(string_agg(
   coalesce(x->>'product_name','Item')||' ('||coalesce(x->>'unit','')||') × '||
   coalesce(x->>'quantity','0')||' @ ₹'||coalesce(x->>'unit_price','0')||
   ' = ₹'||coalesce(x->>'line_total','0'),E'\n'
 ),'—') into v_new_lines from jsonb_array_elements(v_new_items) x;

 v_body:='Aapke order #'||v_order.order_number||' ka bill update hua hai.'
  ||E'\n\nPURANA BILL\n'||v_old_lines||E'\nSubtotal: ₹'||v_old_subtotal||E'\nTotal: ₹'||v_old_total
  ||E'\n\nREVISED BILL\n'||v_new_lines||E'\nSubtotal: ₹'||v_subtotal
  ||E'\nDelivery: ₹'||coalesce(v_order.delivery_charge,0)||E'\nNaya Total: ₹'||v_total
  ||case when nullif(trim(coalesce(p_reason,'')),'') is not null then E'\nAdmin note: '||trim(p_reason) else '' end;

 insert into public.store_notifications(audience_role,customer_mobile,order_id,title,body,target_url)
 values('customer',regexp_replace(v_order.customer_mobile,'[^0-9]','','g'),p_order_id,
  'Bill revised · Order #'||v_order.order_number,v_body,'/?open=my-orders');

 return jsonb_build_object('ok',true,'subtotal',v_subtotal,
  'delivery_charge',v_order.delivery_charge,'total',v_total,'items',v_new_items);
end;
$function$;

create or replace function public.restore_store_stock_after_order_cancel()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
 v_item record;
 v_stock_quantity numeric(12,3);
begin
 if old.order_status is distinct from 'cancelled'
    and new.order_status='cancelled'
    and old.inventory_deducted then
  for v_item in
   select product_id,quantity,unit,stock_quantity
     from public.store_order_items
    where order_id=new.id and product_id is not null
  loop
   v_stock_quantity:=coalesce(nullif(v_item.stock_quantity,0),
    public.calculate_store_stock_quantity(v_item.product_id,v_item.quantity,v_item.unit,null));
   update public.store_products
      set stock_qty=stock_qty+v_stock_quantity,updated_at=now()
    where id=v_item.product_id;
  end loop;

  update public.store_orders set inventory_deducted=false where id=new.id;
 end if;
 return new;
end;
$function$;

drop trigger if exists trg_restore_store_stock_after_order_cancel on public.store_orders;
create trigger trg_restore_store_stock_after_order_cancel
after update of order_status on public.store_orders
for each row execute function public.restore_store_stock_after_order_cancel();

revoke all on function public.restore_store_stock_after_order_cancel() from public, anon, authenticated;
