-- ============================================================================
-- Oasis Clothing — product reviews, ratings and receipt confirmation
-- ============================================================================
-- Reviewed first as a proposal in supabase/proposed/, then promoted into the
-- migration run as 20261203000100. Apply it with `supabase link --project-ref
-- wmqyhtncfrwbetdhhzsb` followed by `supabase db push`, or paste this file
-- into the Supabase SQL Editor. Until it is applied, the live project has no
-- review store, so the storefront and account panel show no review controls.
-- ============================================================================
--
-- WHY THIS IS NEEDED
--
-- 1) There is no review store. The live project has no reviews, ratings or
--    testimonials table (PostgREST answers PGRST205 for each of them), so the
--    storefront cannot show real customer notes or real star ratings. This
--    adds the missing table instead of inventing reviews in the browser.
--
-- 2) Receipt is not recorded. public.orders.status is set by staff through
--    set_order_status() and means "fulfilment finished"; nothing records that
--    the customer actually received the parcel. Reviews therefore need an
--    explicit customer confirmation, so orders gains a nullable received_at
--    that only the buyer can set, through confirm_order_receipt().
--
-- 3) Reviews must be tied to a purchased item. One row per order line, with the
--    order, the product and the buyer stored on it; a unique index on
--    order_item_id makes a duplicate review impossible even on a retry.
--
-- REVISION 2026-12-01a (first review feedback)
--   * Review history is protected. Every foreign key on product_reviews is now
--     ON DELETE RESTRICT (organizations: NO ACTION, the default), so deleting a
--     product, order, order line, customer profile or organization that a
--     review points at is refused instead of silently erasing the review.
--     Product archiving (an UPDATE of archived_at) and every normal order
--     operation are unaffected.
--   * The public views are scoped to public.default_org(), exactly like
--     public.products_public, so this storefront publishes only Oasis Clothing
--     reviews and ratings, never another organization's.
--
-- REVISION 2026-12-03 (archived products and organization consistency)
--   * product_reviews_public and product_ratings_public now inner-join
--     public.products on `p.id = r.product_id and p.org_id = r.org_id`, and
--     add `p.archived_at is null`. A review whose product belongs to another
--     organization can no longer be published under the review's organization,
--     and an archived product exposes neither reviews nor a rating. The review
--     row is never deleted or rewritten by archiving; un-archiving republishes
--     the same preserved row and rating.
--   * no order is marked received: received_at starts NULL for existing rows
--     and is only written by confirm_order_receipt(), which the buyer calls.
--
-- REVISION 2026-12-01b (second review feedback — five findings)
--   1. order_items.name VERIFIED. 0001 creates public.order_items with
--      `name text not null` (the purchase-time snapshot of the product name);
--      there is no product_name or title column on that table, so
--      submit_product_review() stores v_item.name exactly as intended. The
--      harness now asserts the column exists, is a NOT NULL text column, and is
--      the one the stored review copies, so a future rename breaks the test
--      instead of the RPC.
--   2. ORGANIZATION CONSISTENCY. submit_product_review() now loads the product
--      and refuses when products.org_id is not the order's org_id. Without
--      that check an order line could carry another store's product and the
--      review would be filed under the order's organization even though that
--      organization never sold the piece. products.org_id is NOT NULL (0001),
--      order_items.product_id is ON DELETE SET NULL, so a non-null id is a live
--      product; both facts are checked below.
--   3. ROW LOCK. The order row is read with SELECT ... FOR UPDATE, which is the
--      same lock confirm_order_receipt() takes and the same row-lock an UPDATE
--      from set_order_status() takes. A concurrent status change, receipt
--      confirmation or second review submission therefore serialises behind
--      this transaction instead of being observed halfway: the Completed,
--      received and not-yet-reviewed checks are made against a row that cannot
--      change until commit. Both functions lock orders first, so the lock order
--      is consistent and cannot deadlock.
--   4. TARGETED FOREIGN-KEY REPLACEMENT. The previous draft dropped every
--      foreign key on the table in a loop. It now drops only the five
--      constraints this migration owns, each by its exact name
--      (DROP CONSTRAINT IF EXISTS), and re-adds exactly those five. A key added
--      by someone else is never touched: the verification block after the
--      re-add raises a readable error if the table still carries a foreign key
--      this file does not manage, so a table created under older, differently
--      named keys fails loudly here instead of ending up with two competing
--      delete rules.
--   5. SCHEMA COMPATIBILITY. Re-checked against 0001–0003: every column this
--      file reads exists with the type used (products.org_id uuid NOT NULL,
--      products.name, order_items.name/size/color, orders.org_id,
--      orders.received_at added here, profiles.full_name), default_org() comes
--      from 0002, and orders_guard() from 0002 still permits the received_at
--      write (see the section below). The unqualified column grants added here
--      are additive to 0003's column-level SELECT on public.orders.
--
-- WHAT IT CHANGES
--   * orders: adds the nullable column received_at (no existing row or column
--     is modified, no status is changed)
--   * adds public.product_reviews (one row per reviewed order line)
--   * adds public.product_reviews_public and public.product_ratings_public:
--     owner-privileged views, filtered to the default organization, that expose
--     only publishable review columns, so customer ids, order ids and emails
--     never reach the browser. Both inner-join public.products on id AND
--     org_id, so a review is never published under an organization that does
--     not own the product, and both omit rows for archived products
--     (archived_at is not null). The review rows themselves are kept: archiving
--     only hides them, un-archiving republishes them.
--   * adds public.confirm_order_receipt(bigint) and
--     public.submit_product_review(bigint, integer, text), both SECURITY
--     DEFINER with a fixed search_path and every rule checked in the database
--   * grants: signed-in customers may read their own reviews and execute the
--     two functions; anon may read the two public views and nothing else
--
-- HOW THE FOREIGN KEYS BEHAVE
--   * product_reviews_product_fk    ON DELETE RESTRICT — deleting a product
--     that has reviews is refused. Archive the product instead
--     (update products set archived_at = now()); the review survives and the
--     product simply leaves products_public, so its rating is no longer shown.
--   * product_reviews_order_fk      ON DELETE RESTRICT — deleting an order that
--     has reviews is refused.
--   * product_reviews_order_item_fk ON DELETE RESTRICT — deleting a reviewed
--     order line is refused (also blocks the order_items cascade when an order
--     is deleted).
--   * product_reviews_customer_fk   ON DELETE RESTRICT — deleting a profile that
--     has written reviews is refused. Because profiles.id cascades from
--     auth.users, deleting that auth user is refused too, until the reviews are
--     deliberately removed or anonymised by the owner.
--   * product_reviews_org_fk        NO ACTION — deleting an organization that
--     has reviews is refused.
--   No FK uses CASCADE, SET NULL or SET DEFAULT, so no row in this table can be
--   removed or orphaned by deleting another record.
--
-- THE ORDERS TRIGGER, VERIFIED
--   public.orders_guard() (0002) is a BEFORE UPDATE row trigger on
--   public.orders. Unless the transaction-local oasis.order_write flag is 'on'
--   (only place_order() sets it, for the single update that writes its own
--   totals), it raises when any of these columns changes: customer_id,
--   customer_name, customer_email, phone, address, total_amount, items,
--   payment_method, org_id, order_number.
--   orders.received_at is intentionally NOT in that list, so the UPDATE in
--   confirm_order_receipt() — which writes received_at and nothing else —
--   passes the trigger without setting any flag and without weakening the
--   protections above. SECURITY DEFINER is not what makes it pass: the trigger
--   runs for that UPDATE like for any other, and it is the column list that
--   decides. orders.status is not in the list either, because
--   set_order_status() has to change it; it stays closed to the browser anyway,
--   since authenticated holds no INSERT/UPDATE/DELETE grant on public.orders
--   (0003, section 7) and set_order_status() is manager-only.
--   A SELECT ... FOR UPDATE on public.orders does not fire this trigger at all
--   (it is a BEFORE UPDATE row trigger, and no row is updated), so the lock
--   added in submit_product_review() cannot trip it.
--   supabase/tests/product_reviews_harness.mjs proves all of this against the
--   real 0002 trigger: a buyer's confirmation writes received_at only, a buyer
--   cannot confirm another customer's order, protected columns are refused at
--   the privilege layer and by the trigger, and a repeat is a no-op.
--
-- WHAT IT DOES NOT TOUCH
--   * no product, order, order item, profile or inventory row is deleted or
--     rewritten, and no product price, size or stock is changed
--   * set_order_status(), place_order() and track_order() are unchanged
--   * products_public keeps its nine columns
--   * no existing RLS policy is dropped or weakened
--   * review rows are never editable or deletable from the browser: there is
--     no INSERT, UPDATE or DELETE grant on the table
--   * no foreign key outside the five named review keys is dropped, added or
--     altered
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Customer confirmation of receipt.
--    Nullable on purpose: every existing order keeps its current meaning
--    ("received_at unknown") until its buyer confirms.
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists received_at timestamptz;

