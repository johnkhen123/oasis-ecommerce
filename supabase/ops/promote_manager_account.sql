-- ============================================================================
-- Oasis Clothing — promote an EXISTING account to Clothing Manager
--
-- Run in: Supabase Dashboard -> SQL Editor, on the project the app uses.
-- Owner-only by design: public.profiles_guard() pins role/org for every
-- browser session, so a promotion can only be applied by a statement without
-- a JWT (the SQL Editor).
--
-- What it does
--   1. Finds the ONE auth user whose email matches (case/space-insensitive).
--      It never creates an auth user: if the account does not exist the script
--      raises and changes nothing, so no duplicate account can appear.
--   2. Makes sure public.profiles has a row for THAT auth user id (same id).
--      An existing row is kept as-is; nothing is overwritten except role/org.
--   3. Sets role = 'manager' and org_id = the Oasis Clothing organization.
--   4. Verifies the result and rolls the whole block back if it did not persist.
--
-- What it does NOT do
--   * no password change, no account deletion, no email change
--   * no INSERT/UPDATE/DELETE on orders, order_items, products or suppliers
--   * no schema change, no policy change, no trigger change
--   * it is idempotent: running it twice leaves the same manager account
--
-- To promote a different email, change c_email below.
-- ============================================================================

do $$
declare
  c_email   constant text := 'johnkhenecube@gmail.com';
  v_count   integer;
  v_user    uuid;
  v_org     uuid;
  v_orgname text;
  v_role    text;
  v_prorg   uuid;
begin
  -- The guard trigger lets a role change through only when auth.uid() is null.
  if auth.uid() is not null then
    raise exception
      'This session still carries a JWT (auth.uid() = %). Run this script in the Supabase SQL Editor, not from the app.',
      auth.uid();
  end if;

  select count(*), (array_agg(u.id))[1]
    into v_count, v_user
    from auth.users u
   where lower(btrim(u.email)) = lower(btrim(c_email));

  if v_count = 0 then
    raise exception
      'No Supabase Auth user exists for %. Nothing was changed and no account was created. Create the account once with the storefront sign-up form using exactly this email, then run this script again.',
      c_email;
  end if;

  if v_count > 1 then
    raise exception
      '% Auth users share the email %. Nothing was changed. Resolve the duplicate in Authentication -> Users, then run this script again.',
      v_count, c_email;
  end if;

  select o.id, o.name
    into v_org, v_orgname
    from public.organizations o
   where o.slug = 'oasis-clothing';

  if v_org is null then
    raise exception
      'The "oasis-clothing" organization is missing. Apply supabase/migrations before promoting.';
  end if;

  -- Same shape handle_new_user() writes, and only when the row is missing, so
  -- an existing name/phone/address/avatar is preserved untouched.
  insert into public.profiles (id, org_id, email, full_name, role)
  select v_user,
         v_org,
         c_email,
         coalesce(
           nullif(u.raw_user_meta_data ->> 'full_name', ''),
           split_part(c_email, '@', 1)
         ),
         'customer'
    from auth.users u
   where u.id = v_user
  on conflict (id) do nothing;

  update public.profiles p
     set role   = 'manager',
         org_id = v_org
   where p.id = v_user;

  select p.role, p.org_id
    into v_role, v_prorg
    from public.profiles p
   where p.id = v_user;

  if v_role is distinct from 'manager' or v_prorg is distinct from v_org then
    raise exception
      'Promotion did not persist (role = %, org_id = %). Nothing was kept: the block rolled back. Check that public.profiles_guard() is the version from supabase/migrations/20261127000200_functions.sql.',
      coalesce(v_role, 'null'), coalesce(v_prorg::text, 'null');
  end if;

  raise notice 'Promoted % (%) to manager of % (%) — no order, product or supplier row was touched.',
    c_email, v_user, v_orgname, v_org;
end
$$;

-- Visible confirmation for the SQL Editor result grid.
-- Reads only the profile of the promoted account.
select p.id            as auth_user_id,
       p.email,
       p.full_name,
       p.role,
       o.slug          as organization_slug,
       o.name          as organization_name,
       p.created_at,
       p.updated_at
  from public.profiles p
  left join public.organizations o on o.id = p.org_id
 where lower(btrim(p.email)) = lower(btrim('johnkhenecube@gmail.com'));
