create or replace function public.get_customer_monthly_savings(p_mobile text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_mobile text := regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g');
  v_start timestamptz := date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  v_end timestamptz := (date_trunc('month', now() at time zone 'Asia/Kolkata') + interval '1 month') at time zone 'Asia/Kolkata';
  v_challenge public.store_monthly_savings_challenge%rowtype;
  v_savings numeric(12,2) := 0;
  v_orders integer := 0;
begin
  if length(v_mobile) not between 10 and 15 then raise exception 'Valid registered mobile number required.'; end if;
  select * into v_challenge from public.store_monthly_savings_challenge where id = 1;
  if not found then
    return jsonb_build_object('enabled', false, 'savings', 0, 'target', 0, 'progress_percent', 0, 'orders_count', 0);
  end if;

  with online_sales as (
    select o.id
      from public.store_orders o
     where o.payment_status = 'paid'
       and o.order_status <> 'cancelled'
       and regexp_replace(coalesce(o.customer_mobile, ''), '[^0-9]', '', 'g') = v_mobile
       and coalesce(o.paid_at, o.updated_at, o.created_at) >= v_start
       and coalesce(o.paid_at, o.updated_at, o.created_at) < v_end
  ),
  counter_sales as (
    select s.id
      from public.store_counter_sales s
     where s.payment_status = 'paid'
       and regexp_replace(coalesce(s.customer_mobile, ''), '[^0-9]', '', 'g') = v_mobile
       and coalesce(s.paid_at, s.created_at) >= v_start
       and coalesce(s.paid_at, s.created_at) < v_end
  ),
  savings as (
    select coalesce(sum(greatest(i.mrp_snapshot * i.quantity - i.line_total, 0)), 0) amount
      from public.store_order_items i join online_sales s on s.id = i.order_id
     where i.mrp_snapshot is not null
    union all
    select coalesce(sum(greatest(i.mrp_snapshot * i.quantity - i.line_total, 0)), 0)
      from public.store_counter_sale_items i join counter_sales s on s.id = i.sale_id
     where i.mrp_snapshot is not null
  )
  select coalesce(sum(amount), 0) into v_savings from savings;

  select
    (select count(*) from public.store_orders o
      where o.payment_status = 'paid' and o.order_status <> 'cancelled'
        and regexp_replace(coalesce(o.customer_mobile, ''), '[^0-9]', '', 'g') = v_mobile
        and coalesce(o.paid_at, o.updated_at, o.created_at) >= v_start
        and coalesce(o.paid_at, o.updated_at, o.created_at) < v_end)
    +
    (select count(*) from public.store_counter_sales s
      where s.payment_status = 'paid'
        and regexp_replace(coalesce(s.customer_mobile, ''), '[^0-9]', '', 'g') = v_mobile
        and coalesce(s.paid_at, s.created_at) >= v_start
        and coalesce(s.paid_at, s.created_at) < v_end)
  into v_orders;

  return jsonb_build_object(
    'enabled', v_challenge.enabled,
    'title', v_challenge.title,
    'description', v_challenge.description,
    'month_label', to_char(now() at time zone 'Asia/Kolkata', 'FMMonth YYYY'),
    'savings', round(v_savings, 2),
    'target', v_challenge.target_savings,
    'progress_percent', case when v_challenge.target_savings > 0 then least(100, round(v_savings / v_challenge.target_savings * 100, 1)) else 100 end,
    'orders_count', v_orders
  );
end;
$function$;
