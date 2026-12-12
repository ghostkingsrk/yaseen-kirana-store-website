create table if not exists public.store_product_reviews (
 id uuid primary key default gen_random_uuid(),
 product_id uuid not null references public.store_products(id) on delete cascade,
 order_id uuid not null references public.store_orders(id) on delete cascade,
 customer_mobile text not null,
 customer_name text not null,
 rating integer not null check (rating between 1 and 5),
 review_text text not null check (char_length(review_text) between 3 and 1000),
 status text not null default 'pending' check (status in ('pending','approved','rejected')),
 created_at timestamptz not null default now(),
 unique(order_id,product_id)
);
alter table public.store_product_reviews enable row level security;
drop policy if exists "Public can read approved product reviews" on public.store_product_reviews;
create policy "Public can read approved product reviews" on public.store_product_reviews for select to anon,authenticated using (status='approved');
drop policy if exists "Admins can manage product reviews" on public.store_product_reviews;
create policy "Admins can manage product reviews" on public.store_product_reviews for all to authenticated using (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid()))) with check (exists(select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
create or replace function public.submit_store_product_review(p_order_id uuid,p_product_id uuid,p_mobile text,p_rating integer,p_review text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_order public.store_orders%rowtype;
begin
 if p_rating not between 1 and 5 then raise exception 'Rating 1 se 5 ke beech hona chahiye'; end if;
 if char_length(trim(coalesce(p_review,''))) not between 3 and 1000 then raise exception 'Review 3 se 1000 characters ka hona chahiye'; end if;
 select * into v_order from public.store_orders o where o.id=p_order_id and regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g') and o.order_status='completed';
 if not found then raise exception 'Completed order aur registered mobile match nahi hua'; end if;
 if not exists(select 1 from public.store_order_items i where i.order_id=p_order_id and i.product_id=p_product_id) then raise exception 'Ye product is order mein nahi tha'; end if;
 insert into public.store_product_reviews(product_id,order_id,customer_mobile,customer_name,rating,review_text)
 values(p_product_id,p_order_id,regexp_replace(p_mobile,'[^0-9]','','g'),v_order.customer_name,p_rating,trim(p_review))
 on conflict(order_id,product_id) do update set rating=excluded.rating,review_text=excluded.review_text,status='pending',created_at=now();
 return jsonb_build_object('ok',true,'status','pending');
end $$;
revoke all on function public.submit_store_product_review(uuid,uuid,text,integer,text) from public;
grant execute on function public.submit_store_product_review(uuid,uuid,text,integer,text) to anon,authenticated;
