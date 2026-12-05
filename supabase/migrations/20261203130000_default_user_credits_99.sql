alter table public.users alter column credit set default 99;

drop policy if exists clerk_user_create on public.users;
create policy clerk_user_create on public.users for insert to authenticated
with check (id = (select auth.jwt()->>'sub') and credit = 99);
