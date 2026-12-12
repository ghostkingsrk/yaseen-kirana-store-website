alter table public.store_products add column if not exists expires_on date;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images','product-images',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=true, file_size_limit=5242880, allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists "Public can view product images" on storage.objects;
create policy "Public can view product images" on storage.objects for select to public using (bucket_id='product-images');
drop policy if exists "Store admins upload product images" on storage.objects;
create policy "Store admins upload product images" on storage.objects for insert to authenticated with check (bucket_id='product-images' and exists (select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
drop policy if exists "Store admins update product images" on storage.objects;
create policy "Store admins update product images" on storage.objects for update to authenticated using (bucket_id='product-images' and exists (select 1 from public.store_admin_users a where a.user_id=(select auth.uid()))) with check (bucket_id='product-images' and exists (select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
drop policy if exists "Store admins delete product images" on storage.objects;
create policy "Store admins delete product images" on storage.objects for delete to authenticated using (bucket_id='product-images' and exists (select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
