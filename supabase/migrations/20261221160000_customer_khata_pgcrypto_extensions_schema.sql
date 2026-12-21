-- Use the actual Supabase pgcrypto extension schema for customer PIN hashing.
CREATE OR REPLACE FUNCTION public.service_customer_khata_login(p_customer_mobile text, p_pin text, p_session_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$;
declare
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_account public.store_debtor_customer_accounts%rowtype;
  v_session_id uuid;
begin
  if char_length(v_mobile) not between 10 and 15 or coalesce(p_pin,'') !~ '^[0-9]{6}$'
     or coalesce(p_session_hash,'') !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  select * into v_account from public.store_debtor_customer_accounts
    where customer_mobile=v_mobile for update;
  if not found then return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.'); end if;
  if v_account.locked_until is not null and v_account.locked_until>now() then
    return jsonb_build_object('ok',false,'locked_until',v_account.locked_until,'error','Bahut attempts hue. 15 minute baad try karein.');
  end if;
  if extensions.crypt(p_pin,v_account.pin_hash)<>v_account.pin_hash then
    update public.store_debtor_customer_accounts
      set failed_attempts=least(failed_attempts+1,100),
          locked_until=case when failed_attempts+1>=5 then now()+interval '15 minutes' else null end,
          updated_at=now()
      where id=v_account.id;
    return jsonb_build_object('ok',false,'error','Mobile number ya PIN sahi nahi hai.');
  end if;
  if v_account.status<>'approved' then
    return jsonb_build_object('ok',false,'status',v_account.status,
      'error',case when v_account.status='pending' then 'Aapka Khata registration Admin approval ka intezar kar raha hai.' else 'Khata registration approve nahi hua. Dukaan par sampark karein.' end);
  end if;
  insert into public.store_debtor_customer_sessions(customer_id,token_hash,expires_at)
    values(v_account.id,p_session_hash,now()+interval '180 days') returning id into v_session_id;
  update public.store_debtor_customer_accounts
    set failed_attempts=0,locked_until=null,last_login_at=now(),updated_at=now()
    where id=v_account.id;
  return jsonb_build_object('ok',true,'session_id',v_session_id,'customer_id',v_account.id,
    'customer_name',v_account.customer_name,'customer_mobile',v_account.customer_mobile);
end;
$function$;


CREATE OR REPLACE FUNCTION public.service_customer_khata_register(p_customer_name text, p_customer_mobile text, p_pin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$;
declare
  v_name text := btrim(coalesce(p_customer_name,''));
  v_mobile text := regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g');
  v_existing public.store_debtor_customer_accounts%rowtype;
begin
  if char_length(v_name) not between 2 and 120 then raise exception 'Naam 2-120 characters ka hona chahiye.'; end if;
  if char_length(v_mobile) not between 10 and 15 then raise exception 'Valid mobile number enter karein.'; end if;
  if coalesce(p_pin,'') !~ '^[0-9]{6}$' then raise exception 'PIN exactly 6 digits ka hona chahiye.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_mobile,0));
  select * into v_existing from public.store_debtor_customer_accounts where customer_mobile=v_mobile;
  if found then
    return jsonb_build_object('ok',false,'status',v_existing.status,'error',
      case when v_existing.status='pending' then 'Aapka registration pehle se approval mein hai.'
           when v_existing.status='approved' then 'Account pehle se bana hua hai. Login karein.'
           else 'Is mobile ka account pehle se maujood hai. Dukaan par Admin se sampark karein.' end);
  end if;
  insert into public.store_debtor_customer_accounts(customer_name,customer_mobile,pin_hash)
  values(v_name,v_mobile,extensions.crypt(p_pin,extensions.gen_salt('bf',12)));
  return jsonb_build_object('ok',true,'status','pending');
end;
$function$;


CREATE OR REPLACE FUNCTION public.service_customer_khata_reset_pin(p_customer_id uuid, p_new_pin text, p_admin_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$;
begin
  if not exists(select 1 from public.store_admin_users where user_id=p_admin_user_id) then raise exception 'Admin access required.'; end if;
  if coalesce(p_new_pin,'') !~ '^[0-9]{6}$' then raise exception 'PIN exactly 6 digits ka hona chahiye.'; end if;
  update public.store_debtor_customer_accounts
    set pin_hash=extensions.crypt(p_new_pin,extensions.gen_salt('bf',12)),failed_attempts=0,locked_until=null,updated_at=now()
    where id=p_customer_id and status='approved';
  if not found then raise exception 'Approved Khata customer nahi mila.'; end if;
  update public.store_debtor_customer_sessions set revoked_at=now()
    where customer_id=p_customer_id and revoked_at is null;
  return jsonb_build_object('ok',true);
end;
$function$;

