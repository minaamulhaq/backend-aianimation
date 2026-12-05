create table public.editor_agent_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  project_id uuid not null references public.editor_projects(id) on delete cascade,
  base_updated_at timestamptz not null,
  proposed_document jsonb not null,
  change_summary text not null,
  status text not null default 'pending' check (status in ('pending', 'applied', 'discarded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  applied_at timestamptz
);

create unique index editor_agent_drafts_one_pending_per_project
  on public.editor_agent_drafts(user_id, project_id)
  where status = 'pending';
create index editor_agent_drafts_user_updated
  on public.editor_agent_drafts(user_id, updated_at desc);

alter table public.editor_agent_drafts enable row level security;
revoke all on public.editor_agent_drafts from public, anon, authenticated;
grant all on public.editor_agent_drafts to service_role;

create or replace function public.apply_editor_agent_draft(
  p_draft_id uuid,
  p_user_id text,
  p_project_id uuid,
  p_base_updated_at timestamptz,
  p_proposed_document jsonb
) returns boolean
language plpgsql
set search_path = ''
as $$
declare
  updated_count integer;
begin
  update public.editor_projects
  set document = p_proposed_document,
      updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')
  where id = p_project_id
    and user_id = p_user_id
    and updated_at = p_base_updated_at;

  get diagnostics updated_count = row_count;
  if updated_count = 0 then
    return false;
  end if;

  update public.editor_agent_drafts
  set status = 'applied', applied_at = clock_timestamp(), updated_at = clock_timestamp()
  where id = p_draft_id
    and project_id = p_project_id
    and user_id = p_user_id
    and status = 'pending';

  if not found then
    raise exception 'Draft is no longer pending';
  end if;
  return true;
end;
$$;

revoke all on function public.apply_editor_agent_draft(uuid, text, uuid, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.apply_editor_agent_draft(uuid, text, uuid, timestamptz, jsonb) to service_role;

notify pgrst, 'reload schema';
