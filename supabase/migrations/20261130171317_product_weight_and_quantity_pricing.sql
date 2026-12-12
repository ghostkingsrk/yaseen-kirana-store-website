create table public.store_product_pricing (
  product_id uuid primary key references public.store_products(id) on delete cascade,
  pricing_mode text not null,
  custom_weight_enabled boolean not null default false,
  custom_weight_rate_per_kg numeric(10,2),
  custom_weight_min_grams integer not null default 100,
  custom_weight_max_grams integer,
  custom_weight_step_grams integer not null default 50,
  single_unit_price numeric(10,2),
  bundle_quantity integer,
  bundle_price numeric(10,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint store_product_pricing_mode_check
    check (pricing_mode in ('weight', 'quantity')),
  constraint store_product_pricing_weight_check
    check (
      pricing_mode <> 'weight'
      or (
        (not custom_weight_enabled or
          (custom_weight_rate_per_kg is not null and custom_weight_rate_per_kg > 0))
        and custom_weight_min_grams > 0
        and custom_weight_step_grams > 0
        and (custom_weight_max_grams is null or custom_weight_max_grams >= custom_weight_min_grams)
      )
    ),
  constraint store_product_pricing_quantity_check
    check (
      pricing_mode <> 'quantity'
      or (
        single_unit_price is not null and single_unit_price >= 0
        and bundle_quantity is not null and bundle_quantity > 1
        and bundle_price is not null and bundle_price >= 0
      )
    )
);

create table public.store_product_price_options (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.store_products(id) on delete cascade,
  option_kind text not null default 'weight',
  label text not null,
  weight_grams integer,
  price numeric(10,2) not null,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint store_product_price_options_kind_check
    check (option_kind in ('weight', 'piece_pack')),
  constraint store_product_price_options_price_check
    check (price >= 0),
  constraint store_product_price_options_weight_check
    check (option_kind <> 'weight' or (weight_grams is not null and weight_grams > 0))
);

create index store_product_price_options_product_idx
  on public.store_product_price_options(product_id, sort_order);

alter table public.store_product_pricing enable row level security;
alter table public.store_product_price_options enable row level security;

grant select on public.store_product_pricing, public.store_product_price_options to anon, authenticated;

create policy "Public can read pricing for available products"
  on public.store_product_pricing for select
  to anon, authenticated
  using (exists (
    select 1 from public.store_products p
    where p.id = store_product_pricing.product_id and p.is_available = true
  ));

create policy "Public can read price options for available products"
  on public.store_product_price_options for select
  to anon, authenticated
  using (is_active = true and exists (
    select 1 from public.store_products p
    where p.id = store_product_price_options.product_id and p.is_available = true
  ));
