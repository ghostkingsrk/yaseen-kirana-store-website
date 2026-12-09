-- UPI payment verification and cashbook sales tracking.
-- Additive migration: preserves existing orders and cashbook entries.

alter table public.store_orders
  add column if not exists paid_at timestamptz,
  add column if not exists payment_reference text,
  add column if not exists payment_verified_by uuid references auth.users(id);

-- Keep historical paid UPI orders visible in the cashbook. New verifications
-- use the exact verification timestamp recorded by the RPC below.
update public.store_orders
   set paid_at = coalesce(updated_at, created_at)
 where payment_method = 'upi'
   and payment_status = 'paid'
   and paid_at is null;

create index if not exists store_orders_paid_upi_paid_at_idx
  on public.store_orders (paid_at)
  where payment_method = 'upi' and payment_status = 'paid';

create or replace function public.admin_mark_store_order_paid(
  p_order_id uuid,
  p_payment_reference text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_order public.store_orders%rowtype;
  v_reference text := nullif(trim(coalesce(p_payment_reference, '')), '');
  v_already_paid boolean := false;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then
    raise exception 'Admin access required.';
  end if;

  if p_order_id is null then
    raise exception 'Order ID required.';
  end if;
  if v_reference is not null and char_length(v_reference) > 100 then
    raise exception 'UPI reference 100 characters se chhota hona chahiye.';
  end if;

  select * into v_order
    from public.store_orders
   where id = p_order_id
   for update;

  if not found then
    raise exception 'Order nahi mila.';
  end if;
  if lower(coalesce(v_order.payment_method, '')) <> 'upi' then
    raise exception 'Sirf UPI order ko is action se Paid mark kar sakte hain.';
  end if;
  if v_order.order_status = 'cancelled' then
    raise exception 'Cancelled order ko Paid mark nahi kar sakte. Refund/payment ko alag handle karein.';
  end if;

  if v_order.payment_status = 'paid' then
    v_already_paid := true;
    if v_order.paid_at is null then
      update public.store_orders
         set paid_at = coalesce(updated_at, created_at),
             payment_reference = coalesce(payment_reference, v_reference),
             payment_verified_by = coalesce(payment_verified_by, auth.uid())
       where id = p_order_id
       returning * into v_order;
    end if;
  elsif v_order.payment_status = 'pending' then
    update public.store_orders
       set payment_status = 'paid',
           paid_at = now(),
           payment_reference = v_reference,
           payment_verified_by = auth.uid(),
           updated_at = now()
     where id = p_order_id
     returning * into v_order;
  else
    raise exception 'Is order ka payment status % hai; pehle payment details check karein.', v_order.payment_status;
  end if;

  return jsonb_build_object(
    'success', true,
    'already_paid', v_already_paid,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'total', v_order.total,
    'payment_status', v_order.payment_status,
    'paid_at', v_order.paid_at,
    'payment_reference', v_order.payment_reference
  );
end;
$function$;

revoke all on function public.admin_mark_store_order_paid(uuid, text) from public;
revoke all on function public.admin_mark_store_order_paid(uuid, text) from anon;
grant execute on function public.admin_mark_store_order_paid(uuid, text) to authenticated;

create or replace function public.admin_list_store_orders()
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

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'customer_name', o.customer_name,
    'customer_mobile', o.customer_mobile,
    'order_type', o.order_type,
    'delivery_address', o.delivery_address,
    'pickup_time', o.pickup_time,
    'payment_method', o.payment_method,
    'payment_status', o.payment_status,
    'payment_reference', o.payment_reference,
    'paid_at', o.paid_at,
    'order_status', o.order_status,
    'subtotal', o.subtotal,
    'delivery_charge', o.delivery_charge,
    'total', o.total,
    'customer_note', o.customer_note,
    'created_at', o.created_at,
    'delivery_otp', o.delivery_otp,
    'customer_latitude', o.customer_latitude,
    'customer_longitude', o.customer_longitude,
    'delivery_location', (
      select jsonb_build_object(
        'latitude', t.latitude,
        'longitude', t.longitude,
        'updated_at', t.updated_at
      )
      from public.store_delivery_tracking t
      where t.order_id = o.id
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_id', i.product_id,
        'product_name', i.product_name,
        'unit', i.unit,
        'quantity', i.quantity,
        'unit_price', i.unit_price,
        'line_total', i.line_total
      ) order by i.id)
      from public.store_order_items i
      where i.order_id = o.id
    ), '[]'::jsonb)
  ) order by o.created_at desc), '[]'::jsonb)
    into result
    from (select * from public.store_orders order by created_at desc limit 100) o;

  return result;
end;
$function$;

-- Sales reports use the payment verification date for online orders.
create or replace function public.admin_get_sales_report(
  p_from date default (CURRENT_DATE - 29),
  p_to date default CURRENT_DATE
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
    select s.id, s.created_at as paid_at, s.subtotal,
           0::numeric as delivery_charge, s.total
      from public.store_counter_sales s
     where s.payment_status = 'paid'
       and s.created_at >= (p_from::timestamp at time zone 'Asia/Kolkata')
       and s.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Kolkata')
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
