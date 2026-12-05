create table public.editor_code_elements (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  category text not null default 'callouts' check (category in ('titles', 'lower-thirds', 'logos', 'backgrounds', 'transitions', 'callouts')),
  code text not null check (octet_length(code) between 1 and 20000),
  default_params jsonb not null default '{}'::jsonb check (jsonb_typeof(default_params) = 'object'),
  default_duration_seconds numeric(8, 3) not null default 4 check (default_duration_seconds > 0 and default_duration_seconds <= 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index editor_code_elements_owner_updated on public.editor_code_elements(user_id, updated_at desc);
alter table public.editor_code_elements enable row level security;
revoke all on public.editor_code_elements from public, anon, authenticated;
grant all on public.editor_code_elements to service_role;
