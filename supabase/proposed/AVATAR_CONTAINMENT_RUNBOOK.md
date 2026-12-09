# Avatar containment — owner approval package

**Status: PROPOSAL ONLY. Nothing here has been run.** No live SQL was executed, no bucket
flag or policy was changed, no object was uploaded, overwritten, moved or deleted, no profile
row was changed, and no migration was applied. The only live requests in this pass were
unauthenticated `HEAD`s and one unauthenticated list request that the gateway rejected before
policy evaluation.

Revision 2 (2026-12-08) incorporates the owner's read-only diagnostic run on the production
project. What changed and why: §1.3 and §2.4. The transaction in §2.1 now identifies the legacy
policy by its observed name **and** by a name prefix, quotes the identifier it resolves, and
aborts if the target is missing or ambiguous — the first draft assumed a fixed policy name and
would have aborted on the real one, `Allow public avatar uploads 1oj01fe_0`.

This package answers one question: **what can an anonymous client do to the `avatars` bucket
today, and how do we close the read exposure without breaking uploads or authenticated access?**

---

## 0. What is proven, and what is not

| Question | Answer | Evidence |
| --- | --- | --- |
| Can an anonymous client **read** the three objects? | **Yes.** | `HEAD` returns 200 with no `apikey`/`Authorization`, on `/object/public/...` and `/object/...`; controls return 400 (report §13.2/§13.3). |
| Is the read caused by a policy? | **No.** | `storage.buckets.public = true` serves the bytes. There is no anonymous SELECT policy. |
| Can an anonymous client **list** the names? | **No.** | Owner-run diagnostic §1/§3: the only policy is `INSERT`; no policy grants `SELECT` to `anon`/`public`. The gateway also refuses a list request with no credential at all (report §14.1 W2). |
| Can an anonymous client **upload**? | **Yes — VERIFIED live.** | One policy, `Allow public avatar uploads 1oj01fe_0`, `INSERT`, roles `{public}`, `WITH CHECK (bucket_id = 'avatars'::text)`. `public` includes `anon`, so `POST /object/avatars/<name>` with the public anon key is accepted. |
| Can an anonymous client **overwrite** or **delete**? | **No — VERIFIED live.** | No `UPDATE` and no `DELETE` policy exists for `anon`/`public` (diagnostic §3: both DENIED). |
| Do owner-scoped `avatars_*_own` policies exist live? | **No.** | Diagnostic §6 step 1 PASS: the four names are free. |
| Is the legacy policy bucket-scoped? | **Yes.** | `WITH CHECK` is `bucket_id = 'avatars'`. Dropping it cannot revoke `product-images`. |
| Is the legacy policy row-scoped to its uploader? | **No.** | The expression contains no `auth.uid()`, so a signed-in customer can insert into *any* path in the bucket. |
| Does a table-level `GRANT` to `anon` survive the policy drop? | **Not yet observed; it is inert if RLS is on.** | Diagnostic rev 2 §3b reports `pg_class.relrowsecurity` and `has_table_privilege('anon', …)`. A0 aborts if RLS is off, because then the surviving grant would be a live hole. |
| Does the CORS preflight prove writes are allowed? | **No.** | `OPTIONS` advertises `GET,HEAD,PUT,PATCH,POST,DELETE` generically for every bucket; it is not authorisation. |

**Two separate gates, and they are not the same gate:**

1. **Reads** are gated by the bucket flag (`public = true` → served, no RLS).
2. **Writes** (upload, overwrite, metadata update, delete) are gated **only** by a permissive
   `storage.objects` policy for the caller's role. A public bucket grants no write access.

The three legacy files are readable because of the flag; the anonymous *upload* capability comes
from the legacy policy. Both close in the same transaction.

---

## 1. What the owner-run diagnostic established

```text
supabase/diagnostics/avatar_write_access_review.sql   (rev 1, 2026-12-08, production, read-only)
```

### 1.1 The legacy policy, exactly

| Property | Live value |
| --- | --- |
| `policyname` | `Allow public avatar uploads 1oj01fe_0` |
| `cmd` | `INSERT` |
| `permissive` | `PERMISSIVE` |
| `roles` | `{public}` |
| `USING` | `(none)` — INSERT has no USING clause |
| `WITH CHECK` | `(bucket_id = 'avatars'::text)` |

Consequences, per command:

| Capability | `anon` | Why |
| --- | --- | --- |
| `SELECT` (read a row / list) | **denied** | no SELECT policy; reads are served by the bucket flag, not RLS |
| `INSERT` (upload) | **GRANTED** | this policy, role `public` ⊇ `anon` |
| `UPDATE` (overwrite, metadata) | **denied** | no UPDATE policy |
| `DELETE` | **DENIED** | no DELETE policy |

`{public}` is the widest role set: it applies to `anon`, `authenticated`, and any future role.
The policy's `WITH CHECK` has no `auth.uid()`, so **any** caller (anonymous or signed in) may
upload to **any** path in the `avatars` bucket, including `<someone-else's-uid>/…`. Upload is the
live hole; it is narrower than the worst case (no overwrite, no delete) but it is still an
unauthenticated write to a bucket that is also publicly readable.

### 1.2 Inventory and bucket, exactly

| Item | Live value |
| --- | --- |
| Objects in `avatars` | **6** |
| Ownerless objects | **3** |
| Unreviewed ownerless objects | **0** |
| Inventory verdict | `MATCHES the acknowledged list exactly` |
| `storage.buckets.public` | `true` |
| `file_size_limit` | `NULL` |
| `allowed_mime_types` | `NULL` |
| Rollback artifact | `PASS` (§7c of the diagnostic) |

### 1.3 Why the first diagnostic run reported two conflicts, and what changed

