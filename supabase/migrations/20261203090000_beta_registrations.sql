create table public.beta_registrations (
  id uuid primary key default gen_random_uuid(),
  email text not null check (
    length(email) <= 254
    and email = lower(trim(email))
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create unique index beta_registrations_email_unique on public.beta_registrations (email);

alter table public.beta_registrations enable row level security;
revoke all on public.beta_registrations from public, anon, authenticated;
grant insert (email) on public.beta_registrations to service_role;
