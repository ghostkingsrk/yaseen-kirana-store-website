create table if not exists public.store_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 160),
  name_key text generated always as (lower(regexp_replace(btrim(name), '\\s+', ' ', 'g'))) stored,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint store_suppliers_name_key_unique unique (name_key)
);
alter table public.store_suppliers enable row level security;
grant select, insert on public.store_suppliers to authenticated;
drop policy if exists store_suppliers_admin_select on public.store_suppliers;
create policy store_suppliers_admin_select on public.store_suppliers
for select to authenticated using (
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))
);
drop policy if exists store_suppliers_admin_insert on public.store_suppliers;
create policy store_suppliers_admin_insert on public.store_suppliers
for insert to authenticated with check (
  created_by = (select auth.uid()) and
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))
);
alter table public.store_supplier_bill_scans
  add column if not exists supplier_id uuid references public.store_suppliers(id) on delete restrict;
insert into public.store_suppliers (name, created_by)
select distinct on (lower(regexp_replace(btrim(supplier_name), '\\s+', ' ', 'g')))
  btrim(supplier_name), created_by
from public.store_supplier_bill_scans
where length(btrim(supplier_name)) >= 2
order by lower(regexp_replace(btrim(supplier_name), '\\s+', ' ', 'g')), created_at asc
on conflict (name_key) do nothing;
update public.store_supplier_bill_scans b
set supplier_id = s.id
from public.store_suppliers s
where b.supplier_id is null
  and s.name_key = lower(regexp_replace(btrim(b.supplier_name), '\\s+', ' ', 'g'));
alter table public.store_supplier_bill_scans alter column supplier_id set not null;
create index if not exists store_supplier_bill_scans_supplier_created_idx on public.store_supplier_bill_scans (supplier_id, created_at desc);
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
  exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())) and
  exists (select 1 from public.store_suppliers s where s.id = supplier_id)
);
