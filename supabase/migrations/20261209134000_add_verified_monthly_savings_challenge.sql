alter table public.store_order_items
  add column if not exists mrp_snapshot numeric(12,2);
alter table public.store_counter_sale_items
  add column if not exists mrp_snapshot numeric(12,2);

create or replace function public.snapshot_store_item_mrp()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_mrp numeric(12,2);
  v_product_unit text;
begin
  new.mrp_snapshot := null;
  if new.product_id is null then return new; end if;
  select p.mrp, p.unit into v_mrp, v_product_unit
    from public.store_products p where p.id = new.product_id;
  if v_mrp is not null
     and v_mrp > 0
     and lower(trim(coalesce(new.unit, ''))) = lower(trim(coalesce(v_product_unit, '')))
     and v_mrp > coalesce(new.unit_price, 0) then
    new.mrp_snapshot := v_mrp;
  end if;
  return new;
end;
$function$;

drop trigger if exists store_order_item_mrp_snapshot on public.store_order_items;
create trigger store_order_item_mrp_snapshot
before insert or update of product_id, unit, unit_price, quantity, line_total
on public.store_order_items
for each row execute function public.snapshot_store_item_mrp();

drop trigger if exists store_counter_item_mrp_snapshot on public.store_counter_sale_items;
create trigger store_counter_item_mrp_snapshot
before insert or update of product_id, unit, unit_price, quantity, line_total
on public.store_counter_sale_items
for each row execute function public.snapshot_store_item_mrp();

create table if not exists public.store_monthly_savings_challenge (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  title text not null default 'Monthly Savings Challenge',
  description text not null default 'Apni asli shopping savings track karein.',
  target_savings numeric(12,2) not null default 200 check (target_savings >= 0 and target_savings <= 1000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into public.store_monthly_savings_challenge(id, enabled, title, description, target_savings)
values (1, false, 'Monthly Savings Challenge', 'Apni asli shopping savings track karein.', 200)
on conflict (id) do nothing;
alter table public.store_monthly_savings_challenge enable row level security;
drop policy if exists "Admins manage monthly savings challenge" on public.store_monthly_savings_challenge;
create policy "Admins manage monthly savings challenge" on public.store_monthly_savings_challenge
for all to authenticated
using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

create or replace function public.get_customer_monthly_savings(p_mobile text)
returns jsonb language plpgsql security definer set search_path = ''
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
  if not found then return jsonb_build_object('enabled', false, 'savings', 0, 'target', 0, 'progress_percent', 0, 'orders_count', 0); end if;
  with online_sales as (
    select o.id from public.store_orders o
    where o.payment_status = 'paid' and o.order_status <> 'cancelled'
      and regexp_replace(coalesce(o.customer_mobile, ''), '[^0-9]', '', 'g') = v_mobile
      and coalesce(o.paid_at, o.updated_at, o.created_at) >= v_start
      and coalesce(o.paid_at, o.updated_at, o.created_at) < v_end
  ),
  counter_sales as (
    select s.id from public.store_counter_sales s
    where s.payment_status = 'paid'
      and regexp_replace(coalesce(s.customer_mobile, ''), '[^0-9]', '', 'g') = v_mobile
      and coalesce(s.paid_at, s.created_at) >= v_start
      and coalesce(s.paid_at, s.created_at) < v_end
  ),
  savings as (
    select coalesce(sum(greatest(i.mrp_snapshot * i.quantity - i.line_total, 0)), 0) amount
      from public.store_order_items i join online_sales s on s.id = i.order_id where i.mrp_snapshot is not null
    union all
    select coalesce(sum(greatest(i.mrp_snapshot * i.quantity - i.line_total, 0)), 0)
      from public.store_counter_sale_items i join counter_sales s on s.id = i.sale_id where i.mrp_snapshot is not null
  )
  select coalesce(sum(amount), 0) into v_savings from savings;
  select
    (select count(*) from public.store_orders o where o.payment_status='paid' and o.order_status<>'cancelled'
      and regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=v_mobile
      and coalesce(o.paid_at,o.updated_at,o.created_at)>=v_start and coalesce(o.paid_at,o.updated_at,o.created_at)<v_end)
    +
    (select count(*) from public.store_counter_sales s where s.payment_status='paid'
      and regexp_replace(coalesce(s.customer_mobile,''),'[^0-9]','','g')=v_mobile
      and coalesce(s.paid_at,s.created_at)>=v_start and coalesce(s.paid_at,s.created_at)<v_end)
  into v_orders;
  return jsonb_build_object(
    'enabled',v_challenge.enabled,'title',v_challenge.title,'description',v_challenge.description,
    'month_label',to_char(now() at time zone 'Asia/Kolkata','FMMonth YYYY'),
    'savings',round(v_savings,2),'target',v_challenge.target_savings,
    'progress_percent',case when v_challenge.target_savings>0 then least(100,round(v_savings/v_challenge.target_savings*100,1)) else 100 end,
    'orders_count',v_orders
  );
end;
$function$;
revoke all on function public.get_customer_monthly_savings(text) from public;
grant execute on function public.get_customer_monthly_savings(text) to anon, authenticated;
