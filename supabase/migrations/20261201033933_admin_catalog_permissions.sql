grant insert, update, delete on public.store_categories, public.store_products, public.store_banners, public.store_offers to authenticated;
 grant insert, update, delete on public.store_product_pricing, public.store_product_price_options to authenticated;

 create policy "Admins can view all categories" on public.store_categories for select to authenticated
 using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can view all products" on public.store_products for select to authenticated
 using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can view all banners" on public.store_banners for select to authenticated
 using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can view all offers" on public.store_offers for select to authenticated
 using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can view all pricing" on public.store_product_pricing for select to authenticated
 using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
 create policy "Admins can view all price options" on public.store_product_price_options for select to authenticated
 using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
