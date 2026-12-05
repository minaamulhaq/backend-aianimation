alter table public.editor_agent_api_keys
  add column if not exists request_window_started_at timestamptz not null default now(),
  add column if not exists request_count integer not null default 0;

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

notify pgrst, 'reload schema';
