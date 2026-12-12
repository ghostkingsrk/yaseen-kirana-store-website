alter table public.store_shop_control add column if not exists shop_latitude double precision not null default 25.777084, add column if not exists shop_longitude double precision not null default 73.318581;
alter table public.store_shop_control drop constraint if exists store_shop_control_shop_latitude_range;
alter table public.store_shop_control add constraint store_shop_control_shop_latitude_range check (shop_latitude between -90 and 90);
alter table public.store_shop_control drop constraint if exists store_shop_control_shop_longitude_range;
alter table public.store_shop_control add constraint store_shop_control_shop_longitude_range check (shop_longitude between -180 and 180);
