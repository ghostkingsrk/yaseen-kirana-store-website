
create or replace function public.admin_get_sales_report(p_from date default (current_date - 29), p_to date default current_date)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required.'; end if;
 if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then raise exception 'Date range invalid. Maximum 367 days allowed.'; end if;
 with online_sales as (
   select o.id,o.created_at,o.subtotal,o.delivery_charge,o.total from public.store_orders o
   where o.payment_status='paid' and o.order_status<>'cancelled'
     and o.created_at >= (p_from::timestamp at time zone 'Asia/Kolkata')
     and o.created_at < ((p_to+1)::timestamp at time zone 'Asia/Kolkata')
 ), counter_sales as (
   select s.id,s.created_at,s.subtotal,0::numeric as delivery_charge,s.total from public.store_counter_sales s
   where s.payment_status='paid'
     and s.created_at >= (p_from::timestamp at time zone 'Asia/Kolkata')
     and s.created_at < ((p_to+1)::timestamp at time zone 'Asia/Kolkata')
 ), totals as (
   select (select count(*) from online_sales)+(select count(*) from counter_sales) as order_count,
   coalesce((select sum(total) from online_sales),0)+coalesce((select sum(total) from counter_sales),0) as revenue,
   coalesce((select sum(subtotal) from online_sales),0)+coalesce((select sum(subtotal) from counter_sales),0) as subtotal,
   coalesce((select sum(delivery_charge) from online_sales),0) as delivery_revenue
 ), item_rows as (
   select i.product_id,i.product_name,i.quantity,i.line_total,i.unit_cost from public.store_order_items i join online_sales s on s.id=i.order_id
   union all
   select i.product_id,i.product_name,i.quantity,i.line_total,i.unit_cost from public.store_counter_sale_items i join counter_sales s on s.id=i.sale_id
 ), item_totals as (
   select coalesce(sum(line_total),0) as item_revenue,
   coalesce(sum(unit_cost*quantity) filter(where unit_cost is not null),0) as known_cost,
   count(*) filter(where unit_cost is null and product_id is not null) as missing_cost_lines from item_rows
 ), daily as (
   select d.dt::date as report_date,coalesce(o.revenue,0)+coalesce(c.revenue,0) as revenue,coalesce(o.orders,0)+coalesce(c.orders,0) as orders
   from generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') as d(dt)
   left join (select (created_at at time zone 'Asia/Kolkata')::date as report_date,sum(total) as revenue,count(*) as orders from online_sales group by 1) o on o.report_date=d.dt::date
   left join (select (created_at at time zone 'Asia/Kolkata')::date as report_date,sum(total) as revenue,count(*) as orders from counter_sales group by 1) c on c.report_date=d.dt::date
 ), top_products as (
   select product_name,sum(quantity) as quantity,sum(line_total) as revenue from item_rows group by product_name order by sum(line_total) desc limit 10
 )
 select jsonb_build_object('from',p_from,'to',p_to,'order_count',t.order_count,'revenue',t.revenue,'subtotal',t.subtotal,
 'delivery_revenue',t.delivery_revenue,'average_order',case when t.order_count>0 then round(t.revenue/t.order_count,2) else 0 end,
 'item_revenue',it.item_revenue,'known_cost',it.known_cost,'gross_profit_estimate',it.item_revenue-it.known_cost,
 'missing_cost_lines',it.missing_cost_lines,
 'daily',coalesce((select jsonb_agg(to_jsonb(d) order by d.report_date) from daily d),'[]'::jsonb),
 'top_products',coalesce((select jsonb_agg(to_jsonb(tp)) from top_products tp),'[]'::jsonb))
 into result from totals t cross join item_totals it;
 return result;
end $$;
