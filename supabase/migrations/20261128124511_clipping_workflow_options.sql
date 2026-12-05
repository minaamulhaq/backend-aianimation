alter table public.clip_jobs
  drop constraint if exists clip_jobs_ratio_check;

alter table public.clip_jobs
  add constraint clip_jobs_ratio_check
  check (ratio in ('9:16', '1:1', '16:9'));

alter table public.clip_jobs
  add column if not exists duration_range text not null default '30-60'
    check (duration_range in ('30-45', '30-60', '45-60')),
  add column if not exists caption_style text not null default 'auto'
    check (caption_style in ('auto', 'minimal', 'bold', 'classic')),
  add column if not exists instructions text
    check (instructions is null or char_length(instructions) <= 300);
