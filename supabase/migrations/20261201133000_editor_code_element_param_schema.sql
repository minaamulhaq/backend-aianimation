alter table public.editor_code_elements
  add column param_schema jsonb not null default '[]'::jsonb
  check (jsonb_typeof(param_schema) = 'array');
