
create or replace function public.create_store_order_notifications()
returns trigger language plpgsql security definer set search_path=public
as $$
declare
 a record;
 v_title text;
 v_body text;
begin
 if TG_OP='INSERT' then
  for a in select user_id from public.store_admin_users loop
   insert into public.store_notifications(audience_role,admin_user_id,order_id,title,body,target_url)
   values('admin',a.user_id,new.id,'New order #'||new.order_number,'New order from '||new.customer_name||' · ₹'||new.total,'/admin/?order='||new.id);
  end loop;
  insert into public.store_notifications(audience_role,customer_mobile,order_id,title,body,target_url)
  values('customer',regexp_replace(new.customer_mobile,'\D','','g'),new.id,'Order received','Aapka order #'||new.order_number||' store ko mil gaya hai.','/?open=my-orders');
  return new;
 end if;
 if new.order_status is distinct from old.order_status then
  v_title := case new.order_status when 'accepted' then 'Order accepted' when 'processing' then 'Order is being prepared' when 'out_for_delivery' then 'Order out for delivery' when 'completed' then 'Order completed' when 'cancelled' then 'Order cancelled' else 'Order updated' end;
  v_body := 'Aapka order #'||new.order_number||' ka status: '||replace(new.order_status,'_',' ')||'.';
 elsif new.payment_status is distinct from old.payment_status then
  v_title := 'Payment updated'; v_body := 'Order #'||new.order_number||' payment: '||new.payment_status||'.';
 elsif new.total is distinct from old.total or new.subtotal is distinct from old.subtotal then
  v_title := 'Bill revised'; v_body := 'Aapke order #'||new.order_number||' ka naya total ₹'||new.total||' hai. My Orders mein updated bill dekhein.';
 else return new;
 end if;
 insert into public.store_notifications(audience_role,customer_mobile,order_id,title,body,target_url)
 values('customer',regexp_replace(new.customer_mobile,'\D','','g'),new.id,v_title,v_body,'/?open=my-orders');
 for a in select user_id from public.store_admin_users loop
  insert into public.store_notifications(audience_role,admin_user_id,order_id,title,body,target_url)
  values('admin',a.user_id,new.id,v_title,'Order #'||new.order_number||' · '||v_body,'/admin/?order='||new.id);
 end loop;
 return new;
end $$;
drop trigger if exists trg_store_order_notifications on public.store_orders;
create trigger trg_store_order_notifications after insert or update of order_status,payment_status,subtotal,total on public.store_orders
for each row execute function public.create_store_order_notifications();
