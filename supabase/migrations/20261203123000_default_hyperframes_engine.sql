alter table public.projects
  alter column video_engine set default 'hyperframes';

alter table public.project_generations
  alter column video_engine set default 'hyperframes';

alter table public.project_video_versions
  alter column video_engine set default 'hyperframes';
