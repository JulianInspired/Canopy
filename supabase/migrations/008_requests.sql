-- 008: Design requests.
-- Anyone in the workspace can file a request from the Request form; it lands
-- in the Requests inbox, where the design team accepts it (it becomes a
-- project) or declines it. The form can also be embedded on other sites:
-- those submissions come in through the server with the workspace's private
-- request key, and carry the requester's typed name and email instead.

create table if not exists public.requests (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.workspaces (id) on delete cascade,
  title            text not null check (char_length(btrim(title)) between 1 and 200),
  details          text not null default '' check (char_length(details) <= 5000),
  team             text check (team in ('retail', 'ecomm', 'operations', 'marketing')),
  needed_by        date,
  requester_id     uuid references public.profiles (id) on delete set null,
  requester_name   text not null default '' check (char_length(requester_name) <= 120),
  requester_email  text check (char_length(requester_email) <= 254),
  -- How the requester asked for it to be sent, and whether that worked.
  channel          text not null check (channel in ('slack', 'email')),
  delivery         text not null default 'pending' check (delivery in ('pending', 'sent', 'failed', 'not_configured')),
  delivery_error   text,
  status           text not null default 'new' check (status in ('new', 'accepted', 'declined')),
  project_id       uuid references public.projects (id) on delete set null,
  source           text not null default 'app' check (source in ('app', 'embed')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists requests_workspace_idx on public.requests (workspace_id, status, created_at desc);

drop trigger if exists requests_updated_at on public.requests;
create trigger requests_updated_at before update on public.requests
  for each row execute function public.set_updated_at();

alter table public.requests enable row level security;

drop policy if exists "requests: members read" on public.requests;
create policy "requests: members read" on public.requests
  for select to authenticated using (public.is_workspace_member(workspace_id));

-- Members file requests as themselves. Embedded forms go through the server.
drop policy if exists "requests: members insert" on public.requests;
create policy "requests: members insert" on public.requests
  for insert to authenticated
  with check (public.is_workspace_member(workspace_id) and requester_id = (select auth.uid()) and source = 'app');

drop policy if exists "requests: members update" on public.requests;
create policy "requests: members update" on public.requests
  for update to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

drop policy if exists "requests: members delete" on public.requests;
create policy "requests: members delete" on public.requests
  for delete to authenticated using (public.is_workspace_member(workspace_id));

grant select, insert, update, delete on public.requests to authenticated;
grant all on public.requests to service_role;

-- The private key in a workspace's embed link. Owners can reset it, which
-- stops every old embed from working.
alter table public.workspaces
  add column if not exists request_key text not null
  default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

create unique index if not exists workspaces_request_key_idx on public.workspaces (request_key);
