create table public.editor_video_exports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.editor_projects(id) on delete cascade,
  user_id text not null references public.users(id) on delete cascade,
  snapshot_hash text not null check (length(snapshot_hash) = 64),
  snapshot jsonb not null,
  status text not null default 'queued' check (status in ('queued', 'rendering', 'completed', 'failed')),
  progress integer not null default 0 check (progress between 0 and 100),
  render_id text,
  output_bucket text,
  output_key text,
  error text,
  source_updated_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index editor_video_exports_owner_recent on public.editor_video_exports(user_id, created_at desc);
create unique index editor_video_exports_one_active_snapshot on public.editor_video_exports(project_id, snapshot_hash)
  where status in ('queued', 'rendering');

alter table public.editor_video_exports enable row level security;
revoke all on public.editor_video_exports from public, anon, authenticated;
grant select on public.editor_video_exports to anon, authenticated;
create policy editor_video_exports_owner_access on public.editor_video_exports
  for select to anon, authenticated
  using ((select auth.jwt()->>'sub') = user_id);
grant all on public.editor_video_exports to service_role;
