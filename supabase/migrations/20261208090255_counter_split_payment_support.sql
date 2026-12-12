
alter table public.store_counter_sales
  add column if not exists payment_breakdown jsonb not null default '[]'::jsonb;

alter table public.store_counter_sales
  drop constraint if exists store_counter_sales_payment_method_check;

alter table public.store_counter_sales
  add constraint store_counter_sales_payment_method_check
  check (payment_method = any (array['cash','upi','card','credit','split']::text[]));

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
  end loop;

  v_status := case when v_credit > 0 then 'pending' else 'paid' end;

  -- Reuse the existing idempotent stock-safe sale routine. A temporary cash
  -- method is replaced by split only after the sale and item rows are created.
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

revoke all on function public.create_counter_sale_split(uuid,text,text,text,jsonb,jsonb) from public, anon;
grant execute on function public.create_counter_sale_split(uuid,text,text,text,jsonb,jsonb) to authenticated;
