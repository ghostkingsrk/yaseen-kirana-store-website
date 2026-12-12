create table if not exists public.store_restock_alerts (
 id uuid primary key default gen_random_uuid(),
 product_id uuid not null references public.store_products(id) on delete cascade,
 customer_mobile text not null,
 status text not null default 'pending' check(status in ('pending','sent','cancelled')),
 created_at timestamptz not null default now(),
 sent_at timestamptz,
 unique(product_id,customer_mobile)
);
alter table public.store_restock_alerts enable row level security;
drop policy if exists "Admins can manage restock alerts" on public.store_restock_alerts;
create policy "Admins can manage restock alerts" on public.store_restock_alerts for all to authenticated using(exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid()))) with check(exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
create or replace function public.subscribe_store_restock_alert(p_product_id uuid,p_mobile text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_product public.store_products%rowtype; v_mobile text;
begin
 v_mobile:=regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g');
 if length(v_mobile) not between 10 and 15 then raise exception 'Valid mobile number dalein'; end if;
 select * into v_product from public.store_products where id=p_product_id and is_available=true;
 if not found then raise exception 'Product abhi available nahi hai'; end if;
 if coalesce(v_product.stock_qty,0)>0 then return jsonb_build_object('ok',true,'already_available',true); end if;
 insert into public.store_restock_alerts(product_id,customer_mobile,status)
 values(p_product_id,v_mobile,'pending')
 on conflict(product_id,customer_mobile) do update set status='pending',created_at=now(),sent_at=null;
 return jsonb_build_object('ok',true,'subscribed',true);
end $$;
revoke all on function public.subscribe_store_restock_alert(uuid,text) from public;
grant execute on function public.subscribe_store_restock_alert(uuid,text) to anon,authenticated;
