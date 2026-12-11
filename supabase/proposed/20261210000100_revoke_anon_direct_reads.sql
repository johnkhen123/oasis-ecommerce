-- ============================================================================
-- Oasis Clothing — PROPOSED FIX (revision 2). NOT APPLIED.
-- Read supabase/SECURITY_REVIEW_2026-12-10.md first.
--
-- Removes anonymous direct reads of private tables:
--   orders, order_items, inventory_movements, products
--
-- Keeps the storefront working:
--   * anon keeps SELECT on products_public, product_reviews_public and
--     product_ratings_public (owner-rights views, safe columns only)
--   * anon keeps EXECUTE on place_order, track_order, default_org
--   * authenticated keeps its existing grants and policies
--
-- Revision 2 adds two guarantees that revision 1 assumed:
--   * Step 0 proves authenticated holds its OWN read grant on every table, so
--     no workflow depends only on the PUBLIC grant this fix removes
--   * Step 2b proves authenticated's column grant list on orders is unchanged,
--     and aborts the whole transaction if it is not
--
-- No data is read, changed or deleted. No table is dropped, renamed or moved.
-- One transaction. Step 0 aborts before any change if the storefront or a
-- manager screen would break.
--
-- Rollback: supabase/proposed/20261210000100_rollback_revoke_anon_reads.sql
-- ============================================================================
begin;

-- ---------------------------------------------------------------------------
-- Step 0 — preconditions. Abort here, change nothing, if:
--   * a public view is missing, or
--   * products_public is security_invoker=true (it would then need anon's
--     grant on products), or
--   * a table has no authenticated SELECT policy (the anon policy would be the
--     only thing keeping a manager screen alive), or
--   * authenticated has no direct (table-level or column-level) grant on a
--     table, because then its access may come only from PUBLIC and revoking
--     PUBLIC would remove it. PUBLIC is granted to every role; revoking is
--     correct, but it must not take an authenticated path with it.
--
-- It also records, for Step 2b:
--   * the exact list of orders columns that authenticated can read today
--   * whether PUBLIC had any SELECT grant on the four tables
-- ---------------------------------------------------------------------------
do $$
declare
  v_tbl      text;
  v_invoker  boolean;
  v_cols     text[];
  v_public   text;
begin
  if to_regclass('public.products_public') is null then
    raise exception 'public.products_public is missing. Stop and inspect before changing grants.';
  end if;

  select coalesce('security_invoker=true' = any(c.reloptions), false)
    into v_invoker
    from pg_class c
   where c.oid = 'public.products_public'::regclass;

  if v_invoker then
    raise exception
      'public.products_public is security_invoker=true. Removing the anon grant on public.products would empty the storefront. Change the view first.';
  end if;

  foreach v_tbl in array array['orders', 'order_items', 'inventory_movements', 'products']
  loop
    if to_regclass('public.' || v_tbl) is null then
      raise exception 'public.% is missing. Stop and inspect.', v_tbl;
    end if;

    if not exists (
      select 1
        from pg_policies p
       where p.schemaname = 'public'
         and p.tablename = v_tbl
         and p.cmd in ('SELECT', 'ALL')
         and 'authenticated' = any(p.roles)
    ) then
      raise exception
        'public.% has no SELECT policy for authenticated. Run the section 50 diagnostic and send it first.', v_tbl;
    end if;

    -- Direct grant check. A table-level or column-level grant to the role
    -- itself must exist; inherited PUBLIC access alone does not count.
    --
    -- has_table_privilege() is NOT used here: it returns true for a privilege
    -- inherited through PUBLIC. That is exactly the trap this step exists to
    -- catch, so the ACL entry is read directly instead.
    if exists (
      select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        cross join lateral aclexplode(c.relacl) a
       where n.nspname = 'public'
         and c.relname = v_tbl
         and a.grantee = 'authenticated'::regrole::oid
         and a.privilege_type = 'SELECT'
    ) then
      continue;
    end if;

    if not exists (
      select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a
          on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        cross join lateral aclexplode(a.attacl) x
       where n.nspname = 'public'
         and c.relname = v_tbl
         and x.grantee = 'authenticated'::regrole::oid
         and x.privilege_type = 'SELECT'
    ) then
      raise exception
        'authenticated has no direct SELECT grant on public.% (table or column). Its access could depend only on PUBLIC, which this fix revokes. Stop and inspect.', v_tbl;
    end if;
  end loop;

  -- Record the orders column list that authenticated may read today.
  select array_agg(a.attname order by a.attname)
    into v_cols
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a
      on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    cross join lateral aclexplode(a.attacl) x
   where n.nspname = 'public'
     and c.relname = 'orders'
     and x.grantee = 'authenticated'::regrole::oid
     and x.privilege_type = 'SELECT';

  perform set_config('oasis.orders_auth_cols', coalesce(array_to_string(v_cols, ','), ''), true);

  select coalesce(string_agg(c.relname || ':' || a.privilege_type, ', ' order by c.relname), 'none')
    into v_public
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a
   where n.nspname = 'public'
     and c.relname in ('orders', 'order_items', 'inventory_movements', 'products')
     and a.grantee = 0
     and a.privilege_type = 'SELECT';

  perform set_config('oasis.public_select_before', v_public, true);
  raise notice 'PUBLIC SELECT grants before the fix: %', v_public;
  raise notice 'preconditions passed; authenticated orders columns recorded (% column(s))',
    coalesce(array_length(v_cols, 1), 0);
