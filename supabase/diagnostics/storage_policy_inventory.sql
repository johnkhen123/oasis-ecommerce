-- ============================================================================
-- Oasis Clothing — READ-ONLY: storage policy & bucket inventory
-- ============================================================================
-- Safe to run as often as you like: every statement is a SELECT. Nothing is
-- created, altered, dropped, inserted or deleted.
--
-- Run this in the SQL editor BEFORE applying any storage change, so the current
-- state is on record, and again afterwards to compare. It answers the four
-- questions the avatars policies depend on:
--
--   1. which ownership column storage.objects really has (`owner_id` text is
--      current, `owner` uuid is deprecated, some projects have both);
--   2. every policy on storage.objects, its command, roles and condition —
--      product-images and any other bucket included;
--   3. which buckets each policy can actually reach (a policy with no bucket_id
--      filter reaches EVERY bucket, avatars included);
--   4. whether the avatars bucket is private and what limits it carries.
--
-- Interpretation:
--   * "reaches avatars? = YES" on a policy that is not one of the four
--     avatars_*_own rows is a hole: storage policies are permissive by default
--     and OR-ed together, so one such policy defeats all four owner policies.
--   * "bucket filter? = NO" means the policy applies to every bucket. It cannot
--     be dropped without revoking the other buckets too.
-- ============================================================================

-- ---------------------------------------------------------------- 1. columns --
select a.attname                        as column_name,
       format_type(a.atttypid, a.atttypmod) as column_type,
       a.attnotnull                     as not_null,
       col_description(a.attrelid, a.attnum) as comment
  from pg_attribute a
 where a.attrelid = to_regclass('storage.objects')
   and a.attname in ('owner', 'owner_id', 'bucket_id', 'name')
   and not a.attisdropped
 order by a.attname;

-- ----------------------------------------------------------------- 2. buckets --
select b.id,
       b.name,
       b.public,
       b.file_size_limit,
       b.allowed_mime_types,
       b.created_at,
       (select count(*) from storage.objects o where o.bucket_id = b.id) as object_count
  from storage.buckets b
 order by b.id;

-- ------------------------------------------------------- 3. every storage policy --
select p.policyname,
       p.cmd,
       p.permissive,
       array_to_string(p.roles, ',')                       as roles,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
           then 'NO — applies to EVERY bucket'
         else 'yes'
       end                                                 as bucket_filter,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
           then 'YES'
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
           then 'YES (bucket-wide)'
         else 'no'
       end                                                 as reaches_avatars,
       coalesce((
         select string_agg(b.id, ', ' order by b.id)
           from storage.buckets b
          where coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%' || b.id || '%'
       ), '-')                                             as buckets_named,
       coalesce(p.qual, '(none)')                          as using_expression,
       coalesce(p.with_check, '(none)')                    as with_check_expression
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
 order by p.policyname;

-- --------------------------------------------------- 4. the expected four, if any --
select policyname, cmd, array_to_string(roles, ',') as roles,
       coalesce(qual, '(none)')        as using_expression,
       coalesce(with_check, '(none)')  as with_check_expression
  from pg_policies
 where schemaname = 'storage'
   and tablename  = 'objects'
   and policyname in ('avatars_select_own', 'avatars_insert_own',
                      'avatars_update_own', 'avatars_delete_own')
 order by policyname;

-- ------------------------------------------------- 5. what still reaches avatars --
-- One row per offending policy. Empty = only the four owner policies apply.
-- `problem` says which of the three unsafe shapes it is, which is what decides
-- whether it can be dropped (avatars-scoped) or must be split first
-- (names another bucket / bucket-wide).
select p.policyname,
       p.cmd,
       array_to_string(p.roles, ',') as roles,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
           then 'bucket-wide: must be split per bucket before it can be removed'
         when exists (
                select 1 from storage.buckets b
                 where b.id <> 'avatars'
                   and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%' || b.id || '%'
              )
           then 'spans avatars AND another bucket: must be split per bucket'
         else 'avatars-scoped: safe to drop and replace with the four owner policies'
       end as problem
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
   and p.policyname not in ('avatars_select_own', 'avatars_insert_own',
                            'avatars_update_own', 'avatars_delete_own')
   and p.permissive = 'PERMISSIVE'
   and (
        coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
     or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
       )
 order by p.policyname;

-- ------------------------------------------- 6. who owns the objects already there --
-- Shows whether existing avatar objects carry owner_id, which is what the owner
-- policies read. `objects_without_owner` must be 0 for every user whose photo
-- has to stay visible after the fix.
select o.bucket_id,
       split_part(o.name, '/', 1)                        as first_path_segment,
       count(*)                                          as objects,
       count(*) filter (where coalesce(o.owner_id, o.owner::text) is null) as objects_without_owner,
       min(o.created_at)                                 as oldest,
       max(o.created_at)                                 as newest
  from storage.objects o
 group by o.bucket_id, split_part(o.name, '/', 1)
 order by o.bucket_id, first_path_segment;
