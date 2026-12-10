
alter table public.store_counter_sales
  add column if not exists previous_balance numeric(12,2) not null default 0
  check (previous_balance >= 0);

comment on column public.store_counter_sales.previous_balance is
  'Customer amount outstanding before this counter bill; excluded from new-sales revenue.';

create or replace function public.create_counter_sale_with_balance(
  p_client_bill_id uuid,p_customer_name text,p_customer_mobile text,
  p_payment_method text,p_payment_status text,p_notes text,p_items jsonb,
  p_previous_balance numeric
)
returns jsonb language plpgsql set search_path to 'public'
as $function$
declare
  v_result jsonb; v_sale_id uuid; v_previous_balance numeric(12,2);
  v_subtotal numeric(12,2); v_total numeric(12,2); v_items jsonb:=p_items;
begin
  if p_previous_balance is null or p_previous_balance<0 then
    raise exception 'Pichla bakaya zero ya usse zyada hona chahiye';
  end if;
  if jsonb_typeof(v_items)<>'array' then raise exception 'Bill items invalid hain'; end if;
  if jsonb_array_length(v_items)=0 and p_previous_balance>0 then
    v_items:=jsonb_build_array(jsonb_build_object(
      'product_name','Previous balance collection','unit','adjustment',
      'quantity',1,'unit_price',0,'is_custom',true
    ));
  end if;
  v_result:=public.create_counter_sale_idempotent(
    p_client_bill_id,p_customer_name,p_customer_mobile,
    p_payment_method,p_payment_status,p_notes,v_items
  );
  v_sale_id:=(v_result->>'id')::uuid;
  if coalesce((v_result->>'already_synced')::boolean,false) then
    select s.previous_balance,s.subtotal,s.total into v_previous_balance,v_subtotal,v_total
      from public.store_counter_sales s where s.id=v_sale_id;
  else
    update public.store_counter_sales s
       set previous_balance=round(p_previous_balance,2),
           total=s.subtotal+round(p_previous_balance,2)
     where s.id=v_sale_id
     returning s.previous_balance,s.subtotal,s.total
      into v_previous_balance,v_subtotal,v_total;
  end if;
  return v_result||jsonb_build_object(
    'previous_balance',v_previous_balance,'subtotal',v_subtotal,'total',v_total
  );
end;
$function$;

create or replace function public.create_counter_sale_split_with_balance(
  p_client_bill_id uuid,p_customer_name text,p_customer_mobile text,p_notes text,
  p_items jsonb,p_payment_breakdown jsonb,p_previous_balance numeric
)
returns jsonb language plpgsql set search_path to 'public'
as $function$
declare
  v_result jsonb; v_sale_id uuid; v_total numeric(12,2); v_subtotal numeric(12,2);
  v_previous_balance numeric(12,2); v_paid numeric(12,2):=0; v_credit numeric(12,2):=0;
  v_upi numeric(12,2):=0; v_entry jsonb; v_method text; v_amount numeric(12,2);
  v_status text; v_items jsonb:=p_items;
begin
  if auth.uid() is null or not exists(
    select 1 from public.store_admin_users where user_id=auth.uid()
  ) then raise exception 'Admin access required'; end if;
  if p_previous_balance is null or p_previous_balance<0 then
    raise exception 'Pichla bakaya zero ya usse zyada hona chahiye';
  end if;
  if jsonb_typeof(p_payment_breakdown)<>'array'
     or jsonb_array_length(p_payment_breakdown)<2 then
    raise exception 'Split payment mein kam se kam do payment entries honi chahiye';
  end if;
  if jsonb_typeof(v_items)<>'array' then raise exception 'Bill items invalid hain'; end if;
  if jsonb_array_length(v_items)=0 and p_previous_balance>0 then
    v_items:=jsonb_build_array(jsonb_build_object(
      'product_name','Previous balance collection','unit','adjustment',
      'quantity',1,'unit_price',0,'is_custom',true
    ));
  end if;
  for v_entry in select value from jsonb_array_elements(p_payment_breakdown) loop
    v_method:=v_entry->>'method'; v_amount:=(v_entry->>'amount')::numeric;
    if v_method not in ('cash','upi','card','credit') or v_amount is null or v_amount<=0 then
      raise exception 'Split payment method ya amount invalid hai';
    end if;
    v_paid:=v_paid+v_amount;
    if v_method='credit' then v_credit:=v_credit+v_amount; end if;
    if v_method='upi' then v_upi:=v_upi+v_amount; end if;
  end loop;
  v_status:=case when v_credit>0 or v_upi>0 then 'pending' else 'paid' end;
  v_result:=public.create_counter_sale_idempotent(
    p_client_bill_id,p_customer_name,p_customer_mobile,'cash',v_status,p_notes,v_items
  );
  v_sale_id:=(v_result->>'id')::uuid;
  if coalesce((v_result->>'already_synced')::boolean,false) then
    select s.previous_balance,s.subtotal,s.total into v_previous_balance,v_subtotal,v_total
      from public.store_counter_sales s where s.id=v_sale_id;
  else
    v_previous_balance:=round(p_previous_balance,2);
    v_subtotal:=(v_result->>'subtotal')::numeric;
    v_total:=v_subtotal+v_previous_balance;
  end if;
  if abs(v_paid-v_total)>0.01 then
    raise exception 'Split payment total ₹% bill total ₹% ke barabar hona chahiye',v_paid,v_total;
  end if;
  if not coalesce((v_result->>'already_synced')::boolean,false) then
    update public.store_counter_sales set payment_method='split',payment_status=v_status,
      payment_breakdown=p_payment_breakdown,previous_balance=v_previous_balance,total=v_total
      where id=v_sale_id;
  end if;
  return v_result||jsonb_build_object(
    'payment_method','split',
    'payment_status',case when coalesce((v_result->>'already_synced')::boolean,false)
      then (select payment_status from public.store_counter_sales where id=v_sale_id) else v_status end,
    'payment_breakdown',case when coalesce((v_result->>'already_synced')::boolean,false)
      then (select payment_breakdown from public.store_counter_sales where id=v_sale_id) else p_payment_breakdown end,
    'previous_balance',v_previous_balance,'subtotal',v_subtotal,'total',v_total
  );
