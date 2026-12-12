create table if not exists public.store_cashbook_days (
  id uuid primary key default gen_random_uuid(),
  business_date date not null unique,
  opening_cash numeric(12,2) not null default 0 check (opening_cash >= 0),
  closing_cash numeric(12,2) null check (closing_cash is null or closing_cash >= 0),
  created_by uuid not null default auth.uid(),
  updated_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.store_cashbook_entries (
  id uuid primary key default gen_random_uuid(),
  business_date date not null,
  entry_type text not null default 'expense' check (entry_type = 'expense'),
  category text not null,
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  is_voided boolean not null default false,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz null,
  voided_by uuid null
);
create index if not exists store_cashbook_entries_date_idx on public.store_cashbook_entries (business_date, created_at desc) where is_voided = false;
alter table public.store_cashbook_days enable row level security;
alter table public.store_cashbook_entries enable row level security;
drop policy if exists "Admins manage cashbook days" on public.store_cashbook_days;
create policy "Admins manage cashbook days" on public.store_cashbook_days for all to authenticated using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))) with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
drop policy if exists "Admins manage cashbook entries" on public.store_cashbook_entries;
create policy "Admins manage cashbook entries" on public.store_cashbook_entries for all to authenticated using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid()))) with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));
grant select, insert, update on public.store_cashbook_days to authenticated;
grant select, insert, update on public.store_cashbook_entries to authenticated;
comment on table public.store_cashbook_days is 'Private admin daily cashbook opening and closing drawer cash.';
comment on table public.store_cashbook_entries is 'Private admin cashbook expense entries; voided rows remain for audit.';
