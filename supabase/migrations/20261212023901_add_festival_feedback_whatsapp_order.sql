-- Add customer feedback, admin-managed festival campaigns and WhatsApp order source.
-- WhatsApp conversion uses the existing atomic order/pricing/stock validation flow.
alter table public.store_orders
  add column if not exists order_source text not null default 'website';
alter table public.store_orders
  add constraint store_orders_order_source_check
  check (order_source in ('website','whatsapp','admin'));

create table if not exists public.store_customer_feedback (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  customer_mobile text,
  feedback_type text not null check (feedback_type in ('service','delivery','product','suggestion','other')),
  rating smallint not null check (rating between 1 and 5),
  message text not null,
  order_id uuid references public.store_orders(id) on delete set null,
  status text not null default 'new' check (status in ('new','reviewed','resolved')),
  admin_reply text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint store_customer_feedback_name_check check (char_length(btrim(customer_name)) between 2 and 80),
  constraint store_customer_feedback_message_check check (char_length(btrim(message)) between 3 and 1000),
  constraint store_customer_feedback_reply_check check (admin_reply is null or char_length(admin_reply) <= 1000)
);
create index if not exists store_customer_feedback_created_idx on public.store_customer_feedback(created_at desc);
create index if not exists store_customer_feedback_status_idx on public.store_customer_feedback(status,created_at desc);
alter table public.store_customer_feedback enable row level security;
revoke all on public.store_customer_feedback from anon, authenticated;
grant select, update on public.store_customer_feedback to authenticated;
create policy "Admins read customer feedback" on public.store_customer_feedback
  for select to authenticated
  using (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
create policy "Admins update customer feedback" on public.store_customer_feedback
  for update to authenticated
  using (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())))
  with check (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));

create or replace function public.submit_store_customer_feedback(
  p_customer_name text,p_customer_mobile text,p_feedback_type text,
  p_rating integer,p_message text,p_order_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_mobile text := nullif(regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g'),'');
  v_id uuid;
begin
  if char_length(btrim(coalesce(p_customer_name,''))) not between 2 and 80 then raise exception 'Apna naam 2 se 80 characters mein likhein.'; end if;
  if v_mobile is not null and char_length(v_mobile) not between 10 and 15 then raise exception 'Mobile number 10 se 15 digits ka hona chahiye.'; end if;
  if p_feedback_type not in ('service','delivery','product','suggestion','other') then raise exception 'Feedback type valid nahi hai.'; end if;
  if p_rating not between 1 and 5 then raise exception 'Rating 1 se 5 ke beech honi chahiye.'; end if;
  if char_length(btrim(coalesce(p_message,''))) not between 3 and 1000 then raise exception 'Feedback 3 se 1000 characters ka hona chahiye.'; end if;
  if p_order_id is not null and (v_mobile is null or not exists (
    select 1 from public.store_orders o where o.id=p_order_id
      and regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=v_mobile
  )) then raise exception 'Order ID aur registered mobile match nahi hua.'; end if;
  insert into public.store_customer_feedback(customer_name,customer_mobile,feedback_type,rating,message,order_id)
  values(btrim(p_customer_name),v_mobile,p_feedback_type,p_rating,btrim(p_message),p_order_id)
  returning id into v_id;
  return jsonb_build_object('ok',true,'feedback_id',v_id,'status','new');
end;
$function$;
revoke all on function public.submit_store_customer_feedback(text,text,text,integer,text,uuid) from public;
grant execute on function public.submit_store_customer_feedback(text,text,text,integer,text,uuid) to anon, authenticated;

create table if not exists public.store_festival_campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null, subtitle text, image_url text,
  start_date date not null, end_date date not null,
  is_active boolean not null default true, sort_order integer not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint store_festival_campaigns_title_check check (char_length(btrim(title)) between 3 and 100),
  constraint store_festival_campaigns_dates_check check (end_date >= start_date),
  constraint store_festival_campaigns_subtitle_check check (subtitle is null or char_length(subtitle) <= 240)
);
create index if not exists store_festival_campaigns_active_dates_idx on public.store_festival_campaigns(is_active,start_date,end_date,sort_order);
create table if not exists public.store_festival_campaign_products (
  campaign_id uuid not null references public.store_festival_campaigns(id) on delete cascade,
  product_id uuid not null references public.store_products(id) on delete cascade,
  sort_order integer not null default 0, created_at timestamptz not null default now(),
  primary key(campaign_id,product_id)
);
alter table public.store_festival_campaigns enable row level security;
alter table public.store_festival_campaign_products enable row level security;
grant select on public.store_festival_campaigns, public.store_festival_campaign_products to anon, authenticated;
grant insert, update, delete on public.store_festival_campaigns, public.store_festival_campaign_products to authenticated;
create policy "Public can view active festival campaigns" on public.store_festival_campaigns
  for select to anon, authenticated using (is_active and current_date between start_date and end_date);
create policy "Admins manage festival campaigns" on public.store_festival_campaigns
  for all to authenticated
  using (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())))
  with check (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
create policy "Public can view active festival products" on public.store_festival_campaign_products
  for select to anon, authenticated
  using (exists(select 1 from public.store_festival_campaigns c where c.id=campaign_id and c.is_active and current_date between c.start_date and c.end_date));
create policy "Admins manage festival products" on public.store_festival_campaign_products
  for all to authenticated
  using (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())))
  with check (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));

create or replace function public.admin_create_whatsapp_order(
  p_customer_name text,p_customer_mobile text,p_order_type text,
  p_delivery_address text,p_pickup_time text,p_payment_method text,
  p_customer_note text,p_items jsonb,p_packing_preference jsonb default '{}'::jsonb,
  p_delivery_slot_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_result jsonb; v_order_id uuid;
begin
  if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then
    raise exception 'Admin access required.';
  end if;
  v_result := public.place_store_order_with_delivery_slot(
    p_customer_name,p_customer_mobile,p_order_type,p_delivery_address,p_pickup_time,
    p_payment_method,p_customer_note,p_items,null,null,p_packing_preference,p_delivery_slot_id
  );
  v_order_id := (v_result->>'order_id')::uuid;
  update public.store_orders set order_source='whatsapp' where id=v_order_id;
  return v_result || jsonb_build_object('order_source','whatsapp');
end;
$function$;
revoke all on function public.admin_create_whatsapp_order(text,text,text,text,text,text,text,jsonb,jsonb,uuid) from public;
grant execute on function public.admin_create_whatsapp_order(text,text,text,text,text,text,text,jsonb,jsonb,uuid) to authenticated;