| Rev 1 step | Reported | Cause | Fix |
| --- | --- | --- | --- |
| §6 step 2 | `CONFLICT` | The check looked for the policy under the unsuffixed name `Allow public avatar uploads`; the live name carries the editor's collision suffix ` 1oj01fe_0`. | Rev 2 resolves the policy by observed name first, then by prefix, and prints the exact name it found. Ambiguous or missing → `CONFLICT`/`MISSING`. |
| §6 step 3 | `CONFLICT` | The check excluded "the legacy policy" by that same unsuffixed name, so the real policy counted as *another* anonymous grant. | Rev 2 excludes the **resolved** policy set, so the legacy policy cannot be counted against itself. |
| §7c | `PASS` | — | unchanged |

So rev 1 step 3's `CONFLICT` was a false positive: there is exactly one policy, and it is the one
Option A drops. It is still worth fixing rather than explaining away, because a real second grant
is precisely the condition that would make a single-policy drop insufficient.

### 1.4 A policy name is not a stable identifier

The suffix comes from the Supabase policy editor, which renames a policy when the name collides
with an existing one. Any guard or test that matches the full name will break the next time
someone opens and saves that policy. Therefore:

- the **transaction** (§2.1 A0) resolves the target by observed name, then by prefix, and aborts
  on zero or multiple candidates;
- it never interpolates the name into SQL text — `format('drop policy %I …', v_name)` quotes it,
  so spaces and the suffix need no escaping;
- the **diagnostic** (§6 step 2) reports the resolved name in a `detail` column so the owner can
  compare it with the A0 notice before committing.

### 1.5 Circumstantial evidence, now corroborated

All three legacy objects have no `owner`/`owner_id` and no uid first path segment, and the
Storage API stamps `owner_id` from the JWT `sub` on upload. Ownerless root-level objects are
consistent with the anonymous upload path that §1.1 proves exists. This remains corroboration,
not attribution: it says how they probably arrived, not whose they are.

---

## 2. Option A — immediate containment

Flip the bucket private now, preserving the rollback artifact and explicitly acknowledging the
three ownerless names. The objects stay exactly where they are; they simply stop being served.

- **Time to contain:** minutes.
- **What changes:** `storage.buckets.public` → `false`, limits set; the policy
  `Allow public avatar uploads 1oj01fe_0` is dropped; the four owner policies are created.
- **User impact:** the single image behind those three names stops rendering for whoever owned
  it — the app shows the default avatar and logs one console error, it does not crash
  (`resolveAvatarUrl` fails closed). Every other avatar (uid-path objects) keeps working, and
  new uploads keep working. Anonymous upload and public read of this bucket end.
- **Not foreclosed:** you can attribute the name afterwards; once it is owned, that user's photo
  returns without re-opening public access. Option A is therefore a valid *first half* of
  Option B, not a competing choice.

### 2.1 Exact SQL (copy the A1 results first!)

<!-- runbook-sql:option-a -->

