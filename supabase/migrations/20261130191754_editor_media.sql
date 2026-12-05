create table public.media (
  id uuid primary key,
  user_id text not null references public.users(id) on delete cascade,
  project_id uuid not null references public.editor_projects(id) on delete cascade,
  kind text not null check (kind in ('video', 'image', 'audio')),
  name text not null check (length(trim(name)) between 1 and 200),
  storage_key text not null unique,
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  duration_sec numeric(12, 4) check (duration_sec is null or duration_sec >= 0),
  thumbnail_key text,
  contact_sheet_key text,
  transcript jsonb,
  transcript_status text not null default 'not_requested' check (transcript_status in ('not_requested', 'queued', 'processing', 'ready', 'failed')),
  contact_sheet_status text not null default 'not_requested' check (contact_sheet_status in ('not_requested', 'queued', 'processing', 'ready', 'failed')),
  transcript_error text,
  contact_sheet_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index media_user_project_created on public.media(user_id, project_id, created_at desc);
create index media_project_kind on public.media(project_id, kind, created_at desc);
alter table public.media enable row level security;
revoke all on public.media from public, anon, authenticated;
grant all on public.media to service_role;

-- Preserve media already embedded in editor documents when moving the library
-- to its canonical table. Existing preview data URLs are intentionally omitted.
insert into public.media (id, user_id, project_id, kind, name, storage_key, content_type, size_bytes, width, height, duration_sec, created_at)
select
  (asset->>'id')::uuid,
  p.user_id,
  p.id,
  case
    when asset->>'contentType' like 'image/%' then 'image'
    when asset->>'contentType' like 'audio/%' then 'audio'
    else 'video'
  end,
  left(coalesce(nullif(trim(asset->>'name'), ''), 'Media'), 200),
  asset->>'key',
  asset->>'contentType',
  greatest(1, coalesce((asset->>'size')::bigint, 1)),
  nullif(asset->>'width', '')::integer,
  nullif(asset->>'height', '')::integer,
  case
    when coalesce((p.document->'frame'->>'fps')::numeric, 0) > 0
      then coalesce((asset->>'durationInFrames')::numeric, 0) / (p.document->'frame'->>'fps')::numeric
    else null
  end,
  coalesce(nullif(asset->>'createdAt', '')::timestamptz, p.created_at)
from public.editor_projects p
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(p.document->'assets') = 'array' then p.document->'assets' else '[]'::jsonb end
) as asset
where asset->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and coalesce(asset->>'key', '') like 'editor/' || p.user_id || '/' || p.id || '/%'
  and coalesce(asset->>'contentType', '') <> ''
on conflict (id) do nothing;
