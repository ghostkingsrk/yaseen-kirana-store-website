-- Add indexes for foreign-key columns that currently lack a covering index.
-- These indexes support joins and avoid expensive scans when parent rows change.
create index if not exists idx_store_counter_sale_items_product_id on public.store_counter_sale_items (product_id);
create index if not exists idx_store_counter_sale_items_sale_id on public.store_counter_sale_items (sale_id);
create index if not exists idx_store_counter_sales_created_by on public.store_counter_sales (created_by);
create index if not exists idx_store_counter_sales_packing_verified_by on public.store_counter_sales (packing_verified_by);
create index if not exists idx_store_counter_sales_payment_verified_by on public.store_counter_sales (payment_verified_by);
create index if not exists idx_store_customer_feedback_order_id on public.store_customer_feedback (order_id);
create index if not exists idx_store_delivery_slot_settings_updated_by on public.store_delivery_slot_settings (updated_by);
create index if not exists idx_store_delivery_slots_created_by on public.store_delivery_slots (created_by);
create index if not exists idx_store_delivery_tracking_updated_by on public.store_delivery_tracking (updated_by);
create index if not exists idx_store_festival_campaign_products_product_id on public.store_festival_campaign_products (product_id);
create index if not exists idx_store_festival_campaigns_created_by on public.store_festival_campaigns (created_by);
create index if not exists idx_store_group_buy_campaigns_created_by on public.store_group_buy_campaigns (created_by);
create index if not exists idx_store_group_buy_campaigns_product_id on public.store_group_buy_campaigns (product_id);
create index if not exists idx_store_group_buy_memberships_order_id on public.store_group_buy_memberships (order_id);
create index if not exists idx_store_monthly_savings_challenge_updated_by on public.store_monthly_savings_challenge (updated_by);
create index if not exists idx_store_notifications_order_id on public.store_notifications (order_id);
create index if not exists idx_store_offers_reward_product_id on public.store_offers (reward_product_id);
create index if not exists idx_store_order_bill_audit_order_id on public.store_order_bill_audit (order_id);
create index if not exists idx_store_order_items_product_id on public.store_order_items (product_id);
create index if not exists idx_store_order_status_history_order_id on public.store_order_status_history (order_id);
create index if not exists idx_store_orders_delivery_slot_id on public.store_orders (delivery_slot_id);
create index if not exists idx_store_orders_packing_verified_by on public.store_orders (packing_verified_by);
create index if not exists idx_store_orders_payment_verified_by on public.store_orders (payment_verified_by);
create index if not exists idx_store_product_reviews_product_id on public.store_product_reviews (product_id);
