-- ============================================================================
-- Oasis Clothing — one SKU per organization (active products)
-- ============================================================================
-- Not applied live by the assistant. Apply after reviewing the pre-check
-- result: if this file aborts, it names every duplicate and changes nothing.
--
-- WHY
--   The product form accepted any SKU, so two active products could share a
--   code. A SKU is how staff identify a piece on the floor and in deliveries;
--   duplicates make stock, pricing and supplier conversations ambiguous. The
--   rule belongs in the database, not only in the form, because two tabs or a
--   direct API call can both pass a client-side check.
--
-- SCOPE
--   * unique on (org_id, lower(btrim(sku))) so "top-blk" and " TOP-BLK " clash
--   * only for active rows: an archived product releases its SKU, and archiving
--     never fails because of this index
--   * NULL and blank SKUs are still allowed and are not compared
--   * no row is modified or deleted; the pre-check aborts instead
-- ============================================================================

begin;

do $$
declare
  v_dupes text;
begin
  select string_agg(
           format('sku %L used %s times in organization %s', d.sku, d.n, d.org_id),
           '; ' order by d.sku
         )
    into v_dupes
    from (
      select org_id,
             lower(btrim(sku)) as sku,
             count(*)          as n
        from public.products
       where sku is not null
         and btrim(sku) <> ''
         and archived_at is null
       group by org_id, lower(btrim(sku))
      having count(*) > 1
    ) d;

  if v_dupes is not null then
    raise exception
      'Cannot enforce unique product SKUs yet: %. Give each active product its own SKU (or archive the duplicate) and re-run. No row was changed.',
      v_dupes;
  end if;
end
$$;

create unique index if not exists products_org_sku_uidx
  on public.products (org_id, lower(btrim(sku)))
  where sku is not null
    and btrim(sku) <> ''
    and archived_at is null;

commit;
