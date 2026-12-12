create table if not exists public.store_group_buy_campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  product_id uuid not null references public.store_products(id),
  group_price numeric(12,2) not null check (group_price > 0),
  minimum_quantity integer not null check (minimum_quantity > 0),
  target_quantity integer not null check (target_quantity >= minimum_quantity),
  expires_at timestamptz not null,
  status text not null default 'open' check (status in ('open','target_reached','ready','completed','expired','cancelled')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create index if not exists store_group_buy_campaign_status_idx on public.store_group_buy_campaigns(status, expires_at);

create table if not exists public.store_group_buy_memberships (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.store_group_buy_campaigns(id) on delete cascade,
  customer_mobile text not null,
  quantity integer not null check (quantity > 0 and quantity <= 1000),
  status text not null default 'joined' check (status in ('joined','purchased','cancelled')),
  order_id uuid references public.store_orders(id),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, customer_mobile)
);
create index if not exists store_group_buy_membership_campaign_idx on public.store_group_buy_memberships(campaign_id, status);

alter table public.store_group_buy_campaigns enable row level security;
alter table public.store_group_buy_memberships enable row level security;
drop policy if exists "Admins manage group buy campaigns" on public.store_group_buy_campaigns;
create policy "Admins manage group buy campaigns" on public.store_group_buy_campaigns
for all to authenticated
using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
drop policy if exists "Admins manage group buy memberships" on public.store_group_buy_memberships;
create policy "Admins manage group buy memberships" on public.store_group_buy_memberships
for all to authenticated
using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

create or replace function public.list_active_store_group_buy_campaigns(p_mobile text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_mobile text := regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g');
begin
  update public.store_group_buy_campaigns set status='expired',updated_at=now()
   where status='open' and expires_at<=now();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',c.id,'title',c.title,'description',c.description,'product_id',c.product_id,
      'product_name',coalesce(p.name_hi,p.name_en),'product_image',p.image_url,'unit',p.unit,
      'regular_price',p.price,'group_price',c.group_price,'minimum_quantity',c.minimum_quantity,
      'target_quantity',c.target_quantity,'joined_quantity',totals.joined_quantity,
      'expires_at',c.expires_at,'status',c.status,'member_quantity',m.quantity,
      'membership_status',m.status,'can_claim',(c.status='ready' and m.status='joined' and m.order_id is null)
    ) order by case c.status when 'ready' then 1 when 'target_reached' then 2 else 3 end,c.expires_at)
    from public.store_group_buy_campaigns c
    join public.store_products p on p.id=c.product_id
    left join lateral (
      select coalesce(sum(mm.quantity),0)::integer joined_quantity
      from public.store_group_buy_memberships mm
      where mm.campaign_id=c.id and mm.status in ('joined','purchased')
    ) totals on true
    left join public.store_group_buy_memberships m
      on m.campaign_id=c.id and m.customer_mobile=v_mobile
    where c.status in ('open','target_reached','ready') and p.is_available=true
  ),'[]'::jsonb);
end;
$function$;
revoke all on function public.list_active_store_group_buy_campaigns(text) from public;
grant execute on function public.list_active_store_group_buy_campaigns(text) to anon,authenticated;

create or replace function public.join_store_group_buy(p_campaign_id uuid,p_mobile text,p_quantity integer)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_mobile text := regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g');
  v_campaign public.store_group_buy_campaigns%rowtype;
  v_existing public.store_group_buy_memberships%rowtype;
  v_total integer;
begin
  if length(v_mobile) not between 10 and 15 then raise exception 'Group buying join karne ke liye valid mobile number dalein.'; end if;
  if p_quantity is null or p_quantity<1 or p_quantity>1000 then raise exception 'Quantity 1 se 1000 ke beech honi chahiye.'; end if;
  select * into v_campaign from public.store_group_buy_campaigns where id=p_campaign_id for update;
  if not found then raise exception 'Group buying campaign nahi mila.'; end if;
  if v_campaign.status<>'open' or v_campaign.expires_at<=now() then raise exception 'Is group ka joining time khatam ho gaya hai ya target complete ho chuka hai.'; end if;
  select * into v_existing from public.store_group_buy_memberships where campaign_id=p_campaign_id and customer_mobile=v_mobile for update;
  if found and (v_existing.status<>'joined' or v_existing.order_id is not null) then raise exception 'Aapka group order already purchase ho chuka hai.'; end if;
  select coalesce(sum(quantity),0)::integer into v_total from public.store_group_buy_memberships
   where campaign_id=p_campaign_id and status in ('joined','purchased') and customer_mobile<>v_mobile;
  v_total:=v_total+p_quantity;
  insert into public.store_group_buy_memberships(campaign_id,customer_mobile,quantity,status,updated_at)
  values(p_campaign_id,v_mobile,p_quantity,'joined',now())
  on conflict(campaign_id,customer_mobile) do update set quantity=excluded.quantity,status='joined',updated_at=now();
  if v_total>=v_campaign.minimum_quantity then
    update public.store_group_buy_campaigns set status='target_reached',updated_at=now() where id=p_campaign_id and status='open';
  end if;
  return jsonb_build_object('success',true,'joined_quantity',v_total,'minimum_quantity',v_campaign.minimum_quantity,'target_quantity',v_campaign.target_quantity,
    'status',case when v_total>=v_campaign.minimum_quantity then 'target_reached' else 'open' end);
