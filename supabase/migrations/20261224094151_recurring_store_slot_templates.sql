-- Permanent recurring time-slot templates with safe date-wise materialization.
-- Existing booking rows and booked slot labels are intentionally left untouched.
create table if not exists public.store_delivery_slot_templates (
  id uuid primary key default gen_random_uuid(),
  order_type text not null check (order_type in ('home_delivery','pickup')),
  start_time time not null,
  end_time time not null,
  capacity integer not null check (capacity between 1 and 500),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  constraint store_delivery_slot_templates_time_check check (end_time > start_time)
);

create unique index if not exists store_delivery_slot_templates_active_unique_idx
  on public.store_delivery_slot_templates(order_type,start_time,end_time)
  where is_active = true;

alter table public.store_delivery_slot_templates enable row level security;
drop policy if exists "Admins manage recurring store slot templates" on public.store_delivery_slot_templates;
create policy "Admins manage recurring store slot templates"
  on public.store_delivery_slot_templates for all to authenticated
  using (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())))
  with check (exists (select 1 from public.store_admin_users a where a.user_id = (select auth.uid())));

create or replace function public.admin_materialize_recurring_store_slots()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_days integer;
  v_created integer := 0;
  v_inserted integer := 0;
  v_row record;
begin
  if auth.uid() is null or not exists (
    select 1 from public.store_admin_users a where a.user_id = auth.uid()
  ) then
    raise exception 'Admin access required.';
  end if;

  select greatest(1,least(30,coalesce(advance_days,7))) into v_days
    from public.store_delivery_slot_settings where id=1;

  for v_row in
    select id,order_type,start_time,end_time,capacity
    from public.store_delivery_slot_templates where is_active
  loop
    insert into public.store_delivery_slots
      (slot_date,order_type,start_time,end_time,capacity,is_active)
    select d::date,v_row.order_type,v_row.start_time,v_row.end_time,v_row.capacity,true
    from generate_series(v_today,v_today+v_days,interval '1 day') d
    where not exists (
      select 1 from public.store_delivery_slots s
      where s.slot_date=d::date and s.order_type=v_row.order_type
        and s.start_time=v_row.start_time and s.end_time=v_row.end_time
        and s.is_active
    )
    on conflict (slot_date,start_time,end_time,order_type) where is_active
      do nothing;
    get diagnostics v_inserted = row_count;
    v_created := v_created + v_inserted;
  end loop;
  return v_created;
end;
$function$;

revoke all on function public.admin_materialize_recurring_store_slots() from public,anon;
grant execute on function public.admin_materialize_recurring_store_slots() to authenticated;

notify pgrst, 'reload schema';
