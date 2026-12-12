
alter table public.store_orders
 add column if not exists delivery_otp text,
 add column if not exists customer_latitude double precision,
 add column if not exists customer_longitude double precision,
 add column if not exists accepted_at timestamptz,
 add column if not exists completed_at timestamptz;
create table if not exists public.store_delivery_tracking (
 order_id uuid primary key references public.store_orders(id) on delete cascade,
 latitude double precision not null, longitude double precision not null,
 updated_at timestamptz not null default now(), updated_by uuid references auth.users(id));
alter table public.store_delivery_tracking enable row level security;
create table if not exists public.store_order_status_history (
 id bigint generated always as identity primary key,
 order_id uuid not null references public.store_orders(id) on delete cascade,
 old_status text, new_status text not null, changed_by uuid,
 changed_at timestamptz not null default now(), note text);
alter table public.store_order_status_history enable row level security;

create or replace function public.track_store_order_status()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.order_status is distinct from old.order_status then
  if new.order_status='accepted' and old.order_status <> 'accepted' then
   new.accepted_at:=coalesce(new.accepted_at,now());
   if new.order_type='home_delivery' and new.delivery_otp is null then
    new.delivery_otp:=lpad((floor(random()*1000000))::bigint::text,6,'0');
   end if;
  end if;
  if new.order_status='completed' then new.completed_at:=coalesce(new.completed_at,now()); end if;
  insert into public.store_order_status_history(order_id,old_status,new_status,changed_by)
  values(new.id,old.order_status,new.order_status,auth.uid());
 end if;
 return new;
end $$;
drop trigger if exists trg_store_order_status_lifecycle on public.store_orders;
create trigger trg_store_order_status_lifecycle before update of order_status on public.store_orders
for each row execute function public.track_store_order_status();

create or replace function public.admin_update_delivery_location(p_order_id uuid,p_latitude double precision,p_longitude double precision)
returns jsonb language plpgsql security definer set search_path=''
as $$
begin
 if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required'; end if;
 if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then raise exception 'Invalid coordinates'; end if;
 if not exists(select 1 from public.store_orders o where o.id=p_order_id and o.order_status='out_for_delivery' and o.order_type='home_delivery') then raise exception 'Location sirf Out for Delivery home orders ke liye update ho sakti hai'; end if;
 insert into public.store_delivery_tracking(order_id,latitude,longitude,updated_at,updated_by)
 values(p_order_id,p_latitude,p_longitude,now(),auth.uid())
 on conflict(order_id) do update set latitude=excluded.latitude,longitude=excluded.longitude,updated_at=now(),updated_by=auth.uid();
 return jsonb_build_object('ok',true,'updated_at',now());
end $$;

create or replace function public.admin_verify_delivery_otp(p_order_id uuid,p_otp text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_order public.store_orders%rowtype;
begin
 if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required'; end if;
 select * into v_order from public.store_orders where id=p_order_id for update;
 if not found then raise exception 'Order nahi mila'; end if;
 if v_order.order_type<>'home_delivery' then raise exception 'Pickup order mein delivery OTP nahi hota'; end if;
 if v_order.order_status<>'out_for_delivery' then raise exception 'Order Out for Delivery status mein nahi hai'; end if;
 if v_order.delivery_otp is null or v_order.delivery_otp<>trim(coalesce(p_otp,'')) then raise exception 'OTP galat hai'; end if;
 update public.store_orders set order_status='completed' where id=p_order_id;
 delete from public.store_delivery_tracking where order_id=p_order_id;
 return jsonb_build_object('ok',true,'order_number',v_order.order_number,'completed',true);
end $$;

create or replace function public.admin_list_store_orders()
returns jsonb language plpgsql security definer set search_path=''
as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.store_admin_users a where a.user_id=auth.uid()) then raise exception 'Admin access required.'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',o.id,'order_number',o.order_number,'customer_name',o.customer_name,'customer_mobile',o.customer_mobile,
 'order_type',o.order_type,'delivery_address',o.delivery_address,'pickup_time',o.pickup_time,
 'payment_method',o.payment_method,'payment_status',o.payment_status,'order_status',o.order_status,
 'subtotal',o.subtotal,'delivery_charge',o.delivery_charge,'total',o.total,'customer_note',o.customer_note,
 'created_at',o.created_at,'delivery_otp',o.delivery_otp,'customer_latitude',o.customer_latitude,'customer_longitude',o.customer_longitude,
 'delivery_location',(select jsonb_build_object('latitude',t.latitude,'longitude',t.longitude,'updated_at',t.updated_at) from public.store_delivery_tracking t where t.order_id=o.id),
 'items',coalesce((select jsonb_agg(jsonb_build_object('product_name',i.product_name,'unit',i.unit,'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total) order by i.id) from public.store_order_items i where i.order_id=o.id),'[]'::jsonb)
 ) order by o.created_at desc),'[]'::jsonb) into result
 from (select * from public.store_orders order by created_at desc limit 100) o;
 return result;
end $$;

create or replace function public.get_customer_store_orders(p_mobile text)
returns jsonb language sql security definer set search_path=''
as $$
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',o.id,'order_number',o.order_number,'customer_name',o.customer_name,'order_type',o.order_type,
 'delivery_address',o.delivery_address,'pickup_time',o.pickup_time,'payment_method',o.payment_method,
 'payment_status',o.payment_status,'order_status',o.order_status,'subtotal',o.subtotal,
 'delivery_charge',o.delivery_charge,'total',o.total,'customer_note',o.customer_note,'created_at',o.created_at,
 'delivery_otp',o.delivery_otp,'customer_latitude',o.customer_latitude,'customer_longitude',o.customer_longitude,
 'delivery_location',(select jsonb_build_object('latitude',t.latitude,'longitude',t.longitude,'updated_at',t.updated_at) from public.store_delivery_tracking t where t.order_id=o.id),
 'items',coalesce((select jsonb_agg(jsonb_build_object('product_name',i.product_name,'unit',i.unit,'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total) order by i.id) from public.store_order_items i where i.order_id=o.id),'[]'::jsonb)
 ) order by o.created_at desc),'[]'::jsonb)
 from (select so.* from public.store_orders so
 where regexp_replace(coalesce(so.customer_mobile,''),'[^0-9]','','g')=regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g')
 and length(regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g')) between 10 and 15
 order by so.created_at desc limit 20) o;
$$;
grant usage on schema public to anon,authenticated;
grant execute on function public.get_customer_store_orders(text) to anon,authenticated;
grant execute on function public.admin_list_store_orders() to authenticated;
grant execute on function public.admin_update_delivery_location(uuid,double precision,double precision) to authenticated;
grant execute on function public.admin_verify_delivery_otp(uuid,text) to authenticated;
revoke all on public.store_delivery_tracking from anon,authenticated;
revoke all on public.store_order_status_history from anon,authenticated;
