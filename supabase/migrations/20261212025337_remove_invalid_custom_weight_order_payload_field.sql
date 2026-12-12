-- Remove an invalid reference to a column that is not present on store_order_items.
-- This is idempotent for fresh databases where the version-marker migration was already corrected.
do $$
declare v_definition text; v_updated text;
begin
  select pg_get_functiondef('public.admin_list_store_orders()'::regprocedure) into v_definition;
  v_updated := replace(v_definition, '''custom_weight_grams'', i.custom_weight_grams, ', '');
  if v_updated <> v_definition then execute v_updated; end if;
end;
$$;
