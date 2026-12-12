-- Shared, atomic per-IP rate limiting for the public customer photo-search endpoint.
create table if not exists public.store_photo_search_rate_limits (
  ip_hash text primary key check (ip_hash ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0),
  updated_at timestamptz not null default now()
);
alter table public.store_photo_search_rate_limits enable row level security;
revoke all on table public.store_photo_search_rate_limits from public, anon, authenticated;
grant all on table public.store_photo_search_rate_limits to service_role;

create or replace function public.consume_store_photo_search_rate_limit(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer;
  v_window timestamptz := date_trunc('minute', now());
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid rate-limit key';
  end if;

  insert into public.store_photo_search_rate_limits(ip_hash, window_started_at, request_count, updated_at)
  values (p_ip_hash, v_window, 1, now())
  on conflict (ip_hash) do update
    set window_started_at = case
          when public.store_photo_search_rate_limits.window_started_at < v_window then v_window
          else public.store_photo_search_rate_limits.window_started_at
        end,
        request_count = case
          when public.store_photo_search_rate_limits.window_started_at < v_window then 1
          else public.store_photo_search_rate_limits.request_count + 1
        end,
        updated_at = now()
  returning request_count into v_count;

  -- Opportunistic cleanup; IP addresses are never stored, only SHA-256 hashes.
  if right(p_ip_hash, 2) = '00' then
    delete from public.store_photo_search_rate_limits
    where updated_at < now() - interval '2 days';
  end if;

  return v_count <= 6;
end;
$function$;

revoke all on function public.consume_store_photo_search_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_store_photo_search_rate_limit(text) to service_role;
