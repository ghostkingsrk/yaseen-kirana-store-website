alter table public.store_product_price_options add column if not exists mrp numeric(12,2) null check (mrp is null or mrp >= 0);
