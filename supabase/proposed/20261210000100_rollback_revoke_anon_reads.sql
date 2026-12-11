-- ============================================================================
-- Oasis Clothing — REVISED ROLLBACK for
-- supabase/proposed/20261210000100_revoke_anon_direct_reads.sql
--
-- NOT APPLIED. Run only to recover from a problem caused by that fix.
--
-- READ THIS FIRST
-- ---------------
-- The fix deleted the old policies and grants. Nothing in the database records
-- them afterwards. Exact restoration is possible only with the saved output of
-- supabase/diagnostics/capture_anon_grants_before_fix.sql, captured BEFORE the
-- fix ran.
--
-- TWO RESTORE MODES. The end of the run prints which one was used.
--
-- EXACT restoration is possible only by hand, from the snapshot. This file
-- cannot do it, because a recreated policy cannot reproduce the old name, the
-- old condition or the old role list. To reach it:
--   1. run this file with every switch set to match the snapshot,
--   2. paste the captured column grants in step 3,
--   3. compare the result with the snapshot, grant by grant, using
--      supabase/verify/anon_access_restored_verify.sql.
--
-- MINIMUM restoration is what this file does by default, without the snapshot:
--   * one permissive SELECT policy to anon using (true) per table, new name
--   * table-level SELECT to anon per table
--   * PUBLIC policies and PUBLIC grants only if the switches below are set
--
-- The minimum restores READ ACCESS, not the original permission set. It can be
-- broader than the snapshot (for example a table grant where the original was
-- column-level) or narrower (PUBLIC not restored). It does not invent
-- permissions that were never observed.
--
-- The recreated policies have NEW names (anon_restore_<table>,
-- public_restore_<table>). A new name does not reproduce the old name, its old
-- condition, or its old role list. The old name is recorded only in the
-- snapshot output.
--
-- Safe to run only after the fix: step 0 stops if the fix is not applied, and
-- stops if access has already been restored, so this file cannot create a
-- duplicate or conflicting policy on a second run.
-- ============================================================================
begin;

