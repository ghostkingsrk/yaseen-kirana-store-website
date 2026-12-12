
create or replace function public.record_store_order_created()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 insert into public.store_order_status_history(order_id,old_status,new_status,changed_by,note)
 values(new.id,null,new.order_status,null,'Order placed');
 return new;
end $$;
drop trigger if exists trg_store_order_created_history on public.store_orders;
create trigger trg_store_order_created_history after insert on public.store_orders
for each row execute function public.record_store_order_created();

create or replace function public.customer_cancel_store_order(p_order_id uuid,p_mobile text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_order public.store_orders%rowtype;
begin
 select * into v_order from public.store_orders where id=p_order_id for update;
 if not found then raise exception 'Order nahi mila'; end if;
 if regexp_replace(coalesce(v_order.customer_mobile,''),'[^0-9]','','g')<>regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g') then raise exception 'Registered mobile number match nahi hua'; end if;
 if v_order.order_status not in ('accepted','processing') then raise exception 'Is status par customer cancellation available nahi hai'; end if;
 if now()>v_order.created_at+interval '15 minutes' then raise exception 'Order cancellation ka 15 minute time khatam ho gaya'; end if;
 update public.store_orders set order_status='cancelled',customer_note=concat_ws(E'\n',nullif(customer_note,''),'Customer cancelled within allowed window') where id=p_order_id;
 return jsonb_build_object('ok',true,'order_number',v_order.order_number,'status','cancelled');
end $$;
grant execute on function public.customer_cancel_store_order(uuid,text) to anon,authenticated;
