
alter function public.calculate_store_stock_quantity(uuid,numeric,text,integer) security invoker;
revoke all on function public.calculate_store_stock_quantity(uuid,numeric,text,integer) from public, anon, authenticated;
grant execute on function public.calculate_store_stock_quantity(uuid,numeric,text,integer) to authenticated;
