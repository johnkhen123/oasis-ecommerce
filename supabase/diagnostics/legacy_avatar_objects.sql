-- ============================================================================
-- Oasis Clothing — READ-ONLY diagnostic: three legacy avatar objects
-- ============================================================================
-- Run as the project owner. No DDL, no DML, no storage change.
-- The names below are the three objects reported by the earlier preflight:
--   no uid first path segment, no owner metadata.
-- ============================================================================

-- 1. Bucket visibility and limits.
select id, name, public, file_size_limit, allowed_mime_types,
       (select count(*) from storage.objects o where o.bucket_id = b.id) as objects
  from storage.buckets b
 where b.id = 'avatars';

-- 2. The three objects exactly as stored (no content download).
select o.name,
       o.id,
       o.bucket_id,
       o.created_at,
       o.updated_at,
       pg_size_pretty(nullif(o.metadata ->> 'size', '')::bigint) as size,
       o.metadata ->> 'mimetype' as mimetype,
       to_jsonb(o) ->> 'owner'    as owner_uuid,
       to_jsonb(o) ->> 'owner_id' as owner_id_text,
       split_part(o.name, '/', 1) as first_segment,
       case
         when coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is not null
           then 'owned'
         when split_part(o.name, '/', 1)
                ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           then 'uid path'
         else 'ORPHAN (no owner, no uid path)'
       end as ownership_state
  from storage.objects o
 where o.bucket_id = 'avatars'
   and o.name in (
     '0.04229469341977965.jpg',
     '0.1886278892180553.jpg',
     '1794752475596_w65gdoxyx9.jpg'
   )
 order by o.name;

-- 3. Stored profile references. A row means the profile's avatar_url is this
--    object (path or a URL whose last segment is the name). Two users for one
--    object is ambiguous: do not guess.
select o.name as object_name,
       p.id as candidate_uid,
       p.email,
       p.full_name,
       p.avatar_url as stored_value,
       case when p.avatar_url = o.name then 'exact' else 'url_suffix' end as match,
       'public.profiles.avatar_url' as source
  from storage.objects o
  join public.profiles p
    on p.avatar_url is not null
   and btrim(p.avatar_url) <> ''
   and ( p.avatar_url = o.name
         or regexp_replace(split_part(p.avatar_url, '?', 1), '^.*/', '') = o.name )
 where o.bucket_id = 'avatars'
   and o.name in (
     '0.04229469341977965.jpg',
     '0.1886278892180553.jpg',
     '1794752475596_w65gdoxyx9.jpg'
   )
 order by o.name, p.id;

-- 4. Auth metadata references. May fail with "permission denied"; if it does,
--    run section 3 only and say so in the review.
select o.name as object_name,
       u.id as candidate_uid,
       u.email,
       u.raw_user_meta_data ->> 'avatar_url' as stored_value,
       case when u.raw_user_meta_data ->> 'avatar_url' = o.name
            then 'exact' else 'url_suffix' end as match,
       'auth.users.raw_user_meta_data' as source
  from storage.objects o
  join auth.users u
    on coalesce(u.raw_user_meta_data ->> 'avatar_url', '') <> ''
   and ( u.raw_user_meta_data ->> 'avatar_url' = o.name
         or regexp_replace(split_part(u.raw_user_meta_data ->> 'avatar_url', '?', 1), '^.*/', '') = o.name )
 where o.bucket_id = 'avatars'
   and o.name in (
     '0.04229469341977965.jpg',
     '0.1886278892180553.jpg',
     '1794752475596_w65gdoxyx9.jpg'
   )
 order by o.name, u.id;

-- 5. One-row verdict per object.
with evidence as (
  select o.name, p.id as uid
    from storage.objects o
    join public.profiles p
      on p.avatar_url is not null
     and btrim(p.avatar_url) <> ''
     and ( p.avatar_url = o.name
           or regexp_replace(split_part(p.avatar_url, '?', 1), '^.*/', '') = o.name )
   where o.bucket_id = 'avatars'
  union
  select o.name, u.id
    from storage.objects o
    join auth.users u
      on coalesce(u.raw_user_meta_data ->> 'avatar_url', '') <> ''
     and ( u.raw_user_meta_data ->> 'avatar_url' = o.name
           or regexp_replace(split_part(u.raw_user_meta_data ->> 'avatar_url', '?', 1), '^.*/', '') = o.name )
   where o.bucket_id = 'avatars'
)
select o.name,
       to_jsonb(o) ->> 'owner'    as owner_uuid,
       to_jsonb(o) ->> 'owner_id' as owner_id_text,
       count(distinct e.uid) as candidate_users,
       coalesce(string_agg(distinct e.uid::text, ', '), '-') as candidates,
       case
         when coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is not null
           then 'owned — 1A skips'
         when count(distinct e.uid) = 1 then 'attribute in 1A'
         when count(distinct e.uid) = 0 then 'unreferenced — acknowledge or retire'
         else 'ambiguous — manual review'
       end as verdict
  from storage.objects o
  left join evidence e on e.name = o.name
 where o.bucket_id = 'avatars'
   and o.name in (
     '0.04229469341977965.jpg',
     '0.1886278892180553.jpg',
     '1794752475596_w65gdoxyx9.jpg'
   )
 group by o.id, o.name
 order by o.name;

