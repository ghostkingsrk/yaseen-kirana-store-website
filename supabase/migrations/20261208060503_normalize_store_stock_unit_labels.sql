
create or replace function public.calculate_store_stock_quantity(
  p_product_id uuid,
  p_quantity numeric,
  p_unit_label text default null,
  p_weight_grams integer default null
)
returns numeric
language plpgsql
stable
security invoker
set search_path to ''
as $function$
declare
  v_unit text;
  v_label text := lower(btrim(coalesce(p_unit_label,'')));
  v_amount numeric;
  v_measure text;
  v_base_amount numeric;
  v_base_measure text;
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

  -- Resolve the selected pack/custom weight into grams or kilograms.
  if p_weight_grams is not null and p_weight_grams > 0 then
    v_amount := p_weight_grams;
    v_measure := 'g';
  elsif v_label ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(kg|kgs|kilo|kilogram|kilograms)$' then
    v_amount := substring(v_label from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_measure := 'kg';
  elsif v_label ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(g|gm|gms|gram|grams)$' then
    v_amount := substring(v_label from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_measure := 'g';
  else
    return round(p_quantity,3);
  end if;

  -- Stock quantity is expressed in the product's configured display unit.
  -- Accept both bare units (Kg) and sized units (1 kg, 500g).
  if v_unit ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(kg|kgs|kilo|kilogram|kilograms)$' then
    v_base_amount := substring(v_unit from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_base_measure := 'kg';
  elsif v_unit ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(g|gm|gms|gram|grams)$' then
    v_base_amount := substring(v_unit from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_base_measure := 'g';
  elsif v_unit in ('kg','kgs','kilo','kilogram','kilograms','किलो','किलोग्राम') then
    v_base_amount := 1;
    v_base_measure := 'kg';
  elsif v_unit in ('g','gm','gms','gram','grams','ग्राम') then
    v_base_amount := 1;
    v_base_measure := 'g';
  else
    -- Packet/piece stock is counted as one base unit per selected pack.
    return round(p_quantity,3);
  end if;

  if v_measure='kg' and v_base_measure='kg' then
    return round(p_quantity*v_amount/v_base_amount,3);
  elsif v_measure='g' and v_base_measure='kg' then
    return round(p_quantity*(v_amount/1000)/v_base_amount,3);
  elsif v_measure='kg' and v_base_measure='g' then
    return round(p_quantity*(v_amount*1000)/v_base_amount,3);
  end if;
  return round(p_quantity*v_amount/v_base_amount,3);
end;
$function$;