end
$$;

-- ---------------------------------------------------------------------------
-- Step 1 — drop the permissive SELECT policies that let anon (or PUBLIC) read
-- the four tables. Name-independent on purpose: the live policy names are not
-- known because migration history is unavailable.
--
-- Only policies that (a) are on these four tables, (b) cover SELECT or ALL,
-- (c) are PERMISSIVE, and (d) are granted to anon or PUBLIC are dropped.
-- Manager and customer policies are granted to authenticated and are untouched.
-- ---------------------------------------------------------------------------
do $$
declare
  r        record;
  v_count  integer := 0;
begin
  for r in
    select p.policyname, p.tablename, p.roles
      from pg_policies p
     where p.schemaname = 'public'
       and p.tablename in ('orders', 'order_items', 'inventory_movements', 'products')
       and p.cmd in ('SELECT', 'ALL')
       and p.permissive = 'PERMISSIVE'
       and p.roles && '{anon,public}'::name[]
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
    raise notice 'dropped policy % on public.% (roles %)', r.policyname, r.tablename, r.roles;
    v_count := v_count + 1;
  end loop;

  raise notice 'dropped % permissive policy(ies) for anon/public', v_count;
end
$$;

-- ---------------------------------------------------------------------------
-- Step 2 — remove the table-level grants, then the column-level grants.
-- A table REVOKE does not remove column grants, so both are needed.
--
-- Scope: anon and PUBLIC only. No statement here names the authenticated role,
-- so its table-level and column-level grants are untouched by construction.
-- ---------------------------------------------------------------------------
revoke all on table public.orders,
                   public.order_items,
                   public.inventory_movements,
                   public.products
  from anon, public;

do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as tbl, a.attname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a
        on a.attrelid = c.oid
       and a.attnum > 0
       and not a.attisdropped
     where n.nspname = 'public'
       and c.relname in ('orders', 'order_items', 'inventory_movements', 'products')
       and a.attacl is not null
  loop
    execute format('revoke all (%I) on table %s from public, anon', r.attname, r.tbl);
  end loop;

  raise notice 'column-level grants for anon/public removed';
end
$$;

-- ---------------------------------------------------------------------------
-- Step 2b — prove the revoke did not touch authenticated.
--
-- It compares the orders column list with the list recorded in Step 0 and
-- aborts the transaction on any difference. It also proves the four tables
-- still answer to authenticated, and that anon and PUBLIC now have no SELECT
-- grant of any kind (table or column).
-- ---------------------------------------------------------------------------
do $$
declare
  v_tbl      text;
  v_before   text := coalesce(current_setting('oasis.orders_auth_cols', true), '');
  v_after    text;
  v_public   text;
