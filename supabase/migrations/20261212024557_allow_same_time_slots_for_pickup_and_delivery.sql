-- Replace the old unique slot constraint that prevented pickup and delivery
-- from having the same time window on the same date. The active unique index
-- includes order_type and now safely distinguishes the two booking streams.
alter table public.store_delivery_slots drop constraint if exists store_delivery_slots_unique;
