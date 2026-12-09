-- ============================================================================
-- Oasis Clothing — manager account check (READ ONLY)
--
-- Run in: Supabase Dashboard -> SQL Editor, on the project the app is
--         configured with (the URL in .env.local).
--
-- Reads auth.users, auth.identities, public.profiles and public.organizations
-- for one email address. There is no DDL and no DML here: nothing is created,
-- changed or deleted, so it is safe to run at any time.
--
-- It answers, in one result set:
--   1. Does a Supabase Auth user exist for the email (and is it confirmed,
--      does it have a password, which providers can sign in)?
--   2. Does public.profiles have a row for that same Auth user id?
--   3. What role and organization does that profile carry?
--   4. If sign-in fails, which part of the credential check is the cause.
--
-- Change the email in the `target` CTE if you check a different account.
-- ============================================================================

with target as (
  select lower(btrim('johnkhenecube@gmail.com')) as email
),
au as (
  select u.*
    from auth.users u
    join target t on lower(btrim(u.email)) = t.email
),
au_one as (
  select * from au order by created_at limit 1
),
pr as (
  select p.*
    from public.profiles p
   where p.id in (select id from au)
      or lower(btrim(p.email)) = (select email from target)
),
pr_one as (
  select * from pr where id = (select id from au_one)
),
org as (
  select o.id, o.slug, o.name
    from public.organizations o
   where o.slug = 'oasis-clothing'
)
select 10 as ord,
       'AUTH' as area,
       'Auth users with this email' as item,
       (select count(*)::text from au) as value,
       case
         when (select count(*) from au) = 1 then 'PASS — exactly one account'
         when (select count(*) from au) = 0 then 'FAIL — no account with this email in this project'
         else 'FAIL — more than one account; resolve in Authentication -> Users first'
       end as result

union all
select 11, 'AUTH', 'Auth user id',
       coalesce((select id::text from au_one), '—'),
       case when exists (select 1 from au_one) then 'the id a profile row must carry' else 'no id' end

union all
select 12, 'AUTH', 'Email confirmed at',
       coalesce((select to_char(email_confirmed_at, 'YYYY-MM-DD HH24:MI') from au_one), 'not confirmed'),
       case
         when not exists (select 1 from au_one) then 'no account'
         when (select email_confirmed_at from au_one) is not null then 'PASS'
         else 'password is checked first: a correct password then returns "Email not confirmed"'
       end

union all
select 13, 'AUTH', 'Password set',
       case when (select encrypted_password from au_one) is not null then 'yes' else 'no' end,
       case
         when not exists (select 1 from au_one) then 'no account'
         when (select encrypted_password from au_one) is not null then 'PASS — password sign-in is possible'
         else 'this account has no password (social-only / magic-link sign-up)'
       end

union all
select 14, 'AUTH', 'Sign-in providers',
       coalesce((select string_agg(i.provider, ', ' order by i.provider)
                   from auth.identities i
                  where i.user_id = (select id from au_one)), '—'),
       'email means this account was created by the sign-up form'

union all
select 15, 'AUTH', 'Banned until',
       coalesce((select banned_until::text from au_one), 'not banned'),
       case when (select banned_until from au_one) is null then 'PASS' else 'this account is disabled' end

union all
select 16, 'AUTH', 'Last successful sign-in',
       coalesce((select to_char(last_sign_in_at, 'YYYY-MM-DD HH24:MI') from au_one), 'never'),
       'informational'

union all
select 20, 'PROFILE', 'Profile rows for that Auth user id',
       (select count(*)::text from pr_one),
       case
         when not exists (select 1 from au_one) then 'no account'
         when (select count(*) from pr_one) = 1 then 'PASS — one profile row'
         when (select count(*) from pr_one) = 0 then 'FAIL — sign-in works, but the app fails closed on a missing profile'
         else 'FAIL — unexpected duplicate profile rows'
       end

union all
select 21, 'PROFILE', 'Profile id (must equal the Auth user id)',
       coalesce((select id::text from pr_one), '—'),
       case
         when not exists (select 1 from pr_one) then 'no profile row'
         when (select id from pr_one) = (select id from au_one) then 'PASS — same Auth user id'
         else 'FAIL — ids differ'
       end

union all
select 22, 'PROFILE', 'Profile email',
       coalesce((select email from pr_one), '—'),
       'displayed in the admin header and customer panel'

union all
select 23, 'PROFILE', 'Role',
       coalesce((select role from pr_one), '—'),
       case
         when not exists (select 1 from pr_one) then 'no profile row'
         when (select role from pr_one) = 'manager' then 'PASS — manager access'
         else 'not a manager; the dashboard gate stays closed'
       end

union all
select 24, 'PROFILE', 'Organization',
       coalesce((select o.name from org o), 'organization row missing'),
       case
         when not exists (select 1 from org) then 'FAIL — run the migrations first'
         when (select org_id from pr_one) = (select id from org) then 'PASS'
         when not exists (select 1 from pr_one) then 'no profile row'
         when (select org_id from pr_one) is null then 'FAIL — profile has no organization'
         else 'FAIL — profile belongs to a different organization'
       end

union all
select 25, 'PROFILE', 'Other profiles carrying the same email',
       (select count(*)::text from pr
         where (select id from au_one) is not null
           and id <> (select id from au_one)),
       case
         when (select count(*) from pr where (select id from au_one) is not null and id <> (select id from au_one)) = 0
           then 'PASS — no duplicate profile'
         else 'duplicate profile rows exist; review Authentication -> Users'
       end

union all
select 30, 'DATA', 'Orders attached to this customer account',
       (select count(*)::text
          from public.orders o
         where o.customer_id = (select id from au_one)),
       'informational only — promotion never touches orders or products'

union all
select 90, 'VERDICT', 'Next step',
       case
         when not exists (select 1 from au_one)
           then 'No Auth user exists for this email'
         when exists (select 1 from pr_one)
          and (select role from pr_one) = 'manager'
          and (select org_id from pr_one) = (select id from org)
           then 'Already a manager of Oasis Clothing'
         when exists (select 1 from pr_one)
           then 'Promotion needed'
         else 'Profile row missing'
       end,
       case
         when not exists (select 1 from au_one)
           then 'Create the account once through the storefront sign-up form with this exact email (that is not a duplicate), then run this check again. "Invalid login credentials" is Auth saying no account / no password / wrong password — it is never caused by the role.'
         when exists (select 1 from pr_one)
          and (select role from pr_one) = 'manager'
          and (select org_id from pr_one) = (select id from org)
           then 'Nothing to promote. If sign-in still fails, the cause is the password or confirmation shown above; reset the password from Authentication -> Users, then sign in again.'
         when exists (select 1 from pr_one)
           then 'Run supabase/ops/promote_manager_account.sql in this SQL Editor, then sign out and sign back in.'
         else 'Run supabase/ops/promote_manager_account.sql — it re-creates the missing profile row for the existing Auth user and promotes it.'
       end

order by ord;
