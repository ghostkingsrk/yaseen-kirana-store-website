alter table public.store_counter_sales
  add column if not exists paid_at timestamptz,
  add column if not exists payment_reference text,
  add column if not exists payment_verified_by uuid references auth.users(id);

update public.store_counter_sales
   set paid_at = coalesce(paid_at, created_at),
       payment_verified_by = coalesce(payment_verified_by, created_by)
 where payment_status = 'paid'
   and paid_at is null;

create or replace function public.admin_mark_counter_sale_paid(
  p_sale_id uuid,
  p_payment_reference text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_sale public.store_counter_sales%rowtype;
  v_reference text := nullif(trim(coalesce(p_payment_reference, '')), '');
  v_already_paid boolean := false;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then
    raise exception 'Admin access required.';
  end if;
  if p_sale_id is null then raise exception 'Counter bill ID required.'; end if;
  if v_reference is not null and char_length(v_reference) > 100 then
    raise exception 'UPI reference 100 characters se chhota hona chahiye.';
  end if;

  select * into v_sale
    from public.store_counter_sales
   where id = p_sale_id
   for update;
  if not found then raise exception 'Counter bill nahi mila.'; end if;
  if lower(coalesce(v_sale.payment_method, '')) <> 'upi' then
    raise exception 'Sirf UPI counter bill ko is action se Paid mark kar sakte hain.';
  end if;

  if v_sale.payment_status = 'paid' then
    v_already_paid := true;
    update public.store_counter_sales
       set paid_at = coalesce(paid_at, created_at),
           payment_verified_by = coalesce(payment_verified_by, created_by),
           payment_reference = coalesce(payment_reference, v_reference)
     where id = p_sale_id
     returning * into v_sale;
  elsif v_sale.payment_status = 'pending' then
    update public.store_counter_sales
       set payment_status = 'paid',
           paid_at = now(),
           payment_reference = v_reference,
           payment_verified_by = auth.uid()
     where id = p_sale_id
     returning * into v_sale;
  else
    raise exception 'Is bill ka payment status % hai; pehle details check karein.', v_sale.payment_status;
  end if;

  return jsonb_build_object(
    'success', true,
    'already_paid', v_already_paid,
    'sale_id', v_sale.id,
    'counter_number', v_sale.counter_number,
    'total', v_sale.total,
    'payment_status', v_sale.payment_status,
    'paid_at', v_sale.paid_at,
    'payment_reference', v_sale.payment_reference
  );
end;
$function$;

revoke all on function public.admin_mark_counter_sale_paid(uuid, text) from public;
grant execute on function public.admin_mark_counter_sale_paid(uuid, text) to authenticated;

create or replace function public.admin_get_sales_report(
  p_from date default (current_date - 29),
  p_to date default current_date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  result jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then
    raise exception 'Admin access required.';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 366 then
    raise exception 'Date range invalid. Maximum 367 days allowed.';
  end if;

  with online_sales as (
    select o.id, coalesce(o.paid_at, o.created_at) as paid_at,
           o.subtotal, o.delivery_charge, o.total
      from public.store_orders o
     where o.payment_status = 'paid'
       and o.order_status <> 'cancelled'
       and coalesce(o.paid_at, o.created_at) >= (p_from::timestamp at time zone 'Asia/Kolkata')
       and coalesce(o.paid_at, o.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
  ),
  counter_sales as (
    select s.id, coalesce(s.paid_at, s.created_at) as paid_at,
           s.subtotal, 0::numeric as delivery_charge, s.total
      from public.store_counter_sales s
     where s.payment_status = 'paid'
       and coalesce(s.paid_at, s.created_at) >= (p_from::timestamp at time zone 'Asia/Kolkata')
       and coalesce(s.paid_at, s.created_at) < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
  ),
  totals as (
    select
      (select count(*) from online_sales) + (select count(*) from counter_sales) as order_count,
      coalesce((select sum(total) from online_sales), 0) + coalesce((select sum(total) from counter_sales), 0) as revenue,
      coalesce((select sum(subtotal) from online_sales), 0) + coalesce((select sum(subtotal) from counter_sales), 0) as subtotal,
      coalesce((select sum(delivery_charge) from online_sales), 0) as delivery_revenue
  ),
  item_rows as (
    select i.product_id, i.product_name, i.quantity, i.line_total, i.unit_cost
      from public.store_order_items i join online_sales s on s.id = i.order_id
    union all
    select i.product_id, i.product_name, i.quantity, i.line_total, i.unit_cost
      from public.store_counter_sale_items i join counter_sales s on s.id = i.sale_id
  ),
  item_totals as (
    select coalesce(sum(line_total), 0) as item_revenue,
           coalesce(sum(unit_cost * quantity) filter (where unit_cost is not null), 0) as known_cost,
           count(*) filter (where unit_cost is null) as missing_cost_lines
      from item_rows
  ),
  daily as (
    select d.dt::date as report_date,
           coalesce(o.revenue, 0) + coalesce(c.revenue, 0) as revenue,
           coalesce(o.orders, 0) + coalesce(c.orders, 0) as orders
      from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d(dt)
      left join (
        select (paid_at at time zone 'Asia/Kolkata')::date as report_date,
               sum(total) as revenue, count(*) as orders
          from online_sales group by 1
      ) o on o.report_date = d.dt::date
      left join (
        select (paid_at at time zone 'Asia/Kolkata')::date as report_date,
               sum(total) as revenue, count(*) as orders
          from counter_sales group by 1
      ) c on c.report_date = d.dt::date
  ),
  top_products as (
    select product_name, sum(quantity) as quantity, sum(line_total) as revenue
      from item_rows group by product_name
     order by sum(line_total) desc limit 10
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'order_count', t.order_count,
    'revenue', t.revenue,
    'subtotal', t.subtotal,
    'delivery_revenue', t.delivery_revenue,
    'average_order', case when t.order_count > 0 then round(t.revenue / t.order_count, 2) else 0 end,
    'item_revenue', it.item_revenue,
    'known_cost', it.known_cost,
    'gross_profit_estimate', it.item_revenue - it.known_cost,
    'missing_cost_lines', it.missing_cost_lines,
    'daily', coalesce((select jsonb_agg(to_jsonb(d) order by d.report_date) from daily d), '[]'::jsonb),
    'top_products', coalesce((select jsonb_agg(to_jsonb(tp)) from top_products tp), '[]'::jsonb)
  )
    into result
    from totals t cross join item_totals it;

  return result;
end;
$function$;