```sql
begin;

-- A0 -----------------------------------------------------------------------
-- Precondition guard. Writes nothing that survives this block.
--
-- The live policy observed on 2026-12-08 is
--   "Allow public avatar uploads 1oj01fe_0"
-- The trailing suffix is assigned by the policy editor when a name collides, so
-- it is NOT treated as stable. Resolution order:
--   1. the exact observed name, if it is still a permissive anon/public INSERT;
--   2. the name prefix "Allow public avatar uploads", if exactly one policy
--      matches that prefix and shape;
--   3. otherwise abort — missing and ambiguous are both stop conditions.
-- The resolved name is only ever used through format(%I), so spaces and the
-- suffix are quoted correctly.
--
-- Before anything is dropped, the block also verifies that no OTHER permissive
-- policy that anonymous callers can use still reaches the avatars bucket, and
-- that RLS is enabled — a table-level GRANT to anon survives a policy drop, and
-- RLS is the only thing that keeps it inert.
do $a0$
declare
  -- Observed live name, used for resolution only.
  v_live_name   constant text := 'Allow public avatar uploads 1oj01fe_0';
  v_prefix      constant text := 'Allow public avatar uploads';

  -- Files this change is allowed to make unreachable. Exact object names.
  v_ack         text[] := array[
    '0.04229469341977965.jpg',
    '0.1886278892180553.jpg',
    '1794752475596_w65gdoxyx9.jpg'
  ];

  -- Extra anonymous policies to drop deliberately. Empty = abort if one exists.
  v_also_drop   text[] := array[]::text[];   -- runbook:also-drop

  v_matches     text[];
  v_target      text;
  v_targets     text[];
  v_name        text;
  v_dupes       text;
  v_cmd         text;
  v_permissive  text;
  v_roles       text;
  v_qual        text;
  v_check       text;
  v_expr        text;
  v_others      text[];
  v_span        text;
  v_orphans     text[];
  v_owner_pol   integer;
  v_rls         boolean;
  v_objects     bigint;
  v_avatars     bigint;
  v_fp          text;
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise exception 'storage.objects / storage.buckets are not visible to this role. Run as the project owner in the SQL Editor. Nothing was changed.';
  end if;

  -- RLS is what makes a surviving table GRANT inert. If it is off, dropping the
  -- policy would not close the write path at all.
  select c.relrowsecurity into v_rls
    from pg_class c
   where c.oid = 'storage.objects'::regclass;
  if not coalesce(v_rls, false) then
    raise exception 'Row level security is NOT enabled on storage.objects, so a table-level GRANT to anon would still allow writes after the policy is dropped. Stop and review the table grants. Nothing was changed.';
  end if;

  -- A4 uses literal predicates that name both columns.
  if not exists (select 1 from pg_attribute a
                  where a.attrelid = 'storage.objects'::regclass
                    and a.attname = 'owner' and not a.attisdropped)
     or not exists (select 1 from pg_attribute a
                     where a.attrelid = 'storage.objects'::regclass
                      and a.attname = 'owner_id' and not a.attisdropped) then
    raise exception 'storage.objects must expose both owner and owner_id for this block. Use section 1B of the v2 proposal, which derives the predicates from the catalog. Nothing was changed.';
  end if;

  select count(*) into v_owner_pol
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('avatars_select_own','avatars_insert_own',
                        'avatars_update_own','avatars_delete_own');
  if v_owner_pol > 0 then
    raise exception 'Owner policies already exist (% of 4): containment is already applied, or partially applied. Use section 1B of the v2 proposal. Nothing was changed.', v_owner_pol;
  end if;

  -- 1. the observed name, if it is still the same policy
  select array_agg(p.policyname order by p.policyname) into v_matches
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.policyname::text = v_live_name
     and p.permissive = 'PERMISSIVE'
     and ('anon' = any (p.roles) or 'public' = any (p.roles))
     and p.cmd in ('INSERT', 'ALL');

  if v_matches is not null and array_length(v_matches, 1) = 1 then
    v_target := v_matches[1];
    raise notice 'legacy policy resolved by observed name: "%"', v_target;
  else
    -- 2. the suffix is not stable: resolve by prefix and shape
    select array_agg(p.policyname order by p.policyname) into v_matches
      from pg_policies p
     where p.schemaname = 'storage' and p.tablename = 'objects'
       and p.policyname like v_prefix || '%'
       and p.permissive = 'PERMISSIVE'
       and ('anon' = any (p.roles) or 'public' = any (p.roles))
       and p.cmd in ('INSERT', 'ALL');

    if v_matches is null then
      raise exception 'No permissive anon/public INSERT (or ALL) policy named like "Allow public avatar uploads%%" exists on storage.objects. The live shape has changed; re-run supabase/diagnostics/avatar_write_access_review.sql before approving. Nothing was changed.';
    end if;
    if array_length(v_matches, 1) > 1 then
      raise exception 'Ambiguous target: % policies match the configured name prefix (%). Refusing to guess. Nothing was changed.',
        array_length(v_matches, 1), array_to_string(v_matches, ', ');
    end if;
    v_target := v_matches[1];
    raise notice 'legacy policy resolved by name prefix: "%" (the observed name "%" was not present)', v_target, v_live_name;
  end if;

  -- Shape: bucket-scoped, and this bucket only.
  select p.cmd, p.permissive, array_to_string(p.roles, ','),
         coalesce(p.qual, ''), coalesce(p.with_check, '')
    into v_cmd, v_permissive, v_roles, v_qual, v_check
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.policyname = v_target;

  v_expr := v_qual || ' ' || v_check;

  if v_expr not ilike '%bucket_id%' then
    raise exception 'Policy "%" (%) has no bucket_id filter, so it serves every bucket — dropping it here would revoke access to other buckets. Use section 1B of the v2 proposal, which recreates per-bucket copies first. Nothing was changed.', v_target, v_cmd;
  end if;

  select string_agg(b.id, ', ' order by b.id) into v_span
    from storage.buckets b
   where b.id <> 'avatars'
     and v_expr ilike '%' || b.id || '%';
  if v_span is not null then
    raise exception 'Policy "%" spans the avatars bucket and (%): it cannot be dropped without changing another bucket. Split it per bucket first. Nothing was changed.', v_target, v_span;
  end if;

  if v_expr not ilike '%avatars%' then
    raise exception 'Policy "%" has a bucket filter but does not name the avatars bucket. Stop and review. Nothing was changed.', v_target;
  end if;

  -- Every other permissive policy an anonymous caller can use must be named in
  -- v_also_drop, or the drop would leave that grant in place.
  select array_agg(p.policyname order by p.policyname) into v_others
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.permissive = 'PERMISSIVE'
     and ('anon' = any (p.roles) or 'public' = any (p.roles))
     and p.policyname::text <> all (array[v_target] || v_also_drop)
     and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
       or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%');

  if v_others is not null then
    raise exception E'Another permissive policy that anonymous callers can use still reaches the avatars bucket:\n  %\nDropping only "%" would leave that grant in place. Review each one; if it must go, list its exact name in v_also_drop and re-run. Nothing was changed.',
      array_to_string(v_others, E'\n  '), v_target;
  end if;

  -- Each v_also_drop entry must be a real permissive anon/public policy that
  -- reaches avatars — never the target, never a policy this block does not
  -- understand.
  select array_agg(n order by n) into v_others
    from unnest(v_also_drop) n
   where not exists (
           select 1 from pg_policies p
            where p.schemaname = 'storage' and p.tablename = 'objects'
              and p.policyname::text = n
              and p.permissive = 'PERMISSIVE'
              and ('anon' = any (p.roles) or 'public' = any (p.roles))
              and p.policyname::text <> v_target
              and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
                or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%')
         );
  if v_others is not null then
    raise exception 'v_also_drop names % entr(y/ies) that are not permissive anon/public policies reaching the avatars bucket: %. Nothing was changed.',
      array_length(v_others, 1), array_to_string(v_others, ', ');
  end if;

  v_targets := array[v_target] || v_also_drop;

  select string_agg(n, ', ' order by n) into v_dupes
    from (select n from unnest(v_targets) n group by n having count(*) > 1) d;
  if v_dupes is not null then
    raise exception 'The drop list lists % more than once. Nothing was changed.', v_dupes;
  end if;

  -- Files this change would hide.
  select array_agg(o.name order by o.name) into v_orphans
    from storage.objects o
   where o.bucket_id = 'avatars'
     and not (
       coalesce(coalesce(o.owner_id, o.owner::text)
                  ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
       or coalesce(split_part(o.name, '/', 1)
                     ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
     );

  if v_orphans is distinct from v_ack then
    raise exception E'Acknowledged names do not match the ownerless avatar objects.\nWould be hidden: %\nAcknowledged:    %\nNothing was changed. If the first list has MORE names, stop: there are objects this package did not review.',
      coalesce(array_to_string(v_orphans, ', '), '(none)'),
      coalesce(array_to_string(v_ack, ', '), '(none)');
  end if;

  -- Snapshot everything the later steps must not change.
  select count(*),
         md5(string_agg(id::text || '|' || name || '|' || created_at::text
                        || '|' || coalesce(metadata::text, ''), E'\n' order by id)),
         count(*) filter (where bucket_id = 'avatars')
    into v_objects, v_fp, v_avatars
    from storage.objects;

  create temp table _a_pol_before on commit drop as
    select p.policyname, p.cmd, p.permissive,
           array_to_string(p.roles, ',') as roles,
           coalesce(p.qual, '') as qual,
           coalesce(p.with_check, '') as with_check
      from pg_policies p
     where p.schemaname = 'storage' and p.tablename = 'objects';

  create temp table _a_bucket_before on commit drop as
    select b.id, b.public, b.file_size_limit,
           coalesce(b.allowed_mime_types::text, '') as mime
      from storage.buckets b;

  create temp table _a_before on commit drop as
    select v_objects::bigint  as objects,
           v_fp::text         as fp,
           v_avatars::bigint  as avatars,
           v_targets::text[]  as targets,
           v_target::text     as target,
           v_ack::text[]      as ack;

  raise notice 'A0: target(s) = %; storage.objects = % row(s), avatars = % row(s)', array_to_string(v_targets, ', '), v_objects, v_avatars;
  raise notice 'A0: content fingerprint %', v_fp;
end;
$a0$;

-- A1 -----------------------------------------------------------------------
-- ROLLBACK ARTIFACT. Copy all three result sets to a file before running A2.
select policyname, cmd, permissive, array_to_string(roles, ',') as roles,
       coalesce(qual, '(none)')        as using_expr,
       coalesce(with_check, '(none)')  as with_check_expr
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
 order by policyname;

select id, public, file_size_limit, allowed_mime_types
  from storage.buckets
 where id = 'avatars';

-- A1b: the exact policy(ies) A3 will drop, already re-creatable verbatim.
select format('create policy %I on storage.objects for %s to %s%s%s;',
              p.policyname,
              lower(p.cmd),
              array_to_string(p.roles, ', '),
              case when p.qual is not null       then ' using (' || p.qual || ')' else '' end,
              case when p.with_check is not null then ' with check (' || p.with_check || ')' else '' end
       ) as recreate_sql
  from pg_policies p
 where p.schemaname = 'storage' and p.tablename = 'objects'
   and p.policyname::text in (select unnest(targets) from _a_before)
 order by p.policyname;

-- A2 -----------------------------------------------------------------------
-- Private bucket; never widen an existing, stricter limit.
update storage.buckets
   set public             = false,
       file_size_limit    = coalesce(file_size_limit, 5242880),
       allowed_mime_types = coalesce(allowed_mime_types,
         array['image/jpeg','image/png','image/webp','image/gif'])
 where id = 'avatars';

do $a2$
begin
  if not exists (select 1 from storage.buckets where id = 'avatars') then
    raise exception 'bucket avatars not found. Nothing was changed.';
  end if;
  if (select public from storage.buckets where id = 'avatars') then
    raise exception 'bucket is still public. Rolling back.';
  end if;
end;
$a2$;

-- A3 -----------------------------------------------------------------------
-- Drop exactly the names A0 resolved, with identifier quoting. No pattern
-- matching happens here: a policy that disappeared between A0 and A3 aborts.
do $a3$
declare
  v_targets text[] := (select targets from _a_before);
  v_name    text;
  v_seen    integer := 0;
begin
  if v_targets is null or array_length(v_targets, 1) is null then
    raise exception 'A0 recorded no drop target. Stop. Nothing was changed.';
  end if;

  foreach v_name in array v_targets loop
    if not exists (select 1 from pg_policies
                    where schemaname = 'storage' and tablename = 'objects'
                      and policyname::text = v_name) then
      raise exception 'Policy "%" disappeared between A0 and A3. Rolling back.', v_name;
    end if;

    begin
      execute format('drop policy %I on storage.objects', v_name);
    exception
      when insufficient_privilege then
        raise exception 'Cannot drop policy "%": this role does not own storage.objects. Nothing was changed.', v_name;
    end;

    v_seen := v_seen + 1;
    raise notice 'dropped policy "%"', v_name;
  end loop;

  if v_seen <> array_length(v_targets, 1) then
    raise exception 'dropped % of % policies. Rolling back.', v_seen, array_length(v_targets, 1);
  end if;
end;
$a3$;

-- A4 -----------------------------------------------------------------------
-- The four owner policies. Authenticated only; no anon, no PUBLIC.
create policy avatars_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars'
         and (coalesce(owner_id, owner::text) = (select auth.uid()::text)
              or split_part(name, '/', 1) = (select auth.uid()::text)));

create policy avatars_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars'
              and split_part(name, '/', 1) = (select auth.uid()::text)
              and (coalesce(owner_id, owner::text) is null
                   or coalesce(owner_id, owner::text) = (select auth.uid()::text)));

create policy avatars_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars'
         and (coalesce(owner_id, owner::text) = (select auth.uid()::text)
              or split_part(name, '/', 1) = (select auth.uid()::text)))
  with check (bucket_id = 'avatars'
              and split_part(name, '/', 1) = (select auth.uid()::text)
              and (coalesce(owner_id, owner::text) is null
                   or coalesce(owner_id, owner::text) = (select auth.uid()::text)));

create policy avatars_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars'
         and (coalesce(owner_id, owner::text) = (select auth.uid()::text)
              or split_part(name, '/', 1) = (select auth.uid()::text)));

-- A5 -----------------------------------------------------------------------
-- Assert the outcome; any failure rolls the whole transaction back.
do $a5$
declare
  v_targets text[] := (select targets from _a_before);
  v_still   text[];
  v_anon    text[];
  v_leak    text[];
  v_changed text[];
  v_new     text[];
  v_bucket  text[];
  v_four    integer;
  v_n       bigint;
  v_n_av    bigint;
  v_fp      text;
begin
  -- 1. the exact legacy policy(ies) are gone
  select array_agg(p.policyname order by p.policyname) into v_still
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.policyname::text = any (v_targets);
  if v_still is not null then
    raise exception 'The legacy policy is still present after the drop (%). Rolling back.', array_to_string(v_still, ', ');
  end if;

  -- 2. no permissive policy an anonymous caller can use reaches avatars
  select array_agg(p.policyname order by p.policyname) into v_anon
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.permissive = 'PERMISSIVE'
     and ('anon' = any (p.roles) or 'public' = any (p.roles))
     and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
       or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%');
  if v_anon is not null then
    raise exception 'An anonymous caller can still reach avatars through: %. Rolling back.', array_to_string(v_anon, ', ');
  end if;

  -- 3. no OTHER permissive policy of any role reaches avatars
  select array_agg(p.policyname order by p.policyname) into v_leak
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.permissive = 'PERMISSIVE'
     and p.policyname not in ('avatars_select_own','avatars_insert_own',
                              'avatars_update_own','avatars_delete_own')
     and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
       or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%');
  if v_leak is not null then
    raise exception 'Permissive polic(y/ies) still reach avatars: %. Rolling back.', array_to_string(v_leak, ', ');
  end if;

  -- 4. four authenticated-only owner policies with the right commands
  select count(*) into v_four
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and array_to_string(roles, ',') = 'authenticated'
     and (policyname, cmd) in (
           ('avatars_select_own', 'SELECT'),
           ('avatars_insert_own', 'INSERT'),
           ('avatars_update_own', 'UPDATE'),
           ('avatars_delete_own', 'DELETE'));
  if v_four <> 4 then
    raise exception 'Expected 4 authenticated-only owner policies, found %. Rolling back.', v_four;
  end if;

  -- 5. every policy that was not a drop target is byte-identical
  select array_agg(b.policyname order by b.policyname) into v_changed
    from _a_pol_before b
   where b.policyname::text <> all (v_targets)
     and not exists (
           select 1 from pg_policies p
            where p.schemaname = 'storage' and p.tablename = 'objects'
              and p.policyname = b.policyname
              and p.cmd = b.cmd
              and p.permissive = b.permissive
              and array_to_string(p.roles, ',') = b.roles
              and coalesce(p.qual, '') = b.qual
              and coalesce(p.with_check, '') = b.with_check);
  if v_changed is not null then
    raise exception 'Polic(y/ies) outside the drop target changed or vanished: %. Rolling back.', array_to_string(v_changed, ', ');
  end if;

  -- 6. nothing new except the four owner policies
  select array_agg(p.policyname order by p.policyname) into v_new
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.policyname not in ('avatars_select_own','avatars_insert_own',
                              'avatars_update_own','avatars_delete_own')
     and not exists (select 1 from _a_pol_before b where b.policyname = p.policyname);
  if v_new is not null then
    raise exception 'Unexpected new polic(y/ies): %. Rolling back.', array_to_string(v_new, ', ');
  end if;

  -- 7. bucket private, with limits
  if (select b.public from storage.buckets b where b.id = 'avatars') then
    raise exception 'avatars is still public. Rolling back.';
  end if;
  if (select b.file_size_limit from storage.buckets b where b.id = 'avatars') is null then
    raise exception 'avatars has no file size limit. Rolling back.';
  end if;
  if (select b.allowed_mime_types from storage.buckets b where b.id = 'avatars') is null then
    raise exception 'avatars has no MIME allowlist. Rolling back.';
  end if;

  -- 8. no other bucket's configuration moved
  select array_agg(b.id order by b.id) into v_bucket
    from _a_bucket_before b
   where b.id <> 'avatars'
     and not exists (
           select 1 from storage.buckets n
            where n.id = b.id
              and n.public = b.public
              and n.file_size_limit is not distinct from b.file_size_limit
              and coalesce(n.allowed_mime_types::text, '') = b.mime);
  if v_bucket is not null then
    raise exception 'Configuration changed for other bucket(s): %. Rolling back.', array_to_string(v_bucket, ', ');
  end if;

  -- 9. every storage object row untouched
  select count(*),
         md5(string_agg(id::text || '|' || name || '|' || created_at::text
                        || '|' || coalesce(metadata::text, ''), E'\n' order by id)),
         count(*) filter (where bucket_id = 'avatars')
    into v_n, v_fp, v_n_av
    from storage.objects;

  if v_n <> (select objects from _a_before) then
    raise exception 'storage.objects row count changed (%). Rolling back.', v_n;
  end if;
  if v_fp is distinct from (select fp from _a_before) then
    raise exception 'A name, timestamp or metadata value changed, not just configuration. Rolling back.';
  end if;
  if v_n_av <> (select avatars from _a_before) then
    raise exception 'The number of avatar objects changed (% vs %). Rolling back.', v_n_av, (select avatars from _a_before);
  end if;

  raise notice 'verified: avatars private, 4 authenticated-only owner policies, no anonymous or other permissive policy reaches it';
  raise notice 'storage.objects untouched: % row(s) (% avatars), content fingerprint unchanged (%)', v_n, v_n_av, v_fp;
  raise notice 'acknowledged ownerless objects still stored, now unreachable: %', array_to_string((select ack from _a_before), ', ');
end;
$a5$;

commit;
```

