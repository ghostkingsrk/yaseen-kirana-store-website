
create or replace function public.track_store_order_status()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.order_status is distinct from old.order_status then
  if old.order_status='new' and new.order_status not in ('accepted','cancelled') then raise exception 'New order ko pehle Accept ya Cancel karein'; end if;
  if old.order_status='accepted' and new.order_status not in ('processing','cancelled') then raise exception 'Accepted order ko Processing karein'; end if;
  if old.order_status='processing' and new.order_status not in ('out_for_delivery','completed','cancelled') then raise exception 'Processing ke baad Out for Delivery karein'; end if;
  if new.order_status='out_for_delivery' and new.order_type<>'home_delivery' then raise exception 'Pickup order ko Out for Delivery nahi kar sakte'; end if;
  if old.order_status='out_for_delivery' and new.order_status not in ('completed','cancelled') then raise exception 'Out for Delivery order ko OTP verify karke complete karein'; end if;
  if new.order_status='accepted' and old.order_status<>'accepted' then
   new.accepted_at:=coalesce(new.accepted_at,now());
   if new.order_type='home_delivery' and new.delivery_otp is null then new.delivery_otp:=lpad((floor(random()*1000000))::bigint::text,6,'0'); end if;
  end if;
  if new.order_status='completed' and new.order_type='home_delivery' and new.otp_verified_at is null then raise exception 'Home delivery complete karne ke liye customer OTP verify karein'; end if;
  if new.order_status='completed' then new.completed_at:=coalesce(new.completed_at,now()); delete from public.store_delivery_tracking where order_id=new.id; end if;
  if new.order_status='cancelled' then delete from public.store_delivery_tracking where order_id=new.id; end if;
  insert into public.store_order_status_history(order_id,old_status,new_status,changed_by) values(new.id,old.order_status,new.order_status,auth.uid());
 end if;
 return new;
end $$;
