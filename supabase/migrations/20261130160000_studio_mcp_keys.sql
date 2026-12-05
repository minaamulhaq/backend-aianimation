create table public.editor_agent_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  token_prefix text not null unique,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  request_window_started_at timestamptz not null default now(),
  request_count integer not null default 0 check (request_count >= 0),
  revoked_at timestamptz
);

create index editor_agent_api_keys_user_created on public.editor_agent_api_keys(user_id, created_at desc);
alter table public.editor_agent_api_keys enable row level security;
revoke all on public.editor_agent_api_keys from public, anon, authenticated;
grant all on public.editor_agent_api_keys to service_role;

create table public.editor_agent_sessions (
  user_id text primary key references public.users(id) on delete cascade,
  project_id uuid references public.editor_projects(id) on delete cascade,
  selected_clip_id text,
  selected_overlay_id text,
  updated_at timestamptz not null default now()
);

create index editor_agent_sessions_project on public.editor_agent_sessions(project_id) where project_id is not null;
alter table public.editor_agent_sessions enable row level security;
revoke all on public.editor_agent_sessions from public, anon, authenticated;
grant all on public.editor_agent_sessions to service_role;

create or replace function public.consume_editor_agent_request(p_key_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  current_count integer;
begin
  update public.editor_agent_api_keys
  set request_count = case
        when request_window_started_at <= clock_timestamp() - interval '1 minute' then 1
        else request_count + 1
      end,
      request_window_started_at = case
        when request_window_started_at <= clock_timestamp() - interval '1 minute' then clock_timestamp()
        else request_window_started_at
      end,
      last_used_at = clock_timestamp()
  where id = p_key_id
    and revoked_at is null
    and (expires_at is null or expires_at > clock_timestamp())
  returning request_count into current_count;

  if not found then return false; end if;
  return current_count <= 120;
end;
$$;

revoke all on function public.consume_editor_agent_request(uuid) from public, anon, authenticated;
grant execute on function public.consume_editor_agent_request(uuid) to service_role;