do $$
declare
  v_tables constant text[] := array['orders', 'order_items',
                                   'inventory_movements', 'products'];
  v_tbl   text;
  v_pol   text;

  -- -------------------------------------------------------------------------
  -- SWITCHES. Read them from the saved snapshot, section 10 and 20.
  -- Leave a switch false unless the snapshot shows that row. Do not guess.
  --
  -- c_public_policy      : a permissive SELECT policy granted to PUBLIC
  --                        (roles shows {public}) existed on these tables.
  -- c_public_table_grant : a table-level SELECT grant to PUBLIC existed.
  -- c_anon_column_only   : anon had column grants only, no table-level grant.
  --                        When true, no table grant is made. Paste the
  --                        captured column grants in step 3 instead.
  -- -------------------------------------------------------------------------
  c_public_policy      boolean := false;
  c_public_table_grant boolean := false;
  c_anon_column_only   boolean := false;
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    raise exception 'Role anon does not exist. Wrong database? Stop.';
  end if;

  -- -------------------------------------------------------------------------
  -- Step 0 — preconditions. Stop before any change if:
  --   * a table is missing,
  --   * anon still has table or column SELECT (the fix did not run),
  --   * a permissive anon/PUBLIC SELECT policy already exists (fix not run,
  --     or this rollback already ran).
  -- -------------------------------------------------------------------------
  foreach v_tbl in array v_tables
  loop
    if to_regclass('public.' || v_tbl) is null then
      raise exception 'public.% is missing. Stop and inspect.', v_tbl;
    end if;

    if has_table_privilege('anon', 'public.' || v_tbl, 'SELECT') then
      raise exception
        'anon still has table SELECT on public.%. The fix is not applied, or the state is mixed. Stop.', v_tbl;
    end if;

    if exists (
      select 1
        from information_schema.role_column_grants g
       where g.table_schema = 'public'
         and g.table_name = v_tbl
         and g.grantee = 'anon'
    ) then
      raise exception
        'anon still has column grants on public.%. The fix is not applied, or the state is mixed. Stop.', v_tbl;
    end if;

    if exists (
      select 1
        from pg_policies p
       where p.schemaname = 'public'
         and p.tablename = v_tbl
         and p.cmd in ('SELECT', 'ALL')
         and p.permissive = 'PERMISSIVE'
         and p.roles && '{anon,public}'::name[]
    ) then
      raise exception
        'public.% already has a permissive anon/PUBLIC SELECT policy. The fix is not applied, or this rollback already ran. Stop.', v_tbl;
    end if;
  end loop;

  -- -------------------------------------------------------------------------
  -- Step 1 — recreate the read policies with new, explicit names.
  -- The `not exists` test makes each create safe against a partial state.
  -- -------------------------------------------------------------------------
  foreach v_tbl in array v_tables
  loop
    v_pol := 'anon_restore_' || v_tbl;
    if not exists (
      select 1 from pg_policies p
       where p.schemaname = 'public'
         and p.tablename = v_tbl
         and p.policyname = v_pol
    ) then
      execute format(
        'create policy %I on public.%I for select to anon using (true)',
        v_pol, v_tbl);
      raise notice 'created policy % on public.% (to anon, using true)', v_pol, v_tbl;
    end if;

    if c_public_policy then
      v_pol := 'public_restore_' || v_tbl;
      if not exists (
        select 1 from pg_policies p
         where p.schemaname = 'public'
           and p.tablename = v_tbl
           and p.policyname = v_pol
      ) then
        execute format(
          'create policy %I on public.%I for select to public using (true)',
          v_pol, v_tbl);
        raise notice 'created policy % on public.% (to public, using true)', v_pol, v_tbl;
      end if;
    end if;
  end loop;

  -- -------------------------------------------------------------------------
  -- Step 2 — restore grants, matching the shape the snapshot showed.
  -- -------------------------------------------------------------------------
  if c_anon_column_only then
    raise notice 'anon_column_only = true: table SELECT is NOT granted. Paste the captured column grants in step 3.';
  else
    foreach v_tbl in array v_tables
    loop
      execute format('grant select on table public.%I to anon', v_tbl);
      raise notice 'granted table SELECT on public.% to anon', v_tbl;
    end loop;
  end if;

  if c_public_table_grant then
    foreach v_tbl in array v_tables
    loop
      execute format('grant select on table public.%I to public', v_tbl);
      raise notice 'granted table SELECT on public.% to PUBLIC', v_tbl;
    end loop;
  end if;

  raise notice 'rollback steps 1 and 2 done. Check step 3 and the verification query.';
  raise notice 'restore mode: %',
    case when c_public_policy and c_public_table_grant and not c_anon_column_only
         then 'CLOSER TO SNAPSHOT but NOT EXACT: policy names and conditions are new; compare with the snapshot before you trust it'
         else 'MINIMUM: anon read access only; PUBLIC and/or the original column shape are not fully restored' end;
end
$$;

-- ---------------------------------------------------------------------------
-- Step 3 — OPTIONAL, only when c_anon_column_only = true.
-- Paste the column grants from snapshot section 30, one line per column, e.g.
--
--   grant select (customer_name, customer_email) on public.orders to anon;
--   grant select (unit_price) on public.order_items to anon;
--
-- Do not add a table-level grant instead: that is broader than the original.
-- ---------------------------------------------------------------------------

commit;

-- ============================================================================
-- LIMITATIONS — read before you trust the result
--
-- 1. Without the saved snapshot the rollback restores access, not the exact
--    permissions. The old policy names, conditions and role lists are lost.
-- 2. A recreated policy is `to anon using (true)` unless the PUBLIC switch is
--    set. If the original was `to public`, or used a different condition, the
--    restored state differs.
-- 3. If the original grant was column-level only, a table-level grant gives
--    anon MORE than it had. Set c_anon_column_only = true and use step 3.
-- 4. PUBLIC grants are not restored unless the snapshot shows them and the
--    switches are set. Guessing here would re-expose data to every role.
-- 5. This rollback does not touch functions. If the fix's optional step 4 ran,
--    restore its grants by hand from snapshot section 40.
-- 6. This rollback does not touch the three public views. The fix never changed
--    them.
-- 7. Re-running this file stops at step 0 by design. It does not create a
--    second policy.
-- 8. A rollback re-opens the exposure. Run it only while recovering, then
--    re-apply the fix.
-- ============================================================================
