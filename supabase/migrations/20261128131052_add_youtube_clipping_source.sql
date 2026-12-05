alter table public.clip_jobs
  alter column source_size drop not null;

alter table public.clip_jobs
  drop constraint if exists clip_jobs_source_size_check,
  add constraint clip_jobs_source_size_check
    check (source_size is null or source_size between 1 and 524288000),
  add column if not exists source_url text,
  add constraint clip_jobs_youtube_source_url_check
    check (source_url is null or source_url ~ '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}$'),
  add constraint clip_jobs_source_kind_check
    check ((source_url is null) = (source_size is not null));