### 2.2 Expected results

| Step | Expected |
| --- | --- |
| A0 | Notices: `legacy policy resolved by observed name: "Allow public avatar uploads 1oj01fe_0"`; `A0: target(s) = Allow public avatar uploads 1oj01fe_0; storage.objects = 6 row(s), avatars = 6 row(s)`; a fingerprint. No exception. |
| A1 | One policy row (the legacy one) with its `cmd`/`roles`/`WITH CHECK`; one bucket row with `public = true`, `file_size_limit = null`, `allowed_mime_types = null`. |
| A1b | One `create policy "Allow public avatar uploads 1oj01fe_0" …` statement. |
| A2 | `UPDATE 1`; no exception. |
| A3 | `dropped policy "Allow public avatar uploads 1oj01fe_0"`. |
| A4 | `CREATE POLICY` ×4. |
| A5 | `verified: …`, `storage.objects untouched: 6 row(s) (6 avatars) …`, the acknowledgement notice, then `COMMIT`. |

If A0 says it resolved *by prefix* instead of by name, stop and reconcile: the live policy was
renamed, and the A1/A1b output is your rollback text. Nothing was written at that point, so
`ROLLBACK` (or simply not running A2) is safe.

Any exception leaves the bucket exactly as it is — the whole block is one transaction, and every
abort path was exercised locally (see §2.5).