end;
$function$;
revoke all on function public.join_store_group_buy(uuid,text,integer) from public;
grant execute on function public.join_store_group_buy(uuid,text,integer) to anon,authenticated;

create or replace function public.place_store_group_buy_order(
  p_group_buy_campaign_id uuid,p_customer_name text,p_customer_mobile text,p_order_type text,
  p_delivery_address text,p_pickup_time text,p_payment_method text,p_customer_note text,p_items jsonb,
  p_customer_latitude double precision default null,p_customer_longitude double precision default null,
  p_packing_preference jsonb default '{}'::jsonb,p_delivery_slot_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_campaign public.store_group_buy_campaigns%rowtype;
  v_member public.store_group_buy_memberships%rowtype;
  v_product public.store_products%rowtype;
  v_item jsonb;
  v_item_count integer;
  v_quantity numeric(12,3);
  v_result jsonb;
  v_order_id uuid;
  v_subtotal numeric(12,2);
  v_delivery numeric(12,2):=0;
  v_settings public.store_delivery_settings%rowtype;
begin
  select * into v_campaign from public.store_group_buy_campaigns where id=p_group_buy_campaign_id for update;
  if not found or v_campaign.status<>'ready' then raise exception 'Group buying target abhi Admin ne purchase ke liye open nahi kiya hai.'; end if;
  select * into v_member from public.store_group_buy_memberships
   where campaign_id=p_group_buy_campaign_id and customer_mobile=regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g') for update;
  if not found or v_member.status<>'joined' or v_member.order_id is not null then
    raise exception 'Is mobile number par active group membership nahi mili ya purchase already ho chuka hai.';
  end if;
  select * into v_product from public.store_products where id=v_campaign.product_id and is_available=true;
  if not found then raise exception 'Group product ab available nahi hai.'; end if;
  if v_campaign.group_price>=v_product.price then raise exception 'Group price ab regular price se kam nahi hai. Admin se campaign update karwayein.'; end if;
  select count(*) into v_item_count from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) x
   where (x->>'product_id')::uuid=v_campaign.product_id;
  if v_item_count<>1 then raise exception 'Cart mein group product sirf ek baar hona chahiye.'; end if;
  select value into v_item from jsonb_array_elements(p_items)
   where (value->>'product_id')::uuid=v_campaign.product_id limit 1;
  if nullif(v_item->>'option_id','') is not null or nullif(v_item->>'custom_weight_grams','') is not null then
    raise exception 'Group buy sirf product ke standard unit par available hai.';
  end if;
  v_quantity:=(v_item->>'quantity')::numeric;
  if v_quantity is null or v_quantity<>v_member.quantity then
    raise exception 'Group buy quantity aapki joined quantity (%) ke barabar honi chahiye.',v_member.quantity;
  end if;

  v_result:=public.place_store_order_with_delivery_slot(
    p_customer_name,p_customer_mobile,p_order_type,p_delivery_address,p_pickup_time,p_payment_method,
    p_customer_note,p_items,p_customer_latitude,p_customer_longitude,p_packing_preference,p_delivery_slot_id
  );
  v_order_id:=(v_result->>'order_id')::uuid;
  update public.store_order_items set unit_price=v_campaign.group_price,line_total=round(quantity*v_campaign.group_price,2)
   where order_id=v_order_id and product_id=v_campaign.product_id;
  select coalesce(sum(line_total),0) into v_subtotal from public.store_order_items where order_id=v_order_id;
  if p_order_type='home_delivery' then
    select * into v_settings from public.store_delivery_settings where id=1;
    if v_settings.minimum_order_amount is not null and v_subtotal<v_settings.minimum_order_amount then
      raise exception 'Group price ke baad minimum home delivery order ₹% hona chahiye. Pickup choose karein ya cart mein aur items add karein.',v_settings.minimum_order_amount;
    end if;
    if v_settings.free_delivery_minimum is null or v_subtotal<v_settings.free_delivery_minimum then
      v_delivery:=coalesce(v_settings.delivery_charge,0);
    end if;
  end if;
  update public.store_orders set subtotal=v_subtotal,delivery_charge=v_delivery,total=v_subtotal+v_delivery where id=v_order_id;
  update public.store_group_buy_memberships set status='purchased',order_id=v_order_id,updated_at=now() where id=v_member.id;
  if not exists(select 1 from public.store_group_buy_memberships where campaign_id=p_group_buy_campaign_id and status='joined') then
    update public.store_group_buy_campaigns set status='completed',updated_at=now() where id=p_group_buy_campaign_id and status='ready';
  end if;
  return v_result||jsonb_build_object('group_buy_campaign_id',p_group_buy_campaign_id,'group_buy_price',v_campaign.group_price,
    'subtotal',v_subtotal,'delivery_charge',v_delivery,'total',v_subtotal+v_delivery);
end;
$function$;
revoke all on function public.place_store_group_buy_order(uuid,text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb,uuid) from public;
grant execute on function public.place_store_group_buy_order(uuid,text,text,text,text,text,text,text,jsonb,double precision,double precision,jsonb,uuid) to anon,authenticated;
