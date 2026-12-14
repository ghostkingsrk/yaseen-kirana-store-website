-- Add one-level parent/child hierarchy to the existing storefront categories.
-- Existing categories remain top-level (parent_id IS NULL), so current product links
-- and customer storefront behavior continue to work until products are assigned to children.

alter table public.store_categories
  add column if not exists parent_id uuid
  references public.store_categories(id) on delete set null;

create index if not exists store_categories_parent_id_idx
  on public.store_categories(parent_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'store_categories_not_self_parent'
      and conrelid = 'public.store_categories'::regclass
  ) then
    alter table public.store_categories
      add constraint store_categories_not_self_parent
      check (parent_id is null or parent_id <> id);
  end if;
end $$;

create or replace function public.enforce_store_category_hierarchy()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_id is not null then
    if exists (
      select 1 from public.store_categories p
      where p.id = new.parent_id and p.parent_id is not null
    ) then
      raise exception 'Subcategories can only be one level deep';
    end if;
    if exists (
      select 1 from public.store_categories child
      where child.parent_id = new.id and child.id <> new.id
    ) then
      raise exception 'A category with subcategories cannot become a subcategory';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_store_category_hierarchy() from public, anon, authenticated;

drop trigger if exists enforce_store_category_hierarchy on public.store_categories;
create trigger enforce_store_category_hierarchy
before insert or update of parent_id on public.store_categories
for each row execute function public.enforce_store_category_hierarchy();
