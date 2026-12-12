-- Add an optional manufacturer/brand label to the catalogue.
-- Existing products remain valid and unbranded until the store admin fills this in.
alter table public.store_products
  add column if not exists brand text;

alter table public.store_products
  add constraint store_products_brand_length_check
  check (brand is null or char_length(btrim(brand)) between 1 and 80);

create index if not exists store_products_brand_lower_idx
  on public.store_products (lower(brand))
  where brand is not null;
