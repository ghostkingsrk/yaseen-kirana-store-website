REVOKE EXECUTE ON FUNCTION public.create_store_order_notifications() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enforce_store_shop_control_before_order() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fill_missing_store_item_costs() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.record_store_order_created() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.snapshot_store_item_cost() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.track_store_order_status() FROM PUBLIC, anon, authenticated;
