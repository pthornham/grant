-- Keep in Touch – database setup
-- Run this once in Supabase: SQL Editor → New query → paste → Run.
-- It's safe to run again; it won't delete anything.

-- Contacts ------------------------------------------------------------
create table if not exists public.contacts (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name             text not null,
  kind             text not null default 'friend' check (kind in ('business', 'friend', 'family')),
  company          text default '',
  title            text default '',
  phone            text default '',
  email            text default '',
  birthday         text default '',          -- "YYYY-MM-DD" or "MM-DD"
  frequency_days   integer not null default 30 check (frequency_days >= 0),
  response_status  text not null default 'none' check (response_status in ('none', 'waiting', 'your_turn', 'replied')),
  last_contact     date,
  notes            text default '',
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Allow the Family type (for databases created before it was added)
alter table public.contacts drop constraint if exists contacts_kind_check;
alter table public.contacts add constraint contacts_kind_check check (kind in ('business', 'friend', 'family'));

create index if not exists contacts_user_idx on public.contacts (user_id);

-- Conversation log ----------------------------------------------------
create table if not exists public.interactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  contact_id  uuid not null references public.contacts (id) on delete cascade,
  date        date not null default current_date,
  channel     text default '',
  summary     text default '',
  created_at  timestamptz not null default now()
);

create index if not exists interactions_contact_idx on public.interactions (contact_id, date desc);

-- Keep updated_at current ---------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists contacts_touch on public.contacts;
create trigger contacts_touch before update on public.contacts
  for each row execute function public.touch_updated_at();

-- Let signed-in users reach the tables through the app ---------------------
-- (Newer Supabase projects don't do this automatically. The rules below
-- still limit each user to their own rows. Signed-out visitors get nothing.)
grant select, insert, update, delete on table public.contacts to authenticated;
grant select, insert, update, delete on table public.interactions to authenticated;

-- Privacy: each signed-in user sees and changes only their own rows -----
alter table public.contacts enable row level security;
alter table public.interactions enable row level security;

drop policy if exists "Own contacts" on public.contacts;
create policy "Own contacts" on public.contacts
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Own interactions" on public.interactions;
create policy "Own interactions" on public.interactions
  for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.contacts c where c.id = contact_id and c.user_id = auth.uid())
  );
