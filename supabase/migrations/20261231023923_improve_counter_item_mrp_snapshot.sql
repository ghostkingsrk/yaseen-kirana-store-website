-- Keep bill-time MRP snapshots accurate for counter sale items.
-- Pack MRP takes precedence; custom gram weights use the catalogue MRP per kg/g.
create or replace function public.snapshot_store_item_mrp()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
  v_mrp numeric(12,2);
  v_product_unit text;
  v_option_mrp numeric(12,2);
  v_grams numeric;
begin
  new.mrp_snapshot := null;
  if new.product_id is null then
    return new;
  end if;

  select p.mrp, p.unit
    into v_mrp, v_product_unit
    from public.store_products p
   where p.id = new.product_id;

  select o.mrp
    into v_option_mrp
    from public.store_product_price_options o
   where o.product_id = new.product_id
     and o.option_kind = 'weight'
     and o.is_active = true
     and lower(trim(o.label)) = lower(trim(coalesce(new.unit, '')))
   order by o.sort_order
   limit 1;

  if v_option_mrp is not null
     and v_option_mrp > coalesce(new.unit_price, 0) then
    new.mrp_snapshot := v_option_mrp;
    return new;
  end if;

  if v_mrp is null or v_mrp <= 0 then
    return new;
  end if;

  if lower(trim(coalesce(new.unit, ''))) = lower(trim(coalesce(v_product_unit, ''))) then
    if v_mrp > coalesce(new.unit_price, 0) then
      new.mrp_snapshot := v_mrp;
    end if;
    return new;
  end if;

  if lower(trim(coalesce(v_product_unit, ''))) in ('kg','kgs','kilogram','kilograms')
     and lower(trim(coalesce(new.unit, ''))) ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(g|gm|gms|gram|grams)$' then
    v_grams := substring(lower(trim(new.unit)) from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_mrp := round(v_mrp * v_grams / 1000, 2);
  elsif lower(trim(coalesce(v_product_unit, ''))) in ('g','gm','gms','gram','grams')
     and lower(trim(coalesce(new.unit, ''))) ~ '^[0-9]+([.][0-9]+)?[[:space:]]*(g|gm|gms|gram|grams)$' then
    v_grams := substring(lower(trim(new.unit)) from '^([0-9]+([.][0-9]+)?)')::numeric;
    v_mrp := round(v_mrp * v_grams, 2);
  else
    return new;
  end if;

  if v_mrp > coalesce(new.unit_price, 0) then
    new.mrp_snapshot := v_mrp;
  end if;
  return new;
end;
$function$;
