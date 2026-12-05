alter table public.editor_code_elements
  add column fonts text[] not null default '{}'::text[],
  add column layout text not null default 'callout'
    check (layout in ('full', 'title', 'caption', 'lower-third', 'square', 'callout'));
