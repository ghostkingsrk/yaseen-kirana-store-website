create table if not exists public.store_shop_control (
 id integer primary key default 1 check (id=1),
 shop_open boolean not null default true,
 pause_until timestamptz,
 holiday_start date,
 holiday_end date,
 closed_message text not null default 'Aaj shop band hai. Kripya baad mein order karein.',
 delivery_orders_enabled boolean not null default true,
 pickup_orders_enabled boolean not null default true,
 opening_time time not null default '09:00',
 closing_time time not null default '21:00',
 schedule_enabled boolean not null default false,
 busy_mode boolean not null default false,
 extra_prep_minutes integer not null default 0 check (extra_prep_minutes between 0 and 360),
 customer_notice text not null default '',
 updated_at timestamptz not null default now(),
 constraint shop_holiday_range check (holiday_start is null or holiday_end is null or holiday_end >= holiday_start)
);
insert into public.store_shop_control(id) values(1) on conflict(id) do nothing;
alter table public.store_shop_control enable row level security;
grant select on public.store_shop_control to anon, authenticated;
grant insert, update, delete on public.store_shop_control to authenticated;
drop policy if exists "Public can read shop status" on public.store_shop_control;
create policy "Public can read shop status" on public.store_shop_control for select to anon, authenticated using (true);
drop policy if exists "Admins manage shop control" on public.store_shop_control;
create policy "Admins manage shop control" on public.store_shop_control for all to authenticated
using (exists (select 1 from public.store_admin_users a where a.user_id=(select auth.uid())))
with check (exists (select 1 from public.store_admin_users a where a.user_id=(select auth.uid())));
create or replace function public.enforce_store_shop_control_before_order()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
declare
 s public.store_shop_control%rowtype;
 local_now timestamp;
 local_today date;
 local_clock time;
begin
 select * into s from public.store_shop_control where id=1;
 if not found then return new; end if;
 local_now:=now() at time zone 'Asia/Kolkata';
 local_today:=local_now::date;
 local_clock:=local_now::time;
 if not s.shop_open then raise exception '%', coalesce(nullif(trim(s.closed_message),''),'Shop abhi band hai.'); end if;
 if s.pause_until is not null and s.pause_until > now() then
   raise exception 'Orders temporarily paused hain. Dobara thodi der baad try karein.';
 end if;
 if s.holiday_start is not null and s.holiday_end is not null and local_today between s.holiday_start and s.holiday_end then
   raise exception '%', coalesce(nullif(trim(s.closed_message),''),'Shop holiday par band hai.');
 end if;
 if s.schedule_enabled and (local_clock < s.opening_time or local_clock >= s.closing_time) then
   raise exception 'Shop abhi open nahi hai. Timing: % se % tak.', to_char(s.opening_time,'HH24:MI'), to_char(s.closing_time,'HH24:MI');
 end if;
 if new.order_type='home_delivery' and not s.delivery_orders_enabled then
   raise exception 'Home delivery filhaal band hai. Store pickup try karein.';
 end if;
 if new.order_type='pickup' and not s.pickup_orders_enabled then
   raise exception 'Store pickup filhaal band hai. Home delivery try karein.';
 end if;
 return new;
end;
$$;
drop trigger if exists trg_enforce_store_shop_control on public.store_orders;
create trigger trg_enforce_store_shop_control
before insert on public.store_orders
for each row execute function public.enforce_store_shop_control_before_order();
