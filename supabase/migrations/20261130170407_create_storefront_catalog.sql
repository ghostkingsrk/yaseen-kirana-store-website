
create table public.store_categories (
  id uuid primary key default gen_random_uuid(),
  name_en text not null,
  name_hi text,
  slug text not null unique,
  description_hi text,
  image_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.store_products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.store_categories(id) on delete set null,
  name_en text not null,
  name_hi text,
  slug text not null unique,
  description_hi text,
  search_keywords text[] not null default '{}',
  sku text unique,
  price numeric(12,2) not null default 0 check (price >= 0),
  mrp numeric(12,2) check (mrp is null or mrp >= price),
  unit text not null default 'piece',
  image_url text,
  stock_qty numeric(12,3) not null default 0 check (stock_qty >= 0),
  is_available boolean not null default true,
  is_featured boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index store_products_category_idx on public.store_products(category_id);
create index store_products_home_idx on public.store_products(is_available, is_featured, sort_order);

create table public.store_banners (
  id uuid primary key default gen_random_uuid(),
  title text,
  subtitle text,
  image_url text not null,
  mobile_image_url text,
  link_url text,
  placement text not null default 'home_hero',
  sort_order integer not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.store_offers (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  code text unique,
  discount_type text not null default 'flat' check (discount_type in ('flat','percent')),
  discount_value numeric(12,2) not null default 0 check (discount_value >= 0),
  minimum_order numeric(12,2) not null default 0 check (minimum_order >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  is_first_order_only boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table public.store_categories enable row level security;
alter table public.store_products enable row level security;
alter table public.store_banners enable row level security;
alter table public.store_offers enable row level security;

grant select on public.store_categories, public.store_products, public.store_banners, public.store_offers to anon, authenticated;

create policy "Public can view active categories"
on public.store_categories for select to anon, authenticated
using (is_active = true);

create policy "Public can view available products"
on public.store_products for select to anon, authenticated
using (is_available = true);

create policy "Public can view active banners"
on public.store_banners for select to anon, authenticated
using (
  is_active = true
  and (starts_at is null or starts_at <= now())
  and (ends_at is null or ends_at >= now())
);

create policy "Public can view active offers"
on public.store_offers for select to anon, authenticated
using (
  is_active = true
  and (starts_at is null or starts_at <= now())
  and (ends_at is null or ends_at >= now())
);
