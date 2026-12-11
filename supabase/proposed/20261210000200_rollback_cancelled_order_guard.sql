-- ============================================================================
-- Oasis Clothing — ROLLBACK for
-- 20261210000200_cancelled_order_guard.sql
--
-- NOT APPLIED. Restores the exact 0002 body of public.set_order_status():
-- any of Pending, Processing, Completed or Cancelled can move to any other.
--
-- Run only if the guard blocks a legitimate workflow. It re-opens the
-- "Cancelled becomes Completed" path, so it is a last resort.
--
-- What is exact and what is not:
--   * body and comment: EXACT copy of migration 0002 (checked by section 57 of
--     the verify script before the guard is applied)
--   * ACL: MINIMUM. It grants the same shape the guard left (authenticated
--     EXECUTE, anon and PUBLIC denied). If the live ACL before the guard
--     granted anything else, for example EXECUTE to service_role, restore that
--     grant by hand from the pre-migration capture.
--   * no data, policy, table or column is touched
--
-- Safety:
--   * stops if the guard is not installed (nothing to roll back)
--   * stops if cancel_order() exists (20261207000100 installed). That migration
--     owns the current function and already blocks reopening; running this file
--     would remove its restock path too. Restore that migration instead.
--   * stops if the function or table is missing.
--   * no table, row, policy or grant is changed.
-- ============================================================================
begin;

do $$
begin
  if to_regclass('public.orders') is null then
    raise exception 'public.orders is missing. Stop.';
  end if;

  if to_regprocedure('public.set_order_status(bigint, text)') is null then
    raise exception 'public.set_order_status(bigint, text) is missing. Nothing to roll back.';
  end if;

  if to_regprocedure('public.cancel_order(bigint, text)') is not null then
    raise exception
      'cancel_order() exists, so migration 20261207000100 owns this function. This rollback would also remove the restock path. Stop and review that migration instead.';
  end if;

  if pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
       not ilike '%cannot be reopened%' then
    raise exception
      'set_order_status() does not contain the guard. Nothing to roll back, or another body is live. Read the live definition first.';
  end if;
end
$$;

-- Exact 0002 body. No reopening guard.
create or replace function public.set_order_status(p_order_id bigint, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order  public.orders%rowtype;
  v_status text := initcap(btrim(coalesce(p_status, '')));
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  if v_status not in ('Pending', 'Processing', 'Completed', 'Cancelled') then
    raise exception 'Unsupported order status: %', coalesce(p_status, '');
  end if;

  select * into v_order from public.orders o where o.id = p_order_id;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if not public.is_manager_of(v_order.org_id) then
    raise exception 'Not authorized to update this order';
  end if;

  if v_order.status = v_status then
    return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', true);
  end if;

  update public.orders set status = v_status where id = v_order.id;

  return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', false);
end;
$$;

comment on function public.set_order_status(bigint, text) is
  'Manager-only order status change. Restored from migration 20261127000200.';

revoke all on function public.set_order_status(bigint, text) from public, anon;
grant execute on function public.set_order_status(bigint, text) to authenticated;

-- Prove the restored state before commit.
do $$
begin
  if pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
       ilike '%cannot be reopened%' then
    raise exception 'the guard is still in the body. Transaction rolled back.';
  end if;

  if has_function_privilege('anon', 'public.set_order_status(bigint, text)', 'EXECUTE') then
    raise exception 'anon can execute set_order_status(). Transaction rolled back.';
  end if;

  if not has_function_privilege('authenticated', 'public.set_order_status(bigint, text)', 'EXECUTE') then
    raise exception 'authenticated lost EXECUTE on set_order_status(). Transaction rolled back.';
  end if;

  raise notice '0002 body and minimum ACL restored (authenticated EXECUTE; anon and PUBLIC denied)';
end
$$;

commit;
