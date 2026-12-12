do $$
declare def text;
begin
 def:=pg_get_functiondef('public.admin_get_sales_report(date,date)'::regprocedure);
 def:=replace(def,'count(*) filter(where unit_cost is null and product_id is not null)','count(*) filter(where unit_cost is null)');
 execute def;
end $$;
