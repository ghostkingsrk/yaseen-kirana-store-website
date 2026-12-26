-- Enforce ownership proof for order-linked reviews and feedback.
-- Forward-only; legacy checkout/order-access data remains intact.
-- New proof-aware overloads are called by the website; old mobile-only RPCs are revoked.

create or replace function public.submit_store_product_review(
  p_order_id uuid,
  p_product_id uuid,
  p_mobile text,
  p_rating integer,
  p_review text,
  p_customer_session_hash text,
  p_guest_access_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.store_orders%rowtype;
  v_mobile text := regexp_replace(coalesce(p_mobile,''),'[^0-9]','','g');
  v_session_hash text;
  v_customer_id uuid;
  v_guest_key_hash text;
  v_is_owner boolean := false;
begin
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'Rating 1 se 5 ke beech hona chahiye';
  end if;
  if char_length(trim(coalesce(p_review,''))) not between 3 and 1000 then
    raise exception 'Review 3 se 1000 characters ka hona chahiye';
  end if;
  if char_length(v_mobile) not between 10 and 15 then
    raise exception 'Registered mobile number valid nahi hai';
  end if;

  select * into v_order
  from public.store_orders o
  where o.id=p_order_id
    and regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=v_mobile
    and o.order_status='completed'
  for update;
  if not found then raise exception 'Completed order aur registered mobile match nahi hua'; end if;

  if v_order.customer_account_id is not null then
    if char_length(coalesce(p_customer_session_hash,'')) <> 64 or coalesce(p_customer_session_hash,'') ~ '[^0-9a-f]' then
      raise exception 'Is order ke review ke liye customer account login zaroori hai.';
    end if;
    v_session_hash:=p_customer_session_hash;
    select s.customer_id into v_customer_id
    from public.store_customer_sessions s
    join public.store_customer_accounts a on a.id=s.customer_id
    where s.token_hash=v_session_hash and s.revoked_at is null
      and s.expires_at>now() and a.status='active';
    if not found or v_customer_id<>v_order.customer_account_id then
      raise exception 'Customer account is order owner nahi hai. Dobara login karein.';
    end if;
    v_is_owner:=true;
  else
    if coalesce(p_guest_access_key,'') !~ '^[0-9a-fA-F]{64}$' then
      raise exception 'Guest order verify karne ke liye saved order access key zaroori hai.';
    end if;
    v_guest_key_hash:=encode(extensions.digest(lower(p_guest_access_key),'sha256'),'hex');
    v_is_owner:=exists(
      select 1 from public.store_customer_order_access a
      where a.order_id=p_order_id
        and a.access_key_hash=v_guest_key_hash
        and regexp_replace(coalesce(a.customer_mobile,''),'[^0-9]','','g')=v_mobile
    );
    if not v_is_owner then raise exception 'Guest order access key verify nahi hua.'; end if;
  end if;

  if not exists(
    select 1 from public.store_order_items i
    where i.order_id=p_order_id and i.product_id=p_product_id
  ) then raise exception 'Ye product is order mein nahi tha'; end if;

  insert into public.store_product_reviews(product_id,order_id,customer_mobile,customer_name,rating,review_text)
  values(p_product_id,p_order_id,v_mobile,v_order.customer_name,p_rating,trim(p_review))
  on conflict(order_id,product_id) do update
    set rating=excluded.rating,review_text=excluded.review_text,status='pending',created_at=now();

  return jsonb_build_object('ok',true,'status','pending');
end;
$$;

create or replace function public.submit_store_customer_feedback(
  p_customer_name text,
  p_customer_mobile text,
  p_feedback_type text,
  p_rating integer,
  p_message text,
  p_order_id uuid,
  p_customer_session_hash text,
  p_guest_access_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mobile text := nullif(regexp_replace(coalesce(p_customer_mobile,''),'[^0-9]','','g'),'');
  v_id uuid;
  v_order public.store_orders%rowtype;
  v_session_hash text;
  v_customer_id uuid;
  v_guest_key_hash text;
  v_is_owner boolean := false;
begin
  if char_length(btrim(coalesce(p_customer_name,''))) not between 2 and 80 then
    raise exception 'Apna naam 2 se 80 characters mein likhein.';
  end if;
  if v_mobile is not null and char_length(v_mobile) not between 10 and 15 then
    raise exception 'Mobile number 10 se 15 digits ka hona chahiye.';
  end if;
  if p_feedback_type is null or p_feedback_type not in ('service','delivery','product','suggestion','other') then
    raise exception 'Feedback type valid nahi hai.';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'Rating 1 se 5 ke beech honi chahiye.';
  end if;
  if char_length(btrim(coalesce(p_message,''))) not between 3 and 1000 then
    raise exception 'Feedback 3 se 1000 characters ka hona chahiye.';
  end if;

  if p_order_id is not null then
    if v_mobile is null then raise exception 'Order-linked feedback ke liye registered mobile zaroori hai.'; end if;
    select * into v_order from public.store_orders o
    where o.id=p_order_id
      and regexp_replace(coalesce(o.customer_mobile,''),'[^0-9]','','g')=v_mobile
    for update;
    if not found then raise exception 'Order ID aur registered mobile match nahi hua.'; end if;

    if v_order.customer_account_id is not null then
      if char_length(coalesce(p_customer_session_hash,'')) <> 64 or coalesce(p_customer_session_hash,'') ~ '[^0-9a-f]' then
        raise exception 'Is order ke feedback ke liye customer account login zaroori hai.';
      end if;
      v_session_hash:=p_customer_session_hash;
      select s.customer_id into v_customer_id
      from public.store_customer_sessions s
      join public.store_customer_accounts a on a.id=s.customer_id
      where s.token_hash=v_session_hash and s.revoked_at is null
        and s.expires_at>now() and a.status='active';
      if not found or v_customer_id<>v_order.customer_account_id then
        raise exception 'Customer account is order owner nahi hai. Dobara login karein.';
      end if;
      v_is_owner:=true;
    else
      if coalesce(p_guest_access_key,'') !~ '^[0-9a-fA-F]{64}$' then
        raise exception 'Guest order verify karne ke liye saved order access key zaroori hai.';
      end if;
      v_guest_key_hash:=encode(extensions.digest(lower(p_guest_access_key),'sha256'),'hex');
      v_is_owner:=exists(
        select 1 from public.store_customer_order_access a
        where a.order_id=p_order_id
          and a.access_key_hash=v_guest_key_hash
          and regexp_replace(coalesce(a.customer_mobile,''),'[^0-9]','','g')=v_mobile
      );
      if not v_is_owner then raise exception 'Guest order access key verify nahi hua.'; end if;
    end if;
  end if;

  insert into public.store_customer_feedback(customer_name,customer_mobile,feedback_type,rating,message,order_id)
  values(btrim(p_customer_name),v_mobile,p_feedback_type,p_rating,btrim(p_message),p_order_id)
  returning id into v_id;
  return jsonb_build_object('ok',true,'feedback_id',v_id,'status','new');
end;
$$;

-- Disable the old identifier-only contracts. The new overloads require ownership proof.
revoke all on function public.submit_store_product_review(uuid,uuid,text,integer,text) from public, anon, authenticated;
revoke all on function public.submit_store_customer_feedback(text,text,text,integer,text,uuid) from public, anon, authenticated;
revoke all on function public.submit_store_product_review(uuid,uuid,text,integer,text,text,text) from public;
revoke all on function public.submit_store_customer_feedback(text,text,text,integer,text,uuid,text,text) from public;
grant execute on function public.submit_store_product_review(uuid,uuid,text,integer,text,text,text) to anon, authenticated;
grant execute on function public.submit_store_customer_feedback(text,text,text,integer,text,uuid,text,text) to anon, authenticated;

comment on function public.submit_store_product_review(uuid,uuid,text,integer,text,text,text) is
  'Order review requires verified account session for account-owned orders or high-entropy saved guest access key for guest orders.';
comment on function public.submit_store_customer_feedback(text,text,text,integer,text,uuid,text,text) is
  'Order-linked feedback requires verified account session or high-entropy guest access key; general feedback may omit order ID.';
