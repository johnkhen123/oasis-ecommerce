-- ============================================================================
-- Oasis Clothing — 0005 column defaults
--
-- Lets the UI insert products/suppliers/orders without ever sending an
-- organization id, so the RLS "row belongs to my org" checks cannot be dodged
-- by a client that sends a different id.
--
-- Correction: default_org() now lives in 0002, because 0003 grants EXECUTE on
-- it and a grant cannot reference a function that does not exist yet.
-- ============================================================================
begin;

alter table public.products  alter column org_id set default public.default_org();
alter table public.suppliers alter column org_id set default public.default_org();
alter table public.orders    alter column org_id set default public.default_org();

commit;
