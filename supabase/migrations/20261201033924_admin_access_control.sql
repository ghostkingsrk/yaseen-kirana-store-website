create table if not exists public.store_admin_users (
   user_id uuid primary key references auth.users(id) on delete cascade,
   created_at timestamptz not null default now()
 );
 alter table public.store_admin_users enable row level security;
 revoke all on public.store_admin_users from anon, authenticated;
 grant select on public.store_admin_users to authenticated;
 create policy "Admins can read their own admin record"
   on public.store_admin_users for select to authenticated
   using ((select auth.uid()) = user_id);

 create policy "Admins can insert categories"
   on public.store_categories for insert to authenticated
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can update categories"
   on public.store_categories for update to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can delete categories"
   on public.store_categories for delete to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

 create policy "Admins can insert products"
   on public.store_products for insert to authenticated
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can update products"
   on public.store_products for update to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can delete products"
   on public.store_products for delete to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

 create policy "Admins can insert banners"
   on public.store_banners for insert to authenticated
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can update banners"
   on public.store_banners for update to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can delete banners"
   on public.store_banners for delete to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

 create policy "Admins can insert offers"
   on public.store_offers for insert to authenticated
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can update offers"
   on public.store_offers for update to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can delete offers"
   on public.store_offers for delete to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

 create policy "Admins manage product pricing"
   on public.store_product_pricing for all to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins manage product price options"
   on public.store_product_price_options for all to authenticated
   using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
   with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