### 2.3 Rollback

Objects never changed, so nothing to restore on the storage side. Restore configuration from
the A1/A1b artifact, in one transaction:

```sql
begin;

update storage.buckets
   set public             = true,   -- the A1 value
       file_size_limit    = null,   -- the A1 value
       allowed_mime_types = null    -- the A1 value
 where id = 'avatars';

-- Paste the A1b statement verbatim. For the live policy as of 2026-12-08 it is:
create policy "Allow public avatar uploads 1oj01fe_0" on storage.objects
  for insert to public
  with check (bucket_id = 'avatars'::text);

drop policy if exists avatars_select_own on storage.objects;
drop policy if exists avatars_insert_own on storage.objects;
drop policy if exists avatars_update_own on storage.objects;
drop policy if exists avatars_delete_own on storage.objects;

commit;
```

**This re-opens the exposure.** It is break-glass for a broken deployment, not routine. Prefer a
forward fix (attribute the name — Option B steps 3–4 — and the photo returns).

### 2.4 What revision 2 corrected, and why

1. **Target by exact name, with quoting.** A3 in rev 1 held `v_pol text := 'Allow public avatar
   uploads'` and looked it up verbatim. The live name is `Allow public avatar uploads 1oj01fe_0`,
   so that lookup returned `NULL` and the block aborted — safe, but unusable. Rev 2 resolves the
   name, then drops it with `format('drop policy %I …')`.
