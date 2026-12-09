-- ============================================================================
-- Oasis Clothing — 0006 supplier_id generation (corrected)
--
-- Review of the first draft found these problems, all fixed here:
--   1. It assumed supplier_id was integer-compatible without checking the type.
--      A sequence default on a uuid/text column fails at insert time, far away
--      from the migration.
--   2. It created the sequence only when the column had no default, but did not
--      distinguish "no default" from "identity column", and did not fail when a
--      default existed with no sequence behind it.
--   3. setval(max+1, false) was correct for the empty-table case but was not
--      guarded against NULL ids, and nothing verified the result afterwards.
--   4. It ran after 0003, so the sequence created here never received the
--      USAGE grant that direct supplier inserts need — the manager Add Supplier
--      form would have failed with "permission denied for sequence".
--   5. It did not set NOT NULL or hand ownership to the column, which leaked the
--      sequence if the table were ever rebuilt.
--
-- Ordering note: this file must stay after 0003 because it grants on the
-- sequence it creates.
-- ============================================================================
begin;

do $$
declare
  v_type     text;
  v_identity "char";
  v_default  text;
  v_seq      text;
  v_next     bigint;
  v_max      bigint;
begin
  -- ---- 1. type check ------------------------------------------------------
  select format_type(a.atttypid, a.atttypmod), a.attidentity
    into v_type, v_identity
    from pg_attribute a
   where a.attrelid = 'public.suppliers'::regclass
     and a.attname  = 'supplier_id'
     and not a.attisdropped;

  if v_type is null then
    raise exception 'public.suppliers.supplier_id does not exist; aborting 0006';
  end if;

  if v_type not in ('smallint', 'integer', 'bigint') then
    raise exception 'public.suppliers.supplier_id is %; a sequence default requires an integer type', v_type;
  end if;

  select column_default
    into v_default
    from information_schema.columns
   where table_schema = 'public'
     and table_name   = 'suppliers'
     and column_name  = 'supplier_id';

  select coalesce(max(supplier_id), 0) into v_max from public.suppliers;

  -- ---- 2. no NULL keys may survive ---------------------------------------
  if exists (select 1 from public.suppliers where supplier_id is null) then
    raise exception 'public.suppliers.supplier_id contains NULL values; resolve them before migrating';
  end if;

  -- ---- 3. identity columns need nothing ----------------------------------
  if coalesce(v_identity, '') <> '' then
    raise notice 'suppliers.supplier_id is an identity column (%); no sequence change needed', v_identity;
    return;
  end if;

  v_seq := pg_get_serial_sequence('public.suppliers', 'supplier_id');

  if v_default is null then
    -- No default at all: create (or reuse) a sequence that starts after the
    -- highest existing id.
    if v_seq is null then
      create sequence if not exists public.suppliers_supplier_id_seq;
      v_seq := 'public.suppliers_supplier_id_seq';
      raise notice 'created sequence public.suppliers_supplier_id_seq';
    end if;

    execute format('alter table public.suppliers alter column supplier_id set default nextval(%L::regclass)', v_seq);
    execute format('alter sequence %s owned by public.suppliers.supplier_id', v_seq);

    -- is_called = false, so the very next nextval() returns exactly this value.
    perform setval(v_seq::regclass, greatest(v_max + 1, 1), false);
  else
    -- A default already exists: it must be backed by a real sequence.
    if v_seq is null then
      raise exception
        'suppliers.supplier_id has default % but pg_get_serial_sequence() found no sequence; resolve manually',
        v_default;
    end if;

    -- Never rewind a sequence that is already in use: only lift it when it is
    -- behind the current data (which would cause duplicate keys).
    --
    -- last_value is NOT the next value handed out: after a nextval() the
    -- sequence stores is_called = true and the next value is last_value + 1.
    -- Comparing last_value directly made a re-run fail its own post-check as
    -- soon as the first supplier existed (last_value = max id, but the next
    -- value was max id + 1). The case expression below is the real next value.
    execute format(
      'select case when is_called then last_value + 1 else last_value end from %s', v_seq)
      into v_next;

    if v_next <= v_max then
      perform setval(v_seq::regclass, v_max, true);
      raise notice 'supplier_id sequence was behind the data (next value %, max id %); advanced', v_next, v_max;
    end if;
  end if;

  -- ---- 4. NOT NULL -------------------------------------------------------
  execute 'alter table public.suppliers alter column supplier_id set not null';

  -- ---- 5. verify (without consuming an id) -------------------------------
  -- Compute the value the next nextval() will return without calling it:
  -- last_value when is_called = false, last_value + 1 when it is true.
  execute format(
    'select case when is_called then last_value + 1 else last_value end from %s', v_seq)
    into v_next;

  if v_next <= v_max then
    raise exception 'supplier_id sequence verification failed: next value % <= max id %', v_next, v_max;
  end if;

  raise notice 'suppliers.supplier_id ready; next id will be greater than %', v_max;
end;
$$;

-- Direct inserts from the manager Add Supplier form need sequence access.
do $$
declare
  v_seq text := pg_get_serial_sequence('public.suppliers', 'supplier_id');
begin
  if v_seq is not null then
    execute format('grant usage, select on sequence %s to authenticated', v_seq);
  end if;
end;
$$;

commit;
