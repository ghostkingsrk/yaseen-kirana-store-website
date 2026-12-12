-- The admin-only WhatsApp order RPC must never be callable by anonymous users.
revoke all on function public.admin_create_whatsapp_order(text,text,text,text,text,text,text,jsonb,jsonb,uuid) from anon, public;
grant execute on function public.admin_create_whatsapp_order(text,text,text,text,text,text,text,jsonb,jsonb,uuid) to authenticated;