2. **No assumption that the suffix is stable.** Resolution falls back to the name prefix, and
   aborts when zero **or** more than one policy matches. Ambiguity is never resolved by picking
   one.
3. **Conflict checks that cannot count the legacy policy against itself.** The old checks
   excluded a hardcoded name; rev 2 excludes the *resolved* name(s), so §6 step 5 is PASS on the
   live shape and still catches a genuine second grant.
4. **A surviving table GRANT is addressed explicitly.** RLS is asserted before any drop, and the
   diagnostic reports `relrowsecurity` plus `has_table_privilege('anon', …)`. A table-level
   `GRANT` to `anon` is expected to survive and is inert while RLS is on; if RLS were off, A0
   aborts instead of pretending the exposure closed.
5. **Preservation is asserted, not assumed.** A5 compares the full policy set (byte-identical
   for every non-target), every bucket row outside `avatars`, the `storage.objects` row count,
   the avatar row count and a content fingerprint over `id|name|created_at|metadata`.

### 2.5 Local evidence

`supabase/tests/avatar_policy_harness.mjs` extracts the block above **from this file** and runs it
against a PGlite stub shaped like the live project (six avatar objects, three ownerless, a
`product-images` bucket with its own policy, the live policy name, RLS on). It asserts:

- the success path commits, the bucket becomes private with a 5 MiB image-only limit, the four
  authenticated-only policies exist, the legacy name is gone, `product-images` is byte-identical,
  all 6 avatar rows and 3 acknowledged names survive, and no anonymous or other permissive policy
  reaches `avatars`;
- 14 abort paths (missing target, ambiguous prefix, authenticated-only legacy policy, bucket-wide
  policy, a policy spanning two buckets, a second anonymous INSERT, an anonymous SELECT, an
  authenticated-only policy reaching avatars, an unreviewed ownerless object, RLS off, owner
  policies already applied, three invalid `v_also_drop` cases) each raise and leave every policy,
  bucket and object row unchanged;
- a second run against a contained bucket is refused, not idempotently destructive.

It does **not** prove the SQL Editor role owns `storage.objects`, that the real column types match
the stub, or anything about live HTTP behaviour.

---

## 3. Option B — attribution-first

Identify the legitimate reference for each name, rewrite any stored public URL to the object
path, then privatise. Nothing becomes unreachable except names with no reference at all.

- **Time to contain:** longer — one decision per name, and it needs the diagnostic output.
- **What changes:** `storage.objects.owner_id`/`owner` on provable names; `profiles.avatar_url`
  from a public URL to a path; then the same bucket/policy change as A2–A5.
- **User impact:** none for a user whose name is attributed (their photo keeps working). A name
  with zero references is acknowledged and becomes unreachable — nobody displays it.
- **Risk:** the read exposure stays open until step 4 completes. If all three names turn out to
  have zero references, B collapses into A with extra steps.

### 3.1 Exact order and SQL

**B1 — read the evidence (read-only).** Run
`supabase/diagnostics/legacy_avatar_objects.sql` and record, per name: object `id`, current
`owner`/`owner_id`, candidate count (§5 verdict), stored references (§3/§4), and whether §9
groups it with another name as the same image.

