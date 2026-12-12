-- Festival campaigns may only contain products customers can currently buy.
do $$
declare v_definition text; v_updated text;
begin
  select pg_get_functiondef('public.admin_save_store_festival_campaign(uuid,text,text,text,date,date,boolean,integer,uuid[])'::regprocedure) into v_definition;
  v_updated := replace(
    v_definition,
    'left join public.store_products p on p.id=requested.product_id',
    'left join public.store_products p on p.id=requested.product_id and p.is_available=true'
  );
  if v_updated <> v_definition then execute v_updated; end if;
end;
$$;
