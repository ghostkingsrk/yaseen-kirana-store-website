revoke all on function public.admin_mark_counter_sale_paid(uuid, text) from public, anon;
grant execute on function public.admin_mark_counter_sale_paid(uuid, text) to authenticated;