**B2 — capture the rollback artifact.** Same as A1/A1b (policies + bucket row), plus:

```sql
select id, email, avatar_url from public.profiles
 where avatar_url is not null and avatar_url <> '' order by id;
```

**B3 — attribute, one name at a time, only where B1 showed exactly one candidate.** Replace the
placeholders with the object id and uid **from the B1 output**:

```sql
begin;

update storage.objects
   set owner_id = '<uid>',
       owner    = '<uid>'::uuid
 where bucket_id = 'avatars'
   and id = '<object-id>'
   and coalesce(owner_id, owner::text) is null;   -- no-op if already owned

-- Expect UPDATE 1. UPDATE 0 means it is already owned; UPDATE >1 means the id
-- was not unique — stop and re-check.
commit;
```

Do **not** attribute a name with zero references (nothing to attribute it to) or with two or
more candidates (ambiguous — resolve by hand first).

**B4 — rewrite the stored public URL to the object path, for that same user only.**

```sql
begin;

update public.profiles
   set avatar_url = '<object-name>'
 where id = '<uid>'
   and avatar_url ~* '^https?://'
   and regexp_replace(split_part(avatar_url, '?', 1), '^.*/', '') = '<object-name>';

-- Expect UPDATE 1 when a public URL was stored, UPDATE 0 when the path was
-- already stored. 0 is fine; >1 would mean two profiles shared one object.
commit;
```

This must happen **before** the bucket is privatised. After the flip, a stored public URL stops
loading and the app falls back to the default avatar even though the object is intact.

**B5 — privatise**, acknowledging only the names that remained ownerless:

Run Option A's block **with `v_ack` reduced to the names B1 showed with zero references**. If
every name was attributed, `v_ack := '{}'::text[]`. The A0 guard aborts if the list does not
match the actual ownerless set exactly, so a stale entry cannot slip through.

**B6 — verify** with §5 below.

---

## 4. Comparison

| | **A — immediate containment** | **B — attribution-first** |
| --- | --- | --- |
| Exposure ends | minutes from approval | after B3–B5 complete |
| Steps | one transaction | diagnostic + per-name decisions + one transaction |
| Prerequisite | A1 artifact captured | A1 artifact + B1 verdicts |
| Legitimate owner impact | photo stops rendering (default avatar) until attributed | none |
| Evidence preserved | yes — objects untouched; ownership can be added later | yes |
| Reversible | yes (A1 restore), but reverting re-exposes | yes |
| Failure mode | a fourth, unreviewed ownerless name → A0 aborts | an ambiguous name is left unattributed → must be resolved by hand |
| Anonymous upload afterwards | closed | closed |
| Best when | the leak must stop now, or all names are unreferenced | the names resolve to real users and no regression is acceptable |

**Recommended:** **A now, then B3–B4 later.** A closes a live unauthenticated write and a public
read in one reversible transaction without destroying evidence, and attribution afterwards
restores the owner's photo *without* re-opening public access. B only wins if A would visibly
break a real user's profile and that regression is unacceptable for even a few hours — and A's
regression is one default avatar plus one console error, not an error surface.

Either way: **do not run `supabase/migrations/20261127000400_storage_avatars.sql` as part of
this decision.** It flips the same flag and drops the same policy but has **no orphan guard**,
so it would hide the three names silently and skip the acknowledgement step this package
requires. The v2 `proposed/` file or the block in §2.1 is the approved path.

---

## 5. Post-change verification

```bash
# 1. Must print "no legacy avatar object is readable" and exit 0 (exit 1 = still exposed)
node supabase/tests/avatar_exposure_check.mjs --expect=private

# 2. Raw status check, no credentials, no body
BASE=https://wmqyhtncfrwbetdhdhzsb.supabase.co
for n in 0.04229469341977965.jpg 0.1886278892180553.jpg 1794752475596_w65gdoxyx9.jpg; do
  curl -sS -o /dev/null -I -w "%{http_code} $n\n" "$BASE/storage/v1/object/public/avatars/$n"
done
# expect 400/401/403 each; 200 means still exposed
```

```sql
-- 3. Bucket and policies
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars';
-- expect public = false, limit <= 5242880, image/* only

select policyname, cmd, array_to_string(roles, ',') as roles
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and policyname like 'avatars\_%\_own'
 order by 1;
-- expect exactly 4, authenticated only

-- 4. Nothing else can reach avatars
select policyname, cmd, permissive, roles
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and permissive = 'PERMISSIVE'
   and (coalesce(qual,'') || ' ' || coalesce(with_check,'') ilike '%avatars%'
     or coalesce(qual,'') || ' ' || coalesce(with_check,'') not ilike '%bucket_id%');
-- expect 0 rows

-- 5. RLS is still on: a surviving table GRANT to anon is inert only because of it
select c.relrowsecurity,
       has_table_privilege('anon', 'storage.objects', 'INSERT') as anon_table_insert,
       has_table_privilege('anon', 'storage.objects', 'DELETE') as anon_table_delete
  from pg_class c where c.oid = 'storage.objects'::regclass;
-- expect relrowsecurity = true; the grants may still be true — that is expected

-- 6. The fingerprint must equal the A0/A5 value
select bucket_id, count(*) as objects,
       md5(string_agg(id::text || '|' || name || '|' || created_at::text
                      || '|' || coalesce(metadata::text, ''), E'\n' order by id)) as fingerprint
  from storage.objects where bucket_id = 'avatars' group by 1;

-- 7. product-images is untouched
select id, public, file_size_limit from storage.buckets where id = 'product-images';
-- expect the same values as before the change
```

Then open the app signed in: the account panel must show a signed avatar, not the default.

---

## 6. Test plan (run after the change, with two controlled accounts)

Accounts: **A** (owner of a test avatar), **B** (a second customer). Use a throwaway image, not a
real person's photo.

