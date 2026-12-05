alter table public.clip_jobs
  drop constraint if exists clip_jobs_duration_range_check;

alter table public.clip_jobs
  add constraint clip_jobs_duration_range_check
    check (duration_range in ('30-45', '30-60', '45-60', '60-90', '90-120'));
