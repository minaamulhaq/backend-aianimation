create table public.editor_projects (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  title text not null default 'Untitled Editor Project' check (length(trim(title)) between 1 and 120),
  document jsonb not null default '{"version":1,"frame":{"width":1920,"height":1080,"fps":30},"tracks":[],"assets":[]}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index editor_projects_user_updated on public.editor_projects(user_id, updated_at desc);

alter table public.editor_projects enable row level security;
revoke all on public.editor_projects from public, anon, authenticated;
grant all on public.editor_projects to service_role;
