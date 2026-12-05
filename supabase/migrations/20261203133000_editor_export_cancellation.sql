alter table public.editor_video_exports
  drop constraint editor_video_exports_status_check;

alter table public.editor_video_exports
  add constraint editor_video_exports_status_check
  check (status in ('queued', 'rendering', 'completed', 'failed', 'cancelled'));

create or replace function public.refund_editor_video_export(
  target_export_id uuid,
  failure_message text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_export public.editor_video_exports%rowtype;
  reserved_transaction public.editor_export_credit_transactions%rowtype;
  new_balance integer;
  was_refunded boolean := false;
  final_message text := left(coalesce(nullif(trim(failure_message), ''), 'The editor export failed.'), 800);
begin
  select e.* into current_export from public.editor_video_exports e
    where e.id = target_export_id for update;
  if not found or current_export.status in ('completed', 'failed', 'cancelled') then return false; end if;

  select t.* into reserved_transaction from public.editor_export_credit_transactions t
    where t.export_id = target_export_id and t.status = 'reserved' for update;
  if found then
    update public.users set credit = credit + reserved_transaction.credits, updated_at = now()
      where id = reserved_transaction.user_id returning credit into new_balance;
    if new_balance is null then raise exception 'export_credit_owner_missing' using errcode = 'P0001'; end if;
    update public.editor_export_credit_transactions set
      status = 'refunded', balance_after = new_balance, settled_at = now()
      where id = reserved_transaction.id and status = 'reserved';
    was_refunded := true;
    final_message := left(final_message || ' 100 credits were refunded.', 1000);
  end if;

  update public.editor_video_exports set
    status = 'failed', error = final_message,
    credit_status = case when was_refunded then 'refunded' else credit_status end,
    updated_at = now()
    where id = target_export_id;
  return was_refunded;
end;
$$;

create function public.cancel_editor_video_export(target_export_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_export public.editor_video_exports%rowtype;
  reserved_transaction public.editor_export_credit_transactions%rowtype;
  new_balance integer;
  was_refunded boolean := false;
begin
  select e.* into current_export from public.editor_video_exports e
    where e.id = target_export_id for update;
  if not found or current_export.status not in ('queued', 'rendering') then return false; end if;

  select t.* into reserved_transaction from public.editor_export_credit_transactions t
    where t.export_id = target_export_id and t.status = 'reserved' for update;
  if found then
    update public.users set credit = credit + reserved_transaction.credits, updated_at = now()
      where id = reserved_transaction.user_id returning credit into new_balance;
    if new_balance is null then raise exception 'export_credit_owner_missing' using errcode = 'P0001'; end if;
    update public.editor_export_credit_transactions set
      status = 'refunded', balance_after = new_balance, settled_at = now()
      where id = reserved_transaction.id and status = 'reserved';
    was_refunded := true;
  end if;

  update public.editor_video_exports set
    status = 'cancelled',
    error = case when was_refunded then 'Export cancelled. 100 credits were refunded.' else 'Export cancelled.' end,
    credit_status = case when was_refunded then 'refunded' else credit_status end,
    updated_at = now()
    where id = target_export_id;
  return true;
end;
$$;

revoke all on function public.cancel_editor_video_export(uuid) from public, anon, authenticated;
grant execute on function public.cancel_editor_video_export(uuid) to service_role;

notify pgrst, 'reload schema';
