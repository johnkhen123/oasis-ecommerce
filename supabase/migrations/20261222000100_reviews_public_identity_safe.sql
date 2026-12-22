-- ============================================================================
-- Oasis Clothing — "Notes from our customers" must read the same rows for
-- every visitor: anonymous, the review author, and any other signed-in customer
-- ============================================================================
--
-- THE BUG
--   public.product_reviews_public joins public.products, and SELECT on
--   public.products is manager-only (products_manager_select). A view runs with
--   the caller's rights when it carries security_invoker=true. In that case a
--   plain signed-in customer cannot read the joined product row, so the join
--   drops every review and the storefront section shows empty. Anonymous
--   visitors and a manager account are not filtered the same way, which is why
--   the section looked fine for the author and in Incognito.
--
-- THE FIX
--   1. Both public review views are set to owner rights on purpose. The column
--      list and the WHERE clause are the security boundary, exactly like
--      public.products_public. No caller identity changes the result.
--   2. public.recent_product_reviews() is a SECURITY DEFINER read of the same
--      rows, so the storefront section still works even if a view is later
--      rebuilt with the wrong option from the dashboard editor.
--
-- Nothing is dropped, renamed or deleted. No row is read or changed. The views
-- keep their columns, their organization filter and their archived-product
-- filter. Only managers still see public.products itself, so cost_price stays
-- private.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Owner-rights views. The dashboard "Create view" path and a "Definition →
--    Open in SQL Editor" round trip can drop or set security_invoker, so this
--    is set here every time the migration runs.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.product_reviews_public') is null
     or to_regclass('public.product_ratings_public') is null then
    raise exception 'public.product_reviews_public or public.product_ratings_public is missing. Apply 20261203000100_product_reviews.sql first.';
  end if;
end
$$;

alter view public.product_reviews_public set (security_invoker = false);
alter view public.product_ratings_public set (security_invoker = false);

comment on view public.product_reviews_public is
  'Published reviews for this storefront. Owner-rights view (security_invoker=false): the column list and the org/archived filters are the boundary, so the result does not depend on who is signed in. SELECT on public.products is manager-only and must not reach this view.';

comment on view public.product_ratings_public is
  'Per-product review count and average for this storefront. Owner-rights view (security_invoker=false) for the same reason: a signed-in customer must see every published rating, not only their own.';

-- ---------------------------------------------------------------------------
-- 2. Identity-safe read used by the "Notes from our customers" section.
--    SECURITY DEFINER + a fixed search_path: it reads public.products as the
--    owner, so no caller policy can narrow the published set.
-- ---------------------------------------------------------------------------
create or replace function public.recent_product_reviews(p_limit integer default 6)
returns table (
  id           bigint,
  product_id   bigint,
  product_name text,
  rating       smallint,
  body         text,
  author_name  text,
  created_at   timestamptz
)
language sql
security definer
set search_path = pg_catalog, public, pg_temp
stable
as $$
  select r.id,
         r.product_id,
         r.product_name,
         r.rating,
         r.body,
         r.author_name,
         r.created_at
    from public.product_reviews r
    join public.products p
      on p.id = r.product_id
     and p.org_id = r.org_id
   where r.org_id = public.default_org()
     and p.archived_at is null
   order by r.created_at desc
   limit greatest(1, least(coalesce(p_limit, 6), 50));
$$;

comment on function public.recent_product_reviews(integer) is
  'Newest published reviews for the default organization, identical for anon, the review author and any other signed-in customer. Publishes the same columns and filters as public.product_reviews_public.';

revoke all on function public.recent_product_reviews(integer)
  from public, anon, authenticated;
grant execute on function public.recent_product_reviews(integer)
  to anon, authenticated;

commit;
