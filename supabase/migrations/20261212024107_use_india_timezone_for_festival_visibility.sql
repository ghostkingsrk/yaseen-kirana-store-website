-- Festival visibility dates follow the store's India business timezone.
drop policy if exists "Public can view active festival campaigns" on public.store_festival_campaigns;
create policy "Public can view active festival campaigns"
on public.store_festival_campaigns for select to anon, authenticated
using (is_active and ((now() at time zone 'Asia/Kolkata')::date between start_date and end_date));

drop policy if exists "Public can view active festival products" on public.store_festival_campaign_products;
create policy "Public can view active festival products"
on public.store_festival_campaign_products for select to anon, authenticated
using (exists(
  select 1 from public.store_festival_campaigns c
  where c.id=campaign_id and c.is_active
    and (now() at time zone 'Asia/Kolkata')::date between c.start_date and c.end_date
));