comment on column public.orders.received_at is
  'Set by the buyer through confirm_order_receipt() once a Completed order has arrived. Unknown (NULL) for every order placed before this column existed.';

-- The browser reads its own order history with an explicit column list; the
-- column-level SELECT grant from 0003 has to cover the new column too. A column
-- grant is additive, so the existing columns granted in 0003 stay granted.
grant select (received_at) on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 2. product_reviews: one review per order line.
--    product_name and author_name are snapshots taken at submission time, so
--    the public view never has to join public.profiles (whose rows are
--    private) and a renamed product cannot silently rewrite an old review.
--    product_name is copied from order_items.name (0001: `name text not
--    null`), the line's own purchase-time snapshot.
-- ---------------------------------------------------------------------------
create table if not exists public.product_reviews (
  id            bigint generated by default as identity primary key,
  org_id        uuid not null,
  product_id    bigint not null,
  product_name  text not null,
  customer_id   uuid not null,
  order_id      bigint not null,
  order_item_id bigint not null,
  rating        smallint not null check (rating between 1 and 5),
  body          text check (body is null or char_length(body) <= 2000),
  author_name   text not null default 'A customer',
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2b. Foreign keys: replace exactly five keys, and nothing else.
--
--     Each key is dropped BY NAME and only if it exists, then re-added with the
--     same name. No loop over the catalog, so a foreign key this migration does
--     not own is never dropped, and a re-run converges on the same five keys
--     without accumulating duplicates. Dropping and re-adding a foreign key is
--     metadata-only and touches no row (and the table has no review rows at
--     install time in any case).
--
--     RESTRICT is chosen over NO ACTION for the record keys so the refusal is
--     immediate; the organization key keeps the default NO ACTION. Neither
--     mode is deferrable, so no transaction can postpone the check.
-- ---------------------------------------------------------------------------
alter table public.product_reviews
  drop constraint if exists product_reviews_org_fk,
  drop constraint if exists product_reviews_product_fk,
  drop constraint if exists product_reviews_customer_fk,
  drop constraint if exists product_reviews_order_fk,
  drop constraint if exists product_reviews_order_item_fk;

alter table public.product_reviews
  add constraint product_reviews_org_fk
    foreign key (org_id) references public.organizations (id);

alter table public.product_reviews
  add constraint product_reviews_product_fk
    foreign key (product_id) references public.products (id) on delete restrict;

alter table public.product_reviews
  add constraint product_reviews_customer_fk
    foreign key (customer_id) references public.profiles (id) on delete restrict;

alter table public.product_reviews
  add constraint product_reviews_order_fk
    foreign key (order_id) references public.orders (id) on delete restrict;

alter table public.product_reviews
  add constraint product_reviews_order_item_fk
    foreign key (order_item_id) references public.order_items (id) on delete restrict;

-- Post-condition: exactly the five intended keys exist and nothing else does.
-- A table created under older, differently named keys raises here instead of
-- silently keeping a second, competing delete rule next to the intended one.
do $$
declare
  v_extra   text;
  v_missing text;
begin
  select string_agg(c.conname, ', ' order by c.conname)
    into v_extra
    from pg_constraint c
   where c.conrelid = 'public.product_reviews'::regclass
     and c.contype = 'f'
     and c.conname not in (
       'product_reviews_org_fk',
       'product_reviews_product_fk',
       'product_reviews_customer_fk',
       'product_reviews_order_fk',
       'product_reviews_order_item_fk'
     );

  if v_extra is not null then
    raise exception
      'public.product_reviews still carries foreign key(s) this migration does not manage: %. Drop them (they compete with the RESTRICT keys) and re-run.',
      v_extra;
  end if;

  select string_agg(w.name, ', ')
    into v_missing
    from (values
            ('product_reviews_org_fk'),
            ('product_reviews_product_fk'),
            ('product_reviews_customer_fk'),
            ('product_reviews_order_fk'),
            ('product_reviews_order_item_fk')
         ) as w (name)
   where not exists (
     select 1
       from pg_constraint c
      where c.conrelid = 'public.product_reviews'::regclass
        and c.contype = 'f'
        and c.conname = w.name
   );

  if v_missing is not null then
    raise exception 'public.product_reviews is missing foreign key(s): %', v_missing;
  end if;
end
$$;

comment on constraint product_reviews_product_fk on public.product_reviews is
  'RESTRICT: a product with reviews cannot be deleted. Archive it with products.archived_at instead.';
comment on constraint product_reviews_order_fk on public.product_reviews is
  'RESTRICT: an order with reviews cannot be deleted.';
comment on constraint product_reviews_order_item_fk on public.product_reviews is
  'RESTRICT: a reviewed order line cannot be deleted.';
comment on constraint product_reviews_customer_fk on public.product_reviews is
  'RESTRICT: a customer who has written reviews cannot be deleted.';
comment on constraint product_reviews_org_fk on public.product_reviews is
  'NO ACTION: an organization with reviews cannot be deleted.';

-- The duplicate guard is a constraint, not a UI rule: two tabs, a retry or a
-- direct RPC call all hit this index.
create unique index if not exists product_reviews_order_item_uidx
  on public.product_reviews (order_item_id);

create index if not exists product_reviews_product_idx
  on public.product_reviews (product_id, created_at desc);

create index if not exists product_reviews_customer_idx
  on public.product_reviews (customer_id, created_at desc);

create index if not exists product_reviews_org_idx
  on public.product_reviews (org_id, created_at desc);

comment on table public.product_reviews is
  'One customer review per order line. Written only by submit_product_review(); read by the public views below and by the review author. Protected by RESTRICT foreign keys so review history is never erased by deleting a product, order, order line or customer.';

-- ---------------------------------------------------------------------------
-- 3. Public read surfaces.
--    A plain view is owned by the migration role, which owns the base table,
--    so it reads across RLS and can be granted to anon without exposing the
--    table itself. The column list is the security boundary; the WHERE clause
--    is the organization boundary and mirrors public.products_public.
-- ---------------------------------------------------------------------------
create or replace view public.product_reviews_public as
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
   and p.archived_at is null;

comment on view public.product_reviews_public is
  'Published reviews for this storefront: rating, optional text, the first name captured at submission and the product. Only reviews of the default organization''s own catalogue are published (the review and its product must share org_id), and reviews of archived products (archived_at is not null) are withheld while the row itself is preserved. No customer id, order id, email or organization column.';

create or replace view public.product_ratings_public as
select r.product_id,
       count(*)::integer                as review_count,
       round(avg(r.rating)::numeric, 2) as average_rating
  from public.product_reviews r
  join public.products p
    on p.id = r.product_id
   and p.org_id = r.org_id
 where r.org_id = public.default_org()
   and p.archived_at is null
 group by r.product_id;

comment on view public.product_ratings_public is
  'Per-product review count and average rating for the default organization''s non-archived catalogue only. The review and its product must share org_id. A product with no reviews, or whose reviews belong to an archived product, has no row here, so the storefront never invents a rating.';

revoke all on public.product_reviews_public from public, anon, authenticated;
grant select on public.product_reviews_public to anon, authenticated;

revoke all on public.product_ratings_public from public, anon, authenticated;
grant select on public.product_ratings_public to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. RLS and grants on the table itself.
--    A customer may read the reviews they wrote (the account panel shows the
--    note back to them). Nothing else is granted: no browser write path.
-- ---------------------------------------------------------------------------
alter table public.product_reviews enable row level security;

drop policy if exists product_reviews_select_own on public.product_reviews;
create policy product_reviews_select_own on public.product_reviews
  for select to authenticated
  using (customer_id = auth.uid());

revoke all on public.product_reviews from public, anon, authenticated;
grant select on public.product_reviews to authenticated;

-- The identity sequence must not be reachable either. Guarded so a table that
-- already existed under a different sequence layout cannot abort the file.
do $$
begin
  if to_regclass('public.product_reviews_id_seq') is not null then
    execute 'revoke all on sequence public.product_reviews_id_seq from public, anon, authenticated';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 5. confirm_order_receipt: the buyer marks a completed order as received.
--    Only the buyer, only a Completed order, only once. Idempotent on a retry.
--
--    The UPDATE below writes orders.received_at and nothing else, which is why
--    public.orders_guard() (0002) lets it through: received_at is not one of the
--    columns the guard compares, and no oasis.order_write flag is set here. The
--    trigger still fires and still refuses any other column change, so this
--    function adds no bypass to the order protections.
--
--    The row is locked FOR UPDATE so a concurrent status change or a second
--    confirmation waits for this transaction; the status read and the write
--    below therefore apply to the same row version.
-- ---------------------------------------------------------------------------
create or replace function public.confirm_order_receipt(p_order_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  select * into v_order
    from public.orders o
   where o.id = p_order_id
   for update;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if v_order.customer_id is distinct from auth.uid() then
    raise exception 'Only the customer who placed this order can confirm its receipt';
  end if;

  if v_order.status = 'Cancelled' then
    raise exception 'A cancelled order cannot be confirmed as received';
  end if;

  -- Receipt can only be confirmed after fulfilment is finished. A pending or
  -- processing order is not in the customer's hands yet.
  if v_order.status is distinct from 'Completed' then
    raise exception 'This order is still %. Receipt can be confirmed once the order is completed.',
      lower(coalesce(v_order.status, 'pending'));
  end if;

  if v_order.received_at is not null then
    return jsonb_build_object(
      'order_id',    v_order.id,
      'received_at', v_order.received_at,
      'unchanged',   true
    );
  end if;

  update public.orders
     set received_at = now()
   where id = v_order.id
  returning * into v_order;

  return jsonb_build_object(
    'order_id',    v_order.id,
    'received_at', v_order.received_at,
    'unchanged',   false
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. submit_product_review: the only write path into product_reviews.
--
--    Everything the brief requires is enforced here, in one transaction:
--      * signed-in customer only
--      * the order line must belong to an order that customer placed
--      * the order must be Completed (never pending, processing or cancelled)
--      * the customer must have confirmed receipt
--      * the product must belong to the same organization as the order
--      * rating 1..5, optional text up to 2000 characters
--      * one review per order line (unique index + friendly message)
--      * the review is stored under the order's own organization
--
--    Order of operations, and why it matters:
--      1. the order line is read (no lock);
--      2. the order row is read FOR UPDATE. This is the lock
--         confirm_order_receipt() takes and the row lock an UPDATE from
--         set_order_status() takes, so a concurrent status change, receipt
--         confirmation or competing submission serialises here instead of
--         being seen halfway through. Locking orders first in both functions
--         keeps the lock order identical, so they cannot deadlock;
--      3. ownership, status, receipt, organization and duplicate checks run
--         against the locked row version, which cannot change until commit;
--      4. the insert takes FOR KEY SHARE locks on the rows its foreign keys
--         point at (already covered for orders by step 2).
-- ---------------------------------------------------------------------------
create or replace function public.submit_product_review(
  p_order_item_id bigint,
  p_rating        integer,
  p_body          text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_item    public.order_items%rowtype;
  v_order   public.orders%rowtype;
  v_product public.products%rowtype;
  v_body    text := nullif(btrim(coalesce(p_body, '')), '');
  v_name    text;
  v_review  public.product_reviews%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_item_id is null then
    raise exception 'An order item is required';
  end if;

  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'Choose a rating from 1 to 5 stars';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'Please keep your review under 2000 characters';
  end if;

  select * into v_item
    from public.order_items oi
   where oi.id = p_order_item_id;

  if not found then
    raise exception 'That order item could not be found';
  end if;

  -- order_items.product_id is ON DELETE SET NULL (0001), so a NULL here means
  -- the product was removed from the catalogue.
  if v_item.product_id is null then
    raise exception 'This piece is no longer available to review';
  end if;

  -- Lock the order for the rest of this transaction. Every check below reads
  -- this locked version, and a concurrent status change cannot commit between
  -- the checks and the insert.
  select * into v_order
    from public.orders o
   where o.id = v_item.order_id
   for update;

  if not found then
    raise exception 'That order item could not be found';
  end if;

  -- Ownership first, so a stranger learns nothing beyond "not yours".
  if v_order.customer_id is distinct from auth.uid() then
    raise exception 'You can only review pieces from your own orders';
  end if;

  if v_order.status = 'Cancelled' then
    raise exception 'Pieces from a cancelled order cannot be reviewed';
  end if;

  if v_order.status is distinct from 'Completed' then
    raise exception 'You can review this piece once your order is completed';
  end if;

  if v_order.received_at is null then
    raise exception 'Confirm that you received this order before reviewing it';
  end if;

  if v_order.org_id is null then
    raise exception 'This order is not linked to the store yet';
  end if;

  -- The product on the line must be sold by the organization that fulfilled the
  -- order. order_items.product_id is ON DELETE SET NULL and products.org_id is
  -- NOT NULL (0001), so this row is the live product; without this check a line
  -- pointing at another store's catalogue would publish its review under this
  -- order's organization.
  select * into v_product
    from public.products p
   where p.id = v_item.product_id;

  if not found then
    raise exception 'This piece is no longer available to review';
  end if;

  if v_product.org_id is distinct from v_order.org_id then
    raise exception 'This piece is not sold by the store that fulfilled this order';
  end if;

  if exists (
    select 1 from public.product_reviews r where r.order_item_id = v_item.id
  ) then
    raise exception 'You have already reviewed this piece';
  end if;

  -- A first name only, with no email: this is what appears in public.
  select coalesce(nullif(btrim(p.full_name), ''), 'A customer')
    into v_name
    from public.profiles p
   where p.id = auth.uid();

  v_name := split_part(coalesce(v_name, 'A customer'), ' ', 1);

  -- order_items.name is the purchase-time snapshot of the product name
  -- (0001: `name text not null`); it is what the review keeps.
  insert into public.product_reviews (
    org_id, product_id, product_name, customer_id, order_id, order_item_id,
    rating, body, author_name
  )
  values (
    v_order.org_id, v_item.product_id, v_item.name, v_order.customer_id,
    v_order.id, v_item.id, p_rating, v_body, v_name
  )
  returning * into v_review;

  return jsonb_build_object(
    'review_id',    v_review.id,
    'product_id',   v_review.product_id,
    'product_name', v_review.product_name,
    'rating',       v_review.rating,
    'body',         v_review.body,
    'author_name',  v_review.author_name,
    'created_at',   v_review.created_at
  );
exception
  when unique_violation then
    -- A second concurrent call lost the race on the unique index; report the
    -- same message the exists() check above gives.
    raise exception 'You have already reviewed this piece';
end;
$$;

revoke all on function public.confirm_order_receipt(bigint)
  from public, anon, authenticated;
grant execute on function public.confirm_order_receipt(bigint)
  to authenticated;

revoke all on function public.submit_product_review(bigint, integer, text)
  from public, anon, authenticated;
grant execute on function public.submit_product_review(bigint, integer, text)
  to authenticated;

commit;