| # | Test | Steps | Expected |
| --- | --- | --- | --- |
| 1 | Upload | Sign in as A → Account panel → change photo → pick a JPEG < 5 MB | Upload succeeds; DB shows `name = '<A-uid>/<ts>.jpg'` and `owner_id = <A-uid>`; the new photo renders immediately |
| 2 | Upload limits | As A, try a 6 MB image, then a `.txt` | Rejected client-side with the size/type message; no object created |
| 3 | Signed URL | As A, reload the account panel in a new tab | `createSignedUrl` succeeds, image renders; no console error |
| 4 | Profile display | As A, sign out and in again | Photo still renders (path stored, signed on read) |
| 5 | Cross-user read | As B, `createSignedUrl('<A-uid>/<ts>.jpg')` from the console | **Denied / no signed URL.** B must not see A's photo |
| 6 | Cross-user delete | As B, `storage.from('avatars').remove(['<A-uid>/<ts>.jpg'])` | **Denied**; A's object still present |
| 7 | Cross-user overwrite | As B, upload to `<A-uid>/x.jpg` | **Denied** by the insert WITH CHECK |
| 8 | Anonymous read | Signed out, request the three legacy public URLs | 400/401/403, not 200 |
| 9 | Anonymous upload | Signed out (anon key only), `upload('<any>/anon-test.jpg', …)` | **Denied**; verify no object named `anon-test.jpg` exists afterwards |
| 10 | Anonymous delete | Signed out, `remove(['<any existing name>'])` | **Denied**; object still present |
| 11 | Deletion (own) | As A, delete the previous avatar via the dashboard or app cleanup path | Succeeds; A's remaining avatar still renders |
| 12 | Failed-upload cleanup | As A, force a failure after upload (e.g. block the profile update) | The unused object is removed by the app's cleanup; the saved photo is untouched |
| 13 | Other buckets | Storefront product images | Still load; no permission error (proves the legacy policy drop did not revoke `product-images`) |
| 14 | Legacy name, after attribution | Attribute one legacy name (B3/B4), then sign in as that user | Their photo renders again, while a signed-out request to the same URL still fails |

Record `expected` vs `actual` for each row; any mismatch is a stop-and-review, not a retry.

---

## 7. Approval

### 7.1 Live verification to attach before signing

Run **`supabase/diagnostics/avatar_write_access_review.sql`** (revision 2) in the Supabase SQL
Editor as the project owner. It cannot run from the browser: `storage` and `pg_policies` are not
exposed through PostgREST, and the client only ever holds the anon key. It returns eight result
sets and is strictly read-only — every statement is a `SELECT`; no DDL, no DML, no storage
request.

| Result set | What it settles |
| --- | --- |
| 1 | Every `storage.objects` policy with `cmd`, `roles`, `USING`, `WITH CHECK` |
| 2 | Which policies can reach avatars, including bucket-wide ones |
| 3 | Effective anon permission for SELECT / INSERT / UPDATE / DELETE |
| 3b | `relrowsecurity` and the table-level grants to `anon` — the "grant survives the drop" question |
| 4 / 4b | All avatar objects, which are ownerless, and whether that set matches the acknowledgement |
| 5 | `storage.buckets` row for `avatars` |
| 6 | Nine conflict checks, each with a `detail` column naming what it found |
| 7 | Generated `CREATE POLICY` text, bucket restore SQL, the exact `drop policy` statement(s), and a completeness verdict |
| 8 | One-screen summary of every value the approval depends on |

Stop conditions — do **not** approve if any of these appear:

- §6 step 1 `CONFLICT` — the four names already exist; use v2 §1B;
- §6 step 2 `MISSING` or `CONFLICT` — the legacy policy cannot be resolved, or more than one
  candidate matches; reconcile by hand before approving;
- §6 step 3 `CONFLICT` — the resolved policy is bucket-wide, or names avatars plus another
  bucket; use v2 §1B / split it first;
- §6 step 4 `CONFLICT` — the resolved policy does not actually grant an anonymous write; the
  live shape changed;
- §6 step 5 `CONFLICT` — a **second** anonymous policy reaches avatars. Either name it in
  `v_also_drop` after review, or stop;
- §6 step 6 `CONFLICT` — a bucket-wide permissive policy exists; Option A aborts by design;
- §6 step 7 `CONFLICT` — a policy spans avatars and another bucket; split it first;
- §6 step 8 `INFO` — a restrictive policy reaches avatars; Option A leaves it in place, so read
  it first (it would block owner reads, not leak);
- §6 step 9 `FAIL` — RLS is off on `storage.objects`; a surviving table grant would still allow
  writes;
- §4b verdict not `MATCHES the acknowledged list exactly`;
- §7c verdict not `PASS`.

Then reconcile §6 step 2's `detail` (and §7d's `drop policy` line) with A0's notice: they must
agree on the same exact policy name.

- [ ] Diagnostic rev 2 run; §1/§3 recorded (the shape is now known: `INSERT`, `{public}`, avatars-scoped).
- [ ] §6 steps 1–9 all `PASS`/`INFO`; the exact policy name in step 2 recorded: ______________________
- [ ] A1 + A1b rollback artifact saved, including every policy definition verbatim.
- [ ] Option chosen: **A** / **B** (circle one), and the reason recorded.
- [ ] Three names explicitly acknowledged as acceptable-to-be-unreachable (A), or attributed (B).
- [ ] Approval to run the chosen transaction: ____________________  date: __________
- [ ] §5 verification output attached; `--expect=private` exits 0.
- [ ] §6 test plan executed and recorded.

Until that approval is given, the live project is unchanged: the three objects remain publicly
readable, the bucket remains public, and `Allow public avatar uploads 1oj01fe_0` remains in place
granting anonymous uploads.