-- 6. Content fingerprint (excludes ownership). 1A/1B must not change it.
select bucket_id,
       count(*) as objects,
       md5(string_agg(id::text || '|' || name || '|' || created_at::text
                      || '|' || coalesce(metadata::text, ''), E'\n' order by id))
         as content_fingerprint
  from storage.objects
 where bucket_id = 'avatars'
 group by bucket_id;

-- 7. Every policy that can reach avatars. After 1B only the four
--    avatars_*_own policies may appear.
select policyname, cmd, permissive, array_to_string(roles, ',') as roles,
       coalesce(qual, '(none)') as using_expression,
       coalesce(with_check, '(none)') as with_check_expression,
       case
         when coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%avatars%'
           then 'reaches avatars'
         when coalesce(qual, '') || ' ' || coalesce(with_check, '') not ilike '%bucket_id%'
           then 'bucket-wide — reaches avatars'
         else 'other bucket'
       end as reach
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
 order by reach desc, policyname;

-- 8. The whole anonymous read surface: every bucket and whether it is public.
--    A public `product-images` bucket is expected (catalogue photos). A public
--    `avatars` bucket is the finding in FINAL_PRODUCTION_READINESS_REPORT.md
--    section 13. Read this together with section 1.
select b.id,
       b.public,
       b.file_size_limit,
       b.allowed_mime_types,
       (select count(*) from storage.objects o where o.bucket_id = b.id) as objects
  from storage.buckets b
 order by b.public desc, b.id;

-- 9. Duplicate detection from storage metadata only. Never reads object bytes.
--    Two or more names sharing an eTag and a size are the same stored image
--    under several names, which is exactly what the outside HTTP check found
--    for the three legacy files (one image, three names). Use it to size the
--    privacy impact (how many images, not how many names) and to spot a name
--    that is a re-upload of another.
select coalesce(o.metadata ->> 'eTag', '(no eTag)') as etag,
       count(*)                                     as names,
       pg_size_pretty(max(nullif(o.metadata ->> 'size', '')::bigint)) as size,
       string_agg(o.name, E'\n  ' order by o.name)    as object_names
  from storage.objects o
 where o.bucket_id = 'avatars'
 group by 1
 order by count(*) desc, 1;

-- 10. The read exposure itself, from the database side: what a private bucket
--     would change, per object. `public` here is the bucket flag, not a policy.
select b.id as bucket_id,
       b.public as bucket_is_public,
       count(o.id) as objects,
       count(o.id) filter (
         where coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
           and not (split_part(o.name, '/', 1)
                      ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
       ) as objects_that_would_go_dark,
       case
         when not b.public then 'already private'
         when count(o.id) filter (
                where coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
                  and not (split_part(o.name, '/', 1)
                             ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
              ) > 0
           then 'public AND has ownerless objects: decide each name before flipping the flag'
         else 'public: no ownerless object, safe to flip after confirming the policies'
       end as verdict
  from storage.buckets b
  left join storage.objects o on o.bucket_id = b.id
 where b.id = 'avatars'
 group by b.id, b.public;

-- 11. Effective ANONYMOUS capability, derived from the policies that exist.
--     Performs no write. Reads are granted by the bucket flag (public = true);
--     INSERT / UPDATE / DELETE are granted ONLY by a permissive policy for
--     anon or public — a public bucket never grants a write by itself.
--     An empty granting_policies list for a command means anon cannot do it.
with cap(capability, cmd) as (
  values ('read object bytes / list',  'SELECT'),
         ('upload a new object',       'INSERT'),
         ('overwrite existing object', 'UPDATE'),
         ('update object metadata',    'UPDATE'),
         ('delete an object',          'DELETE')
)
select c.capability,
       c.cmd as command_needed,
       coalesce(string_agg(distinct p.policyname, ', ' order by p.policyname), '(none)')
         as granting_policies,
       case
         when count(p.policyname) > 0 then 'ANON GRANTED BY POLICY'
         when c.cmd = 'SELECT' then 'policy: none — the bucket flag decides reads (see section 8)'
         else 'anon DENIED (no permissive anon/public policy)'
       end as verdict
  from cap c
  left join pg_policies p
    on p.schemaname = 'storage'
   and p.tablename  = 'objects'
   and p.permissive = 'PERMISSIVE'
   and ('anon' = any (p.roles) or 'public' = any (p.roles))
   and (p.cmd = 'ALL' or p.cmd = c.cmd)
   and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
        or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%')
 group by c.capability, c.cmd
 order by 1;

-- 12. Authenticated scoping. For every policy that can reach avatars, is the
--     row constrained to the caller? 'NOT owner-scoped' means any signed-in
--     customer can touch any avatar row — for an INSERT/UPDATE/DELETE policy
--     that includes objects that are not theirs.
select p.policyname,
       p.cmd,
       array_to_string(p.roles, ',') as roles,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%auth.uid()%'
           then 'owner-scoped (auth.uid())'
         else 'NOT owner-scoped'
       end as scoping
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
   and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
        or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%')
 order by 4 desc, 1;