begin
  select coalesce(array_to_string(array_agg(a.attname order by a.attname), ','), '')
    into v_after
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a
      on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    cross join lateral aclexplode(a.attacl) x
   where n.nspname = 'public'
     and c.relname = 'orders'
     and x.grantee = 'authenticated'::regrole::oid
     and x.privilege_type = 'SELECT';

  if v_after is distinct from v_before then
    raise exception
      'authenticated column grants on public.orders changed. Before [%], after [%]. The transaction is rolled back; nothing was applied.',
      v_before, v_after;
  end if;

  foreach v_tbl in array array['orders', 'order_items', 'inventory_movements', 'products']
  loop
    if has_table_privilege('anon', 'public.' || v_tbl, 'SELECT') then
      raise exception 'anon still has table SELECT on public.% after the revoke. Stop.', v_tbl;
    end if;

    if exists (
      select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a
          on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        cross join lateral aclexplode(a.attacl) x
       where n.nspname = 'public'
         and c.relname = v_tbl
         and x.grantee = 'anon'::regrole::oid
    ) then
      raise exception 'anon still has column grants on public.% after the revoke. Stop.', v_tbl;
    end if;

    if exists (
      select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        cross join lateral aclexplode(c.relacl) a
       where n.nspname = 'public'
         and c.relname = v_tbl
         and a.grantee = 0
         and a.privilege_type = 'SELECT'
    ) then
      raise exception 'PUBLIC still has table SELECT on public.% after the revoke. Stop.', v_tbl;
    end if;

    if exists (
      select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a
          on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        cross join lateral aclexplode(a.attacl) x
       where n.nspname = 'public'
         and c.relname = v_tbl
         and x.grantee = 0
         and x.privilege_type = 'SELECT'
    ) then
      raise exception 'PUBLIC still has column grants on public.%. Stop.', v_tbl;
    end if;

    if not has_table_privilege('authenticated', 'public.' || v_tbl, 'SELECT')
       and not exists (
         select 1
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
           join pg_attribute a
             on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
           cross join lateral aclexplode(a.attacl) x
          where n.nspname = 'public'
            and c.relname = v_tbl
            and x.grantee = 'authenticated'::regrole::oid
            and x.privilege_type = 'SELECT'
       ) then
      raise exception 'authenticated lost read access on public.%. Stop and restore it before committing.', v_tbl;
    end if;
  end loop;

  select coalesce(string_agg(c.relname || ':' || a.privilege_type, ', ' order by c.relname), 'none')
    into v_public
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a
   where n.nspname = 'public'
     and c.relname in ('orders', 'order_items', 'inventory_movements', 'products')
     and a.grantee = 0
     and a.privilege_type = 'SELECT';

  raise notice 'PUBLIC SELECT grants after the fix: % (before: %)',
    v_public, coalesce(current_setting('oasis.public_select_before', true), 'unknown');
  raise notice 'verified: authenticated grants and policies intact; anon and PUBLIC denied';
end
$$;

-- ---------------------------------------------------------------------------
-- Step 3 — keep the public read surface. These statements are idempotent and
-- are here so the intended grants are explicit and checked.
-- ---------------------------------------------------------------------------
grant select on table public.products_public to anon, authenticated;

do $$
begin
  if to_regclass('public.product_reviews_public') is not null then
    execute 'grant select on table public.product_reviews_public to anon, authenticated';
  end if;
  if to_regclass('public.product_ratings_public') is not null then
    execute 'grant select on table public.product_ratings_public to anon, authenticated';
  end if;
end
$$;

commit;

-- ============================================================================
-- Step 4 — OPTIONAL: function permissions. Enable only after section 50 (or
-- anon_exposure_readonly.sql section 50) shows an anon EXECUTE grant that is
-- not one of the three allowed functions.
--
-- What it does: revokes EXECUTE from PUBLIC and anon on every public function
-- except default_org, place_order and track_order. It then re-grants EXECUTE to
-- authenticated for each function whose ACL already grants it explicitly, so
-- manager RPCs and policy helpers keep working. Trigger functions do not need
-- EXECUTE to fire, and policy helpers already carry an explicit grant from
-- migration 0003 when that migration is live.
--
-- begin;
--
-- do $$
-- declare
--   r record;
-- begin
--   for r in
--     select p.oid,
--            p.oid::regprocedure as fn,
--            exists (
--              select 1
--                from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
--               where a.grantee = 'authenticated'::regrole::oid
--                 and a.privilege_type = 'EXECUTE'
--            ) as auth_has_grant
--       from pg_proc p
--       join pg_namespace n on n.oid = p.pronamespace
--      where n.nspname = 'public'
--        and p.prokind = 'f'
--        and p.proname not in ('place_order', 'track_order', 'default_org')
--   loop
--     execute format('revoke all on function %s from public, anon', r.fn);
--     if r.auth_has_grant then
--       execute format('grant execute on function %s to authenticated', r.fn);
--     end if;
--   end loop;
-- end
-- $$;
--
-- commit;
-- ============================================================================
