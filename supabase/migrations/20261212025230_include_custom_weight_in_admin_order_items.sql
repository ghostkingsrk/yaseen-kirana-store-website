-- Preserve loose/custom weight details in the admin order queue payload.
do $$
declare v_definition text; v_updated text;
begin
  select pg_get_functiondef('public.admin_list_store_orders()'::regprocedure) into v_definition;
  v_updated := replace(
    v_definition,
    '''quantity'', i.quantity, ''unit_price'', i.unit_price, ''line_total'', i.line_total',
    '''quantity'', i.quantity, ''custom_weight_grams'', i.custom_weight_grams, ''unit_price'', i.unit_price, ''line_total'', i.line_total'
  );
  if v_updated = v_definition then
    raise exception 'Expected admin order item JSON segment was not found.';
  end if;
  execute v_updated;
end;
$$;
