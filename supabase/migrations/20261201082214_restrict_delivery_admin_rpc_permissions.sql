
revoke all on function public.admin_update_delivery_location(uuid,double precision,double precision) from public,anon;
revoke all on function public.admin_verify_delivery_otp(uuid,text) from public,anon;
grant execute on function public.admin_update_delivery_location(uuid,double precision,double precision) to authenticated;
grant execute on function public.admin_verify_delivery_otp(uuid,text) to authenticated;
