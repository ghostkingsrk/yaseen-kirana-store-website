
create or replace function public.search_store_products(p_query text, p_limit integer default 20)
returns table (
  id uuid,
  category_id uuid,
  name_en text,
  name_hi text,
  slug text,
  description_hi text,
  search_keywords text[],
  price numeric,
  mrp numeric,
  unit text,
  image_url text,
  stock_qty integer,
  is_featured boolean
)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $function$
  with q as (
    select lower(trim(coalesce(p_query, ''))) as term
  )
  select
    p.id,
    p.category_id,
    p.name_en,
    p.name_hi,
    p.slug,
    p.description_hi,
    p.search_keywords,
    p.price,
    p.mrp,
    p.unit,
    p.image_url,
    p.stock_qty,
    p.is_featured
  from public.store_products p
  cross join q
  where p.is_available = true
    and (
      q.term = ''
      or lower(coalesce(p.name_en, '')) like '%' || q.term || '%'
      or lower(coalesce(p.name_hi, '')) like '%' || q.term || '%'
      or lower(coalesce(p.description_hi, '')) like '%' || q.term || '%'
      or exists (
        select 1
        from unnest(coalesce(p.search_keywords, array[]::text[])) as keyword
        where lower(keyword) like '%' || q.term || '%'
      )
      or exists (
        select 1
        from public.store_categories c
        where c.id = p.category_id
          and c.is_active = true
          and (
            lower(coalesce(c.name_en, '')) like '%' || q.term || '%'
            or lower(coalesce(c.name_hi, '')) like '%' || q.term || '%'
          )
      )
    )
  order by
    case
      when q.term <> '' and lower(coalesce(p.name_en, '')) = q.term then 0
      when q.term <> '' and lower(coalesce(p.name_hi, '')) = q.term then 0
      when q.term <> '' and lower(coalesce(p.name_en, '')) like q.term || '%' then 1
      when q.term <> '' and lower(coalesce(p.name_hi, '')) like q.term || '%' then 1
      else 2
    end,
    p.is_featured desc,
    p.sort_order asc,
    p.name_en asc
  limit greatest(1, least(coalesce(p_limit, 20), 50));
$function$;

comment on function public.search_store_products(text, integer)
is 'Public live product search across English/Hindi names, Hindi descriptions, keywords, and active category names.';

revoke all on function public.search_store_products(text, integer) from public;
grant execute on function public.search_store_products(text, integer) to anon, authenticated, service_role;
