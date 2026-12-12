create or replace function public.create_counter_sale_split(
  p_client_bill_id uuid,
  p_customer_name text,
  p_customer_mobile text,
  p_notes text,
  p_items jsonb,
  p_payment_breakdown jsonb
)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_result jsonb;
  v_sale_id uuid;
  v_total numeric(12,2);
  v_paid numeric(12,2) := 0;
  v_credit numeric(12,2) := 0;
  v_upi numeric(12,2) := 0;
  v_entry jsonb;
  v_method text;
  v_amount numeric(12,2);
  v_status text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users where user_id = auth.uid()
  ) then
    raise exception 'Admin access required';
  end if;

  if jsonb_typeof(p_payment_breakdown) <> 'array'
     or jsonb_array_length(p_payment_breakdown) < 2 then
    raise exception 'Split payment mein kam se kam do payment entries honi chahiye';
  end if;

  for v_entry in select value from jsonb_array_elements(p_payment_breakdown) loop
    v_method := v_entry->>'method';
    v_amount := (v_entry->>'amount')::numeric;
    if v_method not in ('cash','upi','card','credit')
       or v_amount is null or v_amount <= 0 then
      raise exception 'Split payment method ya amount invalid hai';
    end if;
    v_paid := v_paid + v_amount;
    if v_method = 'credit' then v_credit := v_credit + v_amount; end if;
    if v_method = 'upi' then v_upi := v_upi + v_amount; end if;
  end loop;

  -- UPI is not treated as received merely because a QR was generated.
  -- A split bill remains pending until the UPI portion is verified by Admin.
  v_status := case when v_credit > 0 or v_upi > 0 then 'pending' else 'paid' end;

  v_result := public.create_counter_sale_idempotent(
    p_client_bill_id, p_customer_name, p_customer_mobile,
    'cash', v_status, p_notes, p_items
  );

  v_sale_id := (v_result->>'id')::uuid;
  v_total := (v_result->>'total')::numeric;
  if abs(v_paid - v_total) > 0.01 then
    raise exception 'Split payment total ₹% bill total ₹% ke barabar hona chahiye', v_paid, v_total;
  end if;

  update public.store_counter_sales
     set payment_method = 'split',
         payment_status = v_status,
         payment_breakdown = p_payment_breakdown
   where id = v_sale_id;

  return v_result || jsonb_build_object(
    'payment_method','split',
    'payment_status',v_status,
    'payment_breakdown',p_payment_breakdown
  );
end;
$function$;

create or replace function public.admin_mark_counter_sale_paid(
  p_sale_id uuid,
  p_payment_reference text default null
)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  v_sale public.store_counter_sales%rowtype;
  v_reference text := nullif(trim(coalesce(p_payment_reference, '')), '');
  v_already_paid boolean := false;
  v_has_upi boolean := false;
  v_has_credit boolean := false;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then
    raise exception 'Admin access required.';
  end if;
  if p_sale_id is null then raise exception 'Counter bill ID required.'; end if;
  if v_reference is not null and char_length(v_reference) > 100 then
    raise exception 'UPI reference 100 characters se chhota hona chahiye.';
  end if;

  select * into v_sale
    from public.store_counter_sales
   where id = p_sale_id
   for update;
  if not found then raise exception 'Counter bill nahi mila.'; end if;

  if lower(coalesce(v_sale.payment_method, '')) = 'upi' then
    v_has_upi := true;
  elsif lower(coalesce(v_sale.payment_method, '')) = 'split' then
    v_has_upi := exists (
      select 1 from jsonb_array_elements(coalesce(v_sale.payment_breakdown, '[]'::jsonb)) p
       where lower(p->>'method') = 'upi' and coalesce((p->>'amount')::numeric,0) > 0
    );
    v_has_credit := exists (
      select 1 from jsonb_array_elements(coalesce(v_sale.payment_breakdown, '[]'::jsonb)) p
       where lower(p->>'method') = 'credit' and coalesce((p->>'amount')::numeric,0) > 0
    );
    if v_has_credit then
      raise exception 'Is split bill mein Udhaar / Credit baki hai. Credit settle hone ke baad hi poora bill Paid mark karein.';
    end if;
  end if;

  if not v_has_upi then
    raise exception 'Is bill mein verify karne ke liye UPI payment nahi hai.';
  end if;

  if v_sale.payment_status = 'paid' then
    v_already_paid := true;
    update public.store_counter_sales
       set paid_at = coalesce(paid_at, created_at),
           payment_verified_by = coalesce(payment_verified_by, created_by),
           payment_reference = coalesce(payment_reference, v_reference)
     where id = p_sale_id
     returning * into v_sale;
  elsif v_sale.payment_status = 'pending' then
    update public.store_counter_sales
       set payment_status = 'paid',
           paid_at = now(),
           payment_reference = v_reference,
           payment_verified_by = auth.uid()
     where id = p_sale_id
     returning * into v_sale;
  else
    raise exception 'Is bill ka payment status % hai; pehle details check karein.', v_sale.payment_status;
  end if;

  return jsonb_build_object(
    'success', true,
    'already_paid', v_already_paid,
    'sale_id', v_sale.id,
    'counter_number', v_sale.counter_number,
    'total', v_sale.total,
    'payment_status', v_sale.payment_status,
    'paid_at', v_sale.paid_at,
    'payment_reference', v_sale.payment_reference
  );
end;
$function$;
