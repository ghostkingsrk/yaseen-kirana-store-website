
create table if not exists public.store_complaints (
  id uuid primary key default gen_random_uuid(),
  complaint_number bigint generated always as identity unique,
  order_id uuid not null references public.store_orders(id) on delete cascade,
  order_number bigint not null,
  customer_name text not null,
  customer_mobile text not null,
  item_name text not null,
  complaint_type text not null check (complaint_type in ('damaged','wrong_item','missing_item','quality','expiry','other')),
  description text not null check (char_length(description) between 5 and 1500),
  photo_path text,
  status text not null default 'received' check (status in ('received','under_review','resolved','rejected')),
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists store_complaints_created_idx on public.store_complaints(created_at desc);
create index if not exists store_complaints_order_idx on public.store_complaints(order_id);
alter table public.store_complaints enable row level security;
revoke all on public.store_complaints from anon, authenticated;
grant all on public.store_complaints to service_role;
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('store-complaint-photos','store-complaint-photos',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
