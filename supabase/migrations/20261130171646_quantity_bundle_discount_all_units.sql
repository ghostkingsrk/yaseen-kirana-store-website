
create or replace function public.calculate_store_quantity_price(
  p_quantity integer,
  p_single_unit_price numeric,
  p_bundle_quantity integer,
  p_bundle_price numeric
)
returns numeric(12,2)
language sql
immutable
security invoker
set search_path = pg_catalog
as $function$
  select case
    when p_quantity is null
      or p_single_unit_price is null
      or p_bundle_quantity is null
      or p_bundle_price is null
      or p_quantity < 0
      or p_single_unit_price < 0
      or p_bundle_quantity <= 0
      or p_bundle_price < 0
    then null
    when p_quantity = 0 then 0::numeric
    when p_quantity >= p_bundle_quantity
      then round(p_quantity::numeric * p_bundle_price / p_bundle_quantity, 2)
    else round(p_quantity::numeric * p_single_unit_price, 2)
  end;
$function$;

comment on function public.calculate_store_quantity_price(integer, numeric, integer, numeric)
is 'Quantity pricing: below bundle threshold use single-unit price; at or above threshold apply bundle per-unit rate to every unit.';

revoke all on function public.calculate_store_quantity_price(integer, numeric, integer, numeric) from public;
grant execute on function public.calculate_store_quantity_price(integer, numeric, integer, numeric) to anon, authenticated, service_role;
