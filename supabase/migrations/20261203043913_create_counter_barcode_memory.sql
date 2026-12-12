create table if not exists public.store_counter_barcode_items (
  id uuid primary key default gen_random_uuid(),
  barcode text not null unique,
  product_name text not null,
  unit text not null default 'piece',
  unit_price numeric(12,2) not null default 0 check (unit_price >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.store_counter_barcode_items enable row level security;
drop policy if exists "Admins manage counter barcode items" on public.store_counter_barcode_items;
create policy "Admins manage counter barcode items" on public.store_counter_barcode_items
for all to authenticated
using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
grant select, insert, update, delete on public.store_counter_barcode_items to authenticated;