end;
$function$;

revoke all on function public.create_counter_sale_with_balance(uuid,text,text,text,text,text,jsonb,numeric) from public,anon;
grant execute on function public.create_counter_sale_with_balance(uuid,text,text,text,text,text,jsonb,numeric) to authenticated;
revoke all on function public.create_counter_sale_split_with_balance(uuid,text,text,text,jsonb,jsonb,numeric) from public,anon;
grant execute on function public.create_counter_sale_split_with_balance(uuid,text,text,text,jsonb,jsonb,numeric) to authenticated;

create or replace function public.admin_get_sales_report(
  p_from date default (current_date-29),p_to date default current_date
)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare result jsonb;
begin
  if auth.uid() is null or not exists(
    select 1 from public.store_admin_users a where a.user_id=auth.uid()
  ) then raise exception 'Admin access required.'; end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then
    raise exception 'Date range invalid. Maximum 367 days allowed.';
  end if;
  with online_sales as (
    select o.id,coalesce(o.paid_at,o.created_at) paid_at,o.subtotal,o.delivery_charge,o.total
      from public.store_orders o where o.payment_status='paid' and o.order_status<>'cancelled'
       and coalesce(o.paid_at,o.created_at)>=(p_from::timestamp at time zone 'Asia/Kolkata')
       and coalesce(o.paid_at,o.created_at)<((p_to+1)::timestamp at time zone 'Asia/Kolkata')
  ),
  counter_sales as (
    select s.id,coalesce(s.paid_at,s.created_at) paid_at,s.subtotal,
      0::numeric delivery_charge,s.subtotal total
      from public.store_counter_sales s where s.payment_status='paid'
       and coalesce(s.paid_at,s.created_at)>=(p_from::timestamp at time zone 'Asia/Kolkata')
       and coalesce(s.paid_at,s.created_at)<((p_to+1)::timestamp at time zone 'Asia/Kolkata')
  ),
  totals as (
    select (select count(*) from online_sales)+(select count(*) from counter_sales) order_count,
      coalesce((select sum(total) from online_sales),0)+coalesce((select sum(total) from counter_sales),0) revenue,
      coalesce((select sum(subtotal) from online_sales),0)+coalesce((select sum(subtotal) from counter_sales),0) subtotal,
      coalesce((select sum(delivery_charge) from online_sales),0) delivery_revenue
  ),
  item_rows as (
    select i.product_id,i.product_name,i.quantity,i.line_total,i.unit_cost
      from public.store_order_items i join online_sales s on s.id=i.order_id
    union all
    select i.product_id,i.product_name,i.quantity,i.line_total,i.unit_cost
      from public.store_counter_sale_items i join counter_sales s on s.id=i.sale_id
     where i.product_name<>'Previous balance collection'
  ),
  item_totals as (
    select coalesce(sum(line_total),0) item_revenue,
      coalesce(sum(unit_cost*quantity) filter(where unit_cost is not null),0) known_cost,
      count(*) filter(where unit_cost is null) missing_cost_lines from item_rows
  ),
  daily as (
    select d.dt::date report_date,coalesce(o.revenue,0)+coalesce(c.revenue,0) revenue,
      coalesce(o.orders,0)+coalesce(c.orders,0) orders
      from generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') d(dt)
      left join (select (paid_at at time zone 'Asia/Kolkata')::date report_date,sum(total) revenue,count(*) orders
        from online_sales group by 1) o on o.report_date=d.dt::date
      left join (select (paid_at at time zone 'Asia/Kolkata')::date report_date,sum(total) revenue,count(*) orders
        from counter_sales group by 1) c on c.report_date=d.dt::date
  ),
  top_products as (
    select product_name,sum(quantity) quantity,sum(line_total) revenue from item_rows
      group by product_name order by sum(line_total) desc limit 10
  )
  select jsonb_build_object('from',p_from,'to',p_to,'order_count',t.order_count,
    'revenue',t.revenue,'subtotal',t.subtotal,'delivery_revenue',t.delivery_revenue,
    'average_order',case when t.order_count>0 then round(t.revenue/t.order_count,2) else 0 end,
    'item_revenue',it.item_revenue,'known_cost',it.known_cost,
    'gross_profit_estimate',it.item_revenue-it.known_cost,'missing_cost_lines',it.missing_cost_lines,
    'daily',coalesce((select jsonb_agg(to_jsonb(d) order by d.report_date) from daily d),'[]'::jsonb),
    'top_products',coalesce((select jsonb_agg(to_jsonb(tp)) from top_products tp),'[]'::jsonb))
    into result from totals t cross join item_totals it;
  return result;
end;
$function$;
