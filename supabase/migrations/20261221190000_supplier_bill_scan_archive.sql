create table if not exists public.store_supplier_bill_scans (
  id uuid primary key default gen_random_uuid(),
  supplier_name text not null,
  storage_path text not null unique,
  original_file_name text not null,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.store_supplier_bill_scans enable row level security;
grant select, insert on public.store_supplier_bill_scans to authenticated;
drop policy if exists supplier_bill_scans_admin_select on public.store_supplier_bill_scans;
create policy supplier_bill_scans_admin_select on public.store_supplier_bill_scans
for select to authenticated using (
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))
);
drop policy if exists supplier_bill_scans_admin_insert on public.store_supplier_bill_scans;
create policy supplier_bill_scans_admin_insert on public.store_supplier_bill_scans
for insert to authenticated with check (
  created_by = (select auth.uid()) and
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))
);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('supplier-bills','supplier-bills',false,12582912,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public=false, file_size_limit=12582912, allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists supplier_bill_storage_admin_select on storage.objects;
create policy supplier_bill_storage_admin_select on storage.objects
for select to authenticated using (
  bucket_id = 'supplier-bills' and
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))
);
drop policy if exists supplier_bill_storage_admin_insert on storage.objects;
create policy supplier_bill_storage_admin_insert on storage.objects
for insert to authenticated with check (
  bucket_id = 'supplier-bills' and
  (storage.foldername(name))[1] = (select auth.uid())::text and
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))
);
drop policy if exists supplier_bill_storage_admin_delete on storage.objects;
create policy supplier_bill_storage_admin_delete on storage.objects
for delete to authenticated using (
  bucket_id = 'supplier-bills' and
  (storage.foldername(name))[1] = (select auth.uid())::text and
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))
);