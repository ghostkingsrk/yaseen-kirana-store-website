
create table if not exists public.store_notifications (
 id uuid primary key default gen_random_uuid(),
 audience_role text not null check (audience_role in ('customer','admin')),
 customer_mobile text,
 admin_user_id uuid,
 order_id uuid references public.store_orders(id) on delete set null,
 title text not null,
 body text not null,
 target_url text not null default '/',
 is_read boolean not null default false,
 created_at timestamptz not null default now(),
 constraint store_notifications_recipient_check check (
  (audience_role='customer' and customer_mobile is not null and admin_user_id is null)
  or (audience_role='admin' and admin_user_id is not null and customer_mobile is null)
 )
);
create index if not exists store_notifications_customer_idx on public.store_notifications(customer_mobile,created_at desc) where audience_role='customer';
create index if not exists store_notifications_admin_idx on public.store_notifications(admin_user_id,created_at desc) where audience_role='admin';
alter table public.store_notifications enable row level security;
revoke all on public.store_notifications from anon, authenticated;
grant all on public.store_notifications to service_role;

create table if not exists public.store_order_bill_audit (
 id uuid primary key default gen_random_uuid(),
 order_id uuid not null references public.store_orders(id) on delete cascade,
 admin_user_id uuid not null,
 reason text,
 old_items jsonb not null,
 new_items jsonb not null,
 old_subtotal numeric not null,
 new_subtotal numeric not null,
 old_total numeric not null,
 new_total numeric not null,
 created_at timestamptz not null default now()
);
alter table public.store_order_bill_audit enable row level security;
revoke all on public.store_order_bill_audit from anon, authenticated;
grant all on public.store_order_bill_audit to service_role;

create or replace function public.admin_edit_store_order_bill(p_order_id uuid,p_items jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=public
as $$
declare
 v_uid uuid := auth.uid();
 v_order public.store_orders%rowtype;
 v_old_items jsonb;
 v_new_items jsonb;
 v_subtotal numeric(12,2);
 v_old_subtotal numeric(12,2);
 v_old_total numeric(12,2);
 v_total numeric(12,2);
begin
 if v_uid is null or not public.is_store_admin() then raise exception 'Admin access required'; end if;
 if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items)=0 then raise exception 'Bill must contain at least one item'; end if;
 select * into v_order from public.store_orders where id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 if v_order.order_status in ('completed','cancelled') then raise exception 'Completed/cancelled bill cannot be edited'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'product_name',product_name,'unit',unit,'quantity',quantity,'unit_price',unit_price,'line_total',line_total) order by id),'[]'::jsonb)
 into v_old_items from public.store_order_items where order_id=p_order_id;
 v_old_subtotal := v_order.subtotal; v_old_total := v_order.total;
 if exists (
  select 1 from jsonb_array_elements(p_items) x
  where coalesce(x->>'product_name','')='' or coalesce(x->>'unit','')=''
   or coalesce((x->>'quantity')::numeric,0)<=0
   or coalesce((x->>'unit_price')::numeric,-1)<0
 ) then raise exception 'Invalid bill item'; end if;
 delete from public.store_order_items where order_id=p_order_id;
 insert into public.store_order_items(order_id,product_id,product_name,unit,quantity,unit_price,line_total)
 select p_order_id,nullif(x->>'product_id','')::uuid,x->>'product_name',x->>'unit',
  (x->>'quantity')::numeric,(x->>'unit_price')::numeric,
  round((x->>'quantity')::numeric*(x->>'unit_price')::numeric,2)
 from jsonb_array_elements(p_items) x;
 select coalesce(sum(line_total),0)::numeric(12,2) into v_subtotal from public.store_order_items where order_id=p_order_id;
 v_total := v_subtotal + v_order.delivery_charge;
 update public.store_orders set subtotal=v_subtotal,total=v_total,updated_at=now() where id=p_order_id;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'product_id',product_id,'product_name',product_name,'unit',unit,'quantity',quantity,'unit_price',unit_price,'line_total',line_total) order by id),'[]'::jsonb)
 into v_new_items from public.store_order_items where order_id=p_order_id;
 insert into public.store_order_bill_audit(order_id,admin_user_id,reason,old_items,new_items,old_subtotal,new_subtotal,old_total,new_total)
 values(p_order_id,v_uid,nullif(trim(coalesce(p_reason,'')),''),v_old_items,v_new_items,v_old_subtotal,v_subtotal,v_old_total,v_total);
 return jsonb_build_object('ok',true,'subtotal',v_subtotal,'delivery_charge',v_order.delivery_charge,'total',v_total,'items',v_new_items);
end $$;
revoke all on function public.admin_edit_store_order_bill(uuid,jsonb,text) from public,anon;
grant execute on function public.admin_edit_store_order_bill(uuid,jsonb,text) to authenticated;

create or replace function public.create_store_order_notifications()
returns trigger language plpgsql security definer set search_path=public
as $$
declare
 a record;
 v_title text;
 v_body text;
 v_changed boolean := false;
begin
 if TG_OP='INSERT' then
  for a in select user_id from public.store_admin_users loop
   insert into public.store_notifications(audience_role,admin_user_id,order_id,title,body,target_url)
   values('admin',a.user_id,new.id,'New order #'||new.order_number,'New order from '||new.customer_name||' · ₹'||new.total,'/admin/?order='||new.id);
  end loop;
  insert into public.store_notifications(audience_role,customer_mobile,order_id,title,body,target_url)
  values('customer',regexp_replace(new.customer_mobile,'\D','','g'),new.id,'Order received','Aapka order #'||new.order_number||' store ko mil gaya hai.','/?open=my-orders');
  return new;
 end if;
 if new.order_status is distinct from old.order_status then
  v_changed := true;
  v_title := case new.order_status when 'accepted' then 'Order accepted' when 'processing' then 'Order is being prepared' when 'out_for_delivery' then 'Order out for delivery' when 'completed' then 'Order completed' when 'cancelled' then 'Order cancelled' else 'Order updated' end;
  v_body := 'Aapka order #'||new.order_number||' ka status: '||replace(new.order_status,'_',' ')||'.';
 elsif new.payment_status is distinct from old.payment_status then
  v_changed := true; v_title := 'Payment updated';
  v_body := 'Order #'||new.order_number||' payment: '||new.payment_status||'.';
 end if;
 if v_changed then
  insert into public.store_notifications(audience_role,customer_mobile,order_id,title,body,target_url)
  values('customer',regexp_replace(new.customer_mobile,'\D','','g'),new.id,v_title,v_body,'/?open=my-orders');
  for a in select user_id from public.store_admin_users loop
   insert into public.store_notifications(audience_role,admin_user_id,order_id,title,body,target_url)
   values('admin',a.user_id,new.id,v_title,'Order #'||new.order_number||' · '||v_body,'/admin/?order='||new.id);
  end loop;
 end if;
 return new;
end $$;
drop trigger if exists trg_store_order_notifications on public.store_orders;
create trigger trg_store_order_notifications after insert or update of order_status,payment_status on public.store_orders
for each row execute function public.create_store_order_notifications();
