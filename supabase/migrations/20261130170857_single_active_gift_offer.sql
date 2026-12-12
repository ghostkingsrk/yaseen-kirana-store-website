alter table public.store_offers
  add column if not exists offer_kind text not null default 'discounted_product',
  add column if not exists reward_product_id uuid references public.store_products(id) on delete set null,
  add column if not exists reward_price numeric(10,2) not null default 0;

alter table public.store_offers
  alter column is_first_order_only set default false;

alter table public.store_offers
  add constraint store_offers_offer_kind_check
  check (offer_kind in ('discounted_product', 'free_product'));

alter table public.store_offers
  add constraint store_offers_reward_price_check
  check (reward_price >= 0 and (offer_kind <> 'free_product' or reward_price = 0));

create unique index store_offers_only_one_active_idx
  on public.store_offers ((is_active))
  where is_active = true;
