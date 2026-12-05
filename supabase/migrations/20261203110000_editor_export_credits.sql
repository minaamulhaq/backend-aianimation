alter table public.editor_video_exports
  add column credit_cost integer not null default 0 check (credit_cost in (0, 100)),
  add column credit_status text not null default 'legacy' check (credit_status in ('legacy', 'reserved', 'charged', 'refunded'));

create table public.editor_export_credit_transactions (
  id uuid primary key default gen_random_uuid(),
  export_id uuid not null unique references public.editor_video_exports(id) on delete cascade,
  user_id text not null references public.users(id) on delete cascade,
  credits integer not null check (credits = 100),
  status text not null default 'reserved' check (status in ('reserved', 'charged', 'refunded')),
  balance_after integer not null check (balance_after >= 0),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create index editor_export_credit_transactions_user_created
  on public.editor_export_credit_transactions(user_id, created_at desc);
alter table public.editor_export_credit_transactions enable row level security;
revoke all on public.editor_export_credit_transactions from public, anon, authenticated;
grant all on public.editor_export_credit_transactions to service_role;

create function public.reserve_editor_video_export(
  requested_export_id uuid,
  target_project_id uuid,
  target_user_id text,
  target_snapshot_hash text,
  target_snapshot jsonb,
  target_source_updated_at timestamptz
) returns setof public.editor_video_exports
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_export public.editor_video_exports%rowtype;
  created_export public.editor_video_exports%rowtype;
  current_balance integer;
begin
  perform 1 from public.editor_projects p
    where p.id = target_project_id
      and p.user_id = target_user_id
      and p.updated_at = target_source_updated_at
    for share;
  if not found then
    raise exception 'export_project_revision_changed' using errcode = '40001';
  end if;

  select u.credit into current_balance
    from public.users u where u.id = target_user_id for update;
  if current_balance is null then
    raise exception 'user_account_missing' using errcode = 'P0001';
  end if;

  select e.* into existing_export
    from public.editor_video_exports e
    where e.project_id = target_project_id
      and e.user_id = target_user_id
      and e.snapshot_hash = target_snapshot_hash
      and e.status in ('queued', 'rendering', 'completed')
    order by e.created_at desc
    limit 1
    for update;
  if found then
    return next existing_export;
    return;
  end if;

  if current_balance < 100 then
    raise exception 'insufficient_credits:%', current_balance using errcode = 'P0001';
  end if;

  update public.users set credit = current_balance - 100, updated_at = now()
    where id = target_user_id returning credit into current_balance;

  insert into public.editor_video_exports(
    id, project_id, user_id, snapshot_hash, snapshot, status, progress,
    source_updated_at, credit_cost, credit_status
  ) values (
    requested_export_id, target_project_id, target_user_id, target_snapshot_hash,
    target_snapshot, 'queued', 0, target_source_updated_at, 100, 'reserved'
  ) returning * into created_export;

  insert into public.editor_export_credit_transactions(
    export_id, user_id, credits, status, balance_after
  ) values (requested_export_id, target_user_id, 100, 'reserved', current_balance);

  return next created_export;
end;
$$;

create function public.complete_editor_video_export(
  target_export_id uuid,
  target_user_id text,
  completed_render_id text,
  completed_bucket text,
  completed_key text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_export public.editor_video_exports%rowtype;
begin
  select e.* into current_export from public.editor_video_exports e
    where e.id = target_export_id and e.user_id = target_user_id for update;
  if not found then return false; end if;
  if current_export.status = 'completed' then return true; end if;
  if current_export.status not in ('queued', 'rendering') then return false; end if;

  update public.editor_video_exports set
    status = 'completed', progress = 100, render_id = completed_render_id,
    output_bucket = completed_bucket, output_key = completed_key,
    error = null, credit_status = case when credit_cost = 100 then 'charged' else 'legacy' end,
    updated_at = now()
    where id = target_export_id and user_id = target_user_id;

  update public.editor_export_credit_transactions set status = 'charged', settled_at = now()
    where export_id = target_export_id and user_id = target_user_id and status = 'reserved';
  return true;
end;
$$;

create function public.refund_editor_video_export(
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
  if not found or current_export.status in ('completed', 'failed') then return false; end if;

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

revoke all on function public.reserve_editor_video_export(uuid, uuid, text, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.complete_editor_video_export(uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.refund_editor_video_export(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_editor_video_export(uuid, uuid, text, text, jsonb, timestamptz) to service_role;
grant execute on function public.complete_editor_video_export(uuid, text, text, text, text) to service_role;
grant execute on function public.refund_editor_video_export(uuid, text) to service_role;

notify pgrst, 'reload schema';
