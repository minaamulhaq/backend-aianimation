insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('editor-exports', 'editor-exports', false, 1073741824, array['video/mp4'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
