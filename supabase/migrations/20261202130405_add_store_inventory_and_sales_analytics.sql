
alter table public.store_products add column if not exists purchase_cost numeric(12,2);
alter table public.store_products drop constraint if exists store_products_purchase_cost_nonnegative;
alter table public.store_products add constraint store_products_purchase_cost_nonnegative check (purchase_cost is null or purchase_cost >= 0);
alter table public.store_order_items add column if not exists unit_cost numeric(12,2);
alter table public.store_counter_sale_items add column if not exists unit_cost numeric(12,2);
create or replace function public.snapshot_store_item_cost()
returns trigger language plpgsql security definer set search_path=''
as $$ begin
 if new.unit_cost is null and new.product_id is not null then
   select p.purchase_cost into new.unit_cost from public.store_products p where p.id=new.product_id;
 end if;
 return new;
end $$;
drop trigger if exists trg_snapshot_order_item_cost on public.store_order_items;
create trigger trg_snapshot_order_item_cost before insert or update of product_id on public.store_order_items for each row execute function public.snapshot_store_item_cost();
drop trigger if exists trg_snapshot_counter_item_cost on public.store_counter_sale_items;
create trigger trg_snapshot_counter_item_cost before insert or update of product_id on public.store_counter_sale_items for each row execute function public.snapshot_store_item_cost();
update public.store_order_items i set unit_cost=p.purchase_cost from public.store_products p where i.product_id=p.id and i.unit_cost is null and p.purchase_cost is not null;
update public.store_counter_sale_items i set unit_cost=p.purchase_cost from public.store_products p where i.product_id=p.id and i.unit_cost is null and p.purchase_cost is not null;
create table if not exists public.store_inventory_settings (
 id integer primary key default 1 check (id=1),
 low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0 and low_stock_threshold <= 100000),
 updated_at timestamptz not null default now()
);
insert into public.store_inventory_settings(id,low_stock_threshold) values(1,5) on conflict(id) do nothing;
alter table public.store_inventory_settings enable row level security;
revoke all on public.store_inventory_settings from anon;
revoke all on public.store_inventory_settings from authenticated;
grant select,insert,update on public.store_inventory_settings to authenticated;
drop policy if exists store_inventory_settings_admin_all on public.store_inventory_settings;
create policy store_inventory_settings_admin_all on public.store_inventory_settings for all to authenticated using (public.is_store_admin()) with check (public.is_store_admin());
create or replace function public.admin_get_sales_report(p_from date default (current_date - 29), p_to date default current_date)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required.'; end if;
 if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then raise exception 'Date range invalid. Maximum 367 days allowed.'; end if;
 with online_sales as (
   select o.id,o.created_at,o.subtotal,o.delivery_charge,o.total from public.store_orders o
   where o.payment_status='paid' and o.order_status<>'cancelled' and o.created_at>=p_from::timestamptz and o.created_at<(p_to+1)::timestamptz
 ), counter_sales as (
   select s.id,s.created_at,s.subtotal,0::numeric as delivery_charge,s.total from public.store_counter_sales s
   where s.payment_status='paid' and s.created_at>=p_from::timestamptz and s.created_at<(p_to+1)::timestamptz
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
   left join (select created_at::date as report_date,sum(total) as revenue,count(*) as orders from online_sales group by 1) o on o.report_date=d.dt::date
   left join (select created_at::date as report_date,sum(total) as revenue,count(*) as orders from counter_sales group by 1) c on c.report_date=d.dt::date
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
revoke all on function public.admin_get_sales_report(date,date) from public,anon;
grant execute on function public.admin_get_sales_report(date,date) to authenticated;
create or replace function public.get_customer_store_orders(p_mobile text)
returns jsonb language sql security definer set search_path=''
as $function$
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',o.id,'order_number',o.order_number,'customer_name',o.customer_name,'order_type',o.order_type,
 'delivery_address',o.delivery_address,'pickup_time',o.pickup_time,'payment_method',o.payment_method,
 'payment_status',o.payment_status,'order_status',o.order_status,'subtotal',o.subtotal,
 'delivery_charge',o.delivery_charge,'total',o.total,'customer_note',o.customer_note,'created_at',o.created_at,
 'delivery_otp',o.delivery_otp,'customer_latitude',o.customer_latitude,'customer_longitude',o.customer_longitude,
 'delivery_location',(select jsonb_build_object('latitude',t.latitude,'longitude',t.longitude,'updated_at',t.updated_at) from public.store_delivery_tracking t where t.order_id=o.id),
 'status_history',(select coalesce(jsonb_agg(jsonb_build_object('status',h.new_status,'changed_at',h.changed_at) order by h.changed_at),'[]'::jsonb) from public.store_order_status_history h where h.order_id=o.id),
 'items',coalesce((select jsonb_agg(jsonb_build_object('product_id',i.product_id,'product_name',i.product_name,'unit',i.unit,'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total) order by i.id) from public.store_order_items i where i.order_id=o.id),'[]'::jsonb)
 ) order by o.created_at desc),'[]'::jsonb)
 from (select so.* from public.store_orders so where regexp_replace(coalesce(so.customer_mobile,''),'[^0-9]','','g')=regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g')
 and length(regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g')) between 10 and 15 order by so.created_at desc limit 20) o;
$function$;
