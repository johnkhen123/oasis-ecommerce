# Avatar storage review and legacy-file cleanup plan

**Status:** proposal only. **No live storage policy, bucket or object was
changed by this pass.** The executable policy revision is
`supabase/proposed/20261204000100_storage_avatars_owner_policies_v2.sql`
(Section 0 read-only, 1A/1B/1C require explicit owner approval).

---

## 1. Live evidence

From the earlier owner preflight and the read-only checks repeated on
7 December 2026:

| Fact | Evidence |
| --- | --- |
| Bucket `avatars` is **public** | v2 preflight recorded `public = true`; no size/MIME limits |
| Three legacy objects have **no owner metadata and no uid first segment** | v2 Section 0.5/0.6 |
| All three are **readable with no credentials at all** | 7 Dec 2026: `HEAD` returned **200** on `/object/public/avatars/<name>` **and** on `/object/avatars/<name>`, with no `apikey` and no `Authorization` header. A nonexistent name and the bucket root both returned **400**, so 200 means "this object exists and is served", not a catch-all. No redirect is involved. |
| All three names are **one stored image** | identical `ETag` and identical `Content-Length` (24,345) on all three. Metadata comparison only; no bytes downloaded. |
| Anonymous clients **cannot enumerate** the names | bucket root is **400**; `profiles_select` is `to authenticated` only, so anon cannot list `avatar_url` values. Exposure is by URL, not by browsing. |
| Exactly one pre-existing policy can reach avatars, and it is the legacy public upload policy | v2 preflight |
| Six objects total: three owned/uid-path, three legacy | v2 preflight |

Legacy object names (relative to the `avatars` bucket):

```
0.04229469341977965.jpg
0.1886278892180553.jpg
1794752475596_w65gdoxyx9.jpg
```

These are **not deleted, overwritten, moved or renamed** by anything in this
pass. Their public reachability is the current privacy exposure.

### 1.1 What actually causes the 200

The bucket flag, not a policy. `storage.buckets.public = true` makes the
storage service serve object bytes to an unauthenticated caller; `object/public/...`
is the documented route for that, and it also answers on `/object/...` here.
No `storage.objects` SELECT policy is involved, so **no policy edit alone can
close the read** — the flag has to change, and changing it is exactly what makes
ownerless objects go dark.

The legacy permissive policy (`Allow public avatar uploads`) is a different
problem: it is what let root-level, ownerless objects be written in the first
place. Whether it also lets an anonymous caller **write, overwrite or delete**
avatar objects decides whether this finding is medium or high, and only Section
0.3/0.4 can answer it. Confirm that before anything else.

---

## 2. Why the private-bucket change is blocked

The safe policy identifies an owner by either:

- `storage.objects.owner` / `owner_id` equalling `auth.uid()`, or
- the first path segment equalling `auth.uid()`.

The three legacy files satisfy neither. Applying a private bucket without
attributing or explicitly acknowledging them would make them unreadable to
everyone **silently**. v2 Section 1B therefore aborts unless every such object
is either owned/uid-path or listed by exact name in
`v_acknowledged_orphans`.

There is a second, app-level effect: `profiles.avatar_url` may store a full
public URL. After the bucket is private that URL no longer loads, so the app
shows the default avatar even though the object still exists. v2 Section 1C
rewrites only owned, URL-shaped values to the object path, which the app signs.

---

## 3. Proposed safe policy

The four policies below are the ones in v2 Section 1B. No `anon` or `PUBLIC`
policy remains. The bucket becomes private, 5 MiB, image MIME types only.

| Policy | Command | Role | Using / WITH CHECK |
| --- | --- | --- | --- |
| `avatars_select_own` | SELECT | authenticated | `bucket_id = 'avatars'` AND (`coalesce(owner_id,owner) = auth.uid()` OR first path segment = `auth.uid()`) |
| `avatars_insert_own` | INSERT | authenticated | path first segment = `auth.uid()` AND (owner is NULL OR owner = `auth.uid()`) |
| `avatars_update_own` | UPDATE | authenticated | USING own-read predicate; WITH CHECK own-path + owner NULL/self |
| `avatars_delete_own` | DELETE | authenticated | own-read predicate |

### Access matrix after apply

| Actor | Read own | Read another user's | Upload to own folder | Upload to another folder | Update/delete another's | Anonymous read/write |
| --- | --- | --- | --- | --- | --- | --- |
| Authenticated owner | **yes** | no | **yes** | no | no | no |
| Other authenticated user | no | no | no (wrong folder) | no | no | no |
| Anonymous | no | no | no | no | no | no |

These are exercised locally in `supabase/tests/migration_harness.mjs`:
anonymous select/insert/update/delete denied; Alice cannot read/update/delete
Bob's object or upload into his folder; Bob cannot touch Alice's; each can
manage their own; a legacy row with only `owner` set is still readable through
`coalesce(owner_id, owner)`.

**Residual risk:** a signed URL, once issued, is a bearer link until it expires.
Keep expiry short and never log it. Do not make the bucket public to work around
a policy mistake.

---

## 4. Cleanup plan for the three legacy files (separate, no deletion now)

Run `supabase/diagnostics/legacy_avatar_objects.sql` first. It is read-only and
prints ownership, stored profile references, optional auth-metadata
references, a per-file verdict, the content fingerprint and every policy that
reaches avatars.

### Decision tree per file

1. **Exactly one stored reference** (`profiles.avatar_url` or auth metadata,
   exact path or URL suffix):
   - pin that user in v2 Section 1A `v_manual_owner` **only after** verifying
     the reference, or let 1A attribute it automatically;
   - do not rename the object;
   - run 1C so the profile stores the object path.
2. **No stored reference**:
   - preferred short-term: list the exact name in 1B
     `v_acknowledged_orphans`; the object stays stored and becomes unreachable
     when the bucket turns private. This closes the public exposure without
     destroying anything.
   - or copy it to a separate private archive bucket and update references
     first (owner work, not part of this proposal).
3. **Two or more references** (ambiguous):
   - leave it unowned, do not guess, and resolve manually. Acknowledge it only
     if the owner accepts it becoming unreachable.
4. **Owner confirms it is junk**:
   - export the object to the owner's archive, confirm no profile/auth
     reference remains, then delete it **with explicit written approval**.
   - Deletion is permanent and is not performed by the assistant.

### Suggested sequence

```
diagnostic (read-only)
  -> 1A (attribute provable files only)
  -> 1C (rewrite owned public URLs to object paths)
  -> 1B (bucket private + four policies; acknowledge remaining orphans)
  -> Section 2 verification (expect PASS, content fingerprint unchanged)
  -> 30-day observation
  -> optional owner-approved retirement of unreferenced files
```

### What must not happen

- Do not delete objects to make 1B pass; acknowledge or attribute them.
- Do not move/rename an object without updating every stored reference first.
- Do not make the bucket public again.
- Do not add a policy that lets `anon` or `PUBLIC` reach `avatars`.
- Do not widen the MIME allowlist or size limit without review.

---

## 5. Verification after owner apply

Run v2 Section 2 and require:

- bucket private, limit set, image-only MIME;
- exactly four `avatars_*_own` policies, authenticated-only;
- no other permissive policy reaches avatars;
- every remaining object is owned or uid-path, or is an acknowledged orphan;
- content fingerprint matches Section 0.8 (ownership changes excluded);
- other buckets unchanged.

Then test in the app with two controlled accounts: A uploads and sees the
avatar; B cannot fetch A's signed URL; signed-out users see the default avatar.
Those live checks remain **NEEDS LIVE VERIFICATION** until the owner applies
1A/1B/1C and supplies two test accounts.
