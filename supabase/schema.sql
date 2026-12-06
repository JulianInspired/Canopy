-- =============================================================================
-- Canopy - Supabase schema
-- Paste this whole file into Supabase > SQL Editor > New query > Run.
-- It is written to run once on a fresh project.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
create type public.workspace_role    as enum ('owner', 'member');
create type public.asset_status      as enum ('draft', 'in_review', 'changes_requested', 'approved');
-- Order matters: view < comment < approve (used for permission comparisons).
create type public.share_permission  as enum ('view', 'comment', 'approve');
create type public.approval_decision as enum ('approved', 'changes_requested');

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text,
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 80),
  created_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  role         public.workspace_role not null default 'member',
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

-- Pending invites (also migration 012). People who already have an account
-- are added straight away instead; see invite_to_workspace().
create table public.workspace_invites (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email        text not null check (
                 email = lower(btrim(email))
                 and char_length(email) <= 254
                 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
               ),
  role         public.workspace_role not null default 'member',
  invited_by   uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (workspace_id, email)
);

create table public.folders (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 80),
  position     double precision not null default extract(epoch from now()),
  created_at   timestamptz not null default now(),
  unique (id, workspace_id)
);

create table public.projects (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  folder_id    uuid,
  name         text not null check (char_length(name) between 1 and 120),
  description  text not null default '',
  brief        text not null default '',
  created_by   uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- A project's folder must live in the same workspace. Deleting a folder
  -- un-files its projects instead of deleting them.
  foreign key (folder_id, workspace_id)
    references public.folders (id, workspace_id) on delete set null (folder_id)
);

create table public.assets (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 200),
  status      public.asset_status not null default 'draft',
  position    double precision not null default extract(epoch from now()),
  created_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, project_id)
);

create table public.asset_versions (
  id             uuid primary key default gen_random_uuid(),
  asset_id       uuid not null references public.assets (id) on delete cascade,
  version_number int  not null,
  storage_path   text not null unique,
  mime_type      text not null,
  width          int,
  height         int,
  file_size      bigint,
  created_by     uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (asset_id, version_number),
  unique (id, asset_id)
);

create table public.comments (
  id           uuid primary key default gen_random_uuid(),
  asset_id     uuid not null references public.assets (id) on delete cascade,
  version_id   uuid not null,
  parent_id    uuid references public.comments (id) on delete cascade,
  pin_number   int,
  x_percent    double precision check (x_percent between 0 and 100),
  y_percent    double precision check (y_percent between 0 and 100),
  body         text not null check (char_length(body) between 1 and 5000),
  resolved     boolean not null default false,
  resolved_by  uuid references public.profiles (id) on delete set null,
  resolved_at  timestamptz,
  author_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (version_id, asset_id) references public.asset_versions (id, asset_id) on delete cascade,
  -- Root comments are pins and need coordinates; replies inherit their parent's.
  check (parent_id is not null or (x_percent is not null and y_percent is not null))
);

create table public.share_links (
  id                 uuid primary key default gen_random_uuid(),
  share_token        text not null unique default replace(gen_random_uuid()::text, '-', ''),
  project_id         uuid not null references public.projects (id) on delete cascade,
  asset_id           uuid,
  permission_level   public.share_permission not null default 'comment',
  restrict_to_emails boolean not null default false,
  allowed_emails     text[] not null default '{}',
  label              text,
  is_active          boolean not null default true,
  expires_at         timestamptz,
  created_by         uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at         timestamptz not null default now(),
  -- An asset-scoped link must point at an asset inside the same project.
  foreign key (asset_id, project_id) references public.assets (id, project_id) on delete cascade
);

create table public.approvals (
  id            uuid primary key default gen_random_uuid(),
  asset_id      uuid not null references public.assets (id) on delete cascade,
  version_id    uuid references public.asset_versions (id) on delete set null,
  user_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  decision      public.approval_decision not null,
  note          text check (note is null or char_length(note) <= 2000),
  share_link_id uuid references public.share_links (id) on delete set null,
  created_at    timestamptz not null default now()
);

create table public.activity (
  id          bigint generated always as identity primary key,
  project_id  uuid not null references public.projects (id) on delete cascade,
  asset_id    uuid references public.assets (id) on delete cascade,
  actor_id    uuid references public.profiles (id) on delete set null,
  kind        text not null,
  meta        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Indexes
-- -----------------------------------------------------------------------------
create index on public.workspace_members (user_id);
create index workspace_invites_email_idx on public.workspace_invites (email);
create index on public.folders (workspace_id);
create index on public.projects (workspace_id);
create index on public.projects (folder_id);
create index on public.assets (project_id);
create index on public.asset_versions (asset_id);
create index on public.comments (asset_id);
create index on public.comments (version_id);
create index on public.comments (parent_id);
create index on public.comments (author_id);
create index on public.approvals (asset_id);
create index on public.approvals (user_id);
create index on public.share_links (project_id);
create index on public.share_links (asset_id);
create index on public.activity (project_id, created_at desc);

-- -----------------------------------------------------------------------------
-- Data API access
-- Newer Supabase projects don't grant table access to the API roles by default.
-- Signed-in users get table privileges here; Row Level Security (below) still
-- decides which rows they can see or change. Guests ("anon") get no table
-- access at all - they only call the share_* functions.
-- -----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
-- Invites are created only through invite_to_workspace(); owners read and revoke them.
revoke all on public.workspace_invites from anon, authenticated;
grant select, delete on public.workspace_invites to authenticated;

-- -----------------------------------------------------------------------------
-- Access helpers (SECURITY DEFINER so RLS policies can call them without
-- recursing into each other's policies)
-- -----------------------------------------------------------------------------
create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_workspace_owner(p_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

create or replace function public.can_access_project(p_project_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    join public.workspace_members m on m.workspace_id = p.workspace_id
    where p.id = p_project_id and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.can_access_asset(p_asset_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assets a
    join public.projects p on p.id = a.project_id
    join public.workspace_members m on m.workspace_id = p.workspace_id
    where a.id = p_asset_id and m.user_id = (select auth.uid())
  );
$$;

-- Storage objects live at "<workspace_id>/<project_id>/<asset_id>/<version_id>.<ext>".
create or replace function public.can_access_storage_path(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.user_id = (select auth.uid()) and m.workspace_id::text = split_part(p_name, '/', 1)
  );
$$;

-- You can see a profile if it's yours, you share a workspace, or that person
-- commented on / approved something you can access.
create or replace function public.can_view_profile(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user_id = (select auth.uid())
    or exists (
      select 1 from public.workspace_members a
      join public.workspace_members b on b.workspace_id = a.workspace_id
      where a.user_id = (select auth.uid()) and b.user_id = p_user_id
    )
    or exists (
      select 1 from public.comments c
      where c.author_id = p_user_id and public.can_access_asset(c.asset_id)
    )
    or exists (
      select 1 from public.approvals ap
      where ap.user_id = p_user_id and public.can_access_asset(ap.asset_id)
    );
$$;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.workspaces        enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.folders           enable row level security;
alter table public.projects          enable row level security;
alter table public.assets            enable row level security;
alter table public.asset_versions    enable row level security;
alter table public.comments          enable row level security;
alter table public.share_links       enable row level security;
alter table public.approvals         enable row level security;
alter table public.activity          enable row level security;

-- profiles
create policy "profiles: read related" on public.profiles
  for select to authenticated using (public.can_view_profile(id));
create policy "profiles: update self" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- workspaces (creation goes through create_workspace() so the owner row exists)
create policy "workspaces: members read" on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));
create policy "workspaces: owners update" on public.workspaces
  for update to authenticated using (public.is_workspace_owner(id));
create policy "workspaces: owners delete" on public.workspaces
  for delete to authenticated using (public.is_workspace_owner(id));

-- workspace_members
create policy "members: read co-members" on public.workspace_members
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy "members: owners add" on public.workspace_members
  for insert to authenticated with check (public.is_workspace_owner(workspace_id));
create policy "members: owners remove or self leave" on public.workspace_members
  for delete to authenticated using (public.is_workspace_owner(workspace_id) or user_id = (select auth.uid()));

-- workspace_invites: only owners see and revoke them. Invitees never read this
-- table; the sign-in trigger uses up their invite for them.
create policy "invites: owners read" on public.workspace_invites
  for select to authenticated using (public.is_workspace_owner(workspace_id));
create policy "invites: owners revoke" on public.workspace_invites
  for delete to authenticated using (public.is_workspace_owner(workspace_id));

-- folders
create policy "folders: members all" on public.folders
  for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

-- projects
create policy "projects: members all" on public.projects
  for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

-- assets
create policy "assets: members all" on public.assets
  for all to authenticated
  using (public.can_access_project(project_id))
  with check (public.can_access_project(project_id));

-- asset_versions
create policy "versions: members read" on public.asset_versions
  for select to authenticated using (public.can_access_asset(asset_id));
create policy "versions: members insert" on public.asset_versions
  for insert to authenticated with check (public.can_access_asset(asset_id));
create policy "versions: members delete" on public.asset_versions
  for delete to authenticated using (public.can_access_asset(asset_id));

-- comments
create policy "comments: members read" on public.comments
  for select to authenticated using (public.can_access_asset(asset_id));
create policy "comments: members insert as self" on public.comments
  for insert to authenticated
  with check (public.can_access_asset(asset_id) and author_id = (select auth.uid()));
create policy "comments: members update" on public.comments
  for update to authenticated using (public.can_access_asset(asset_id));
create policy "comments: authors delete" on public.comments
  for delete to authenticated using (author_id = (select auth.uid()));

-- share_links
create policy "share_links: members all" on public.share_links
  for all to authenticated
  using (public.can_access_project(project_id))
  with check (public.can_access_project(project_id));

-- approvals
create policy "approvals: members read" on public.approvals
  for select to authenticated using (public.can_access_asset(asset_id));
create policy "approvals: members insert as self" on public.approvals
  for insert to authenticated
  with check (public.can_access_asset(asset_id) and user_id = (select auth.uid()));

-- activity (written only by triggers)
create policy "activity: members read" on public.activity
  for select to authenticated using (public.can_access_project(project_id));

-- -----------------------------------------------------------------------------
-- Triggers: sign-up, invites and members (invites: also migration 012)
-- Invites only count for a confirmed email address (Google sign-ins are), so
-- nobody can claim one by signing up with someone else's address.
-- -----------------------------------------------------------------------------

-- A workspace always keeps at least one owner. Deleting the whole workspace,
-- or a person's account, still removes their rows.
create or replace function public.guard_last_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner'
     and exists (select 1 from public.workspaces w where w.id = old.workspace_id)
     and exists (select 1 from public.profiles p where p.id = old.user_id)
     and not exists (
       select 1 from public.workspace_members m
        where m.workspace_id = old.workspace_id and m.role = 'owner' and m.user_id <> old.user_id
     ) then
    raise exception 'A workspace needs at least one owner' using errcode = '42501';
  end if;
  return old;
end;
$$;

create trigger workspace_members_keep_owner before delete on public.workspace_members
  for each row execute function public.guard_last_owner();

-- Someone who signed in before they were invited got an empty workspace of
-- their own. Once they're in a real one, it's removed if they never used it:
-- just them in it, and no projects, folders or requests (requests: migration
-- 008). Never their last one.
create or replace function public.drop_unused_personal_workspaces(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.workspaces w
   where w.created_by = p_user
     and exists (
       select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = p_user and m.role = 'owner'
     )
     and not exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id <> p_user)
     and not exists (select 1 from public.projects p where p.workspace_id = w.id)
     and not exists (select 1 from public.folders f where f.workspace_id = w.id)
     and not exists (select 1 from public.requests r where r.workspace_id = w.id)
     and exists (select 1 from public.workspace_members m where m.user_id = p_user and m.workspace_id <> w.id);
end;
$$;

-- Join every workspace this email was invited to, using up the invites.
-- Returns how many were joined. The callers check the email is confirmed.
create or replace function public.accept_workspace_invites(p_user uuid, p_email text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_joined integer;
begin
  with used as (
    delete from public.workspace_invites i where i.email = lower(p_email) returning i.workspace_id, i.role
  ), joined as (
    insert into public.workspace_members (workspace_id, user_id, role)
    select u.workspace_id, p_user, u.role from used u
    on conflict (workspace_id, user_id) do nothing
    returning workspace_id
  )
  select count(*) into v_joined from joined;

  if v_joined > 0 then
    perform public.drop_unused_personal_workspaces(p_user);
  end if;
  return v_joined;
end;
$$;

-- First sign-in: a profile, then the invited workspaces, or else a personal
-- workspace. If the email is confirmed a moment after the account is created,
-- handle_user_confirmed() below does the joining.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_name text := coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name');
  v_ws   uuid;
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    lower(new.email),
    v_name,
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture')
  )
  on conflict (id) do nothing;

  if new.email_confirmed_at is not null then
    if public.accept_workspace_invites(new.id, new.email) > 0 then
      return new;
    end if;
  end if;
  -- Invited, but the email isn't confirmed yet: no empty workspace to tidy up later.
  if exists (select 1 from public.workspace_invites i where i.email = lower(new.email)) then
    return new;
  end if;

  insert into public.workspaces (name, created_by)
  values (coalesce(split_part(v_name, ' ', 1) || '''s Studio', 'My Studio'), new.id)
  returning id into v_ws;

  insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, new.id, 'owner');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.handle_user_confirmed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null
     and (old.email_confirmed_at is null or new.email is distinct from old.email) then
    perform public.accept_workspace_invites(new.id, new.email);
  end if;
  return new;
end;
$$;

create trigger on_auth_user_confirmed
  after update of email_confirmed_at, email on auth.users
  for each row execute function public.handle_user_confirmed();

-- Keep name/avatar fresh: Google refreshes user metadata on every sign-in.
create or replace function public.handle_user_updated()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set
    email      = lower(new.email),
    full_name  = coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', full_name),
    avatar_url = coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', avatar_url),
    updated_at = now()
  where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_updated
  after update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_user_updated();

-- -----------------------------------------------------------------------------
-- Triggers: bookkeeping
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();
create trigger assets_updated_at before update on public.assets
  for each row execute function public.set_updated_at();

-- Auto-number versions per asset (v1, v2, v3 ...) and bump the asset.
create or replace function public.assign_version_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext(new.asset_id::text));
  select coalesce(max(v.version_number), 0) + 1 into new.version_number
  from public.asset_versions v where v.asset_id = new.asset_id;
  update public.assets set updated_at = now() where id = new.asset_id;
  return new;
end;
$$;

create trigger asset_versions_number before insert on public.asset_versions
  for each row execute function public.assign_version_number();

-- Pins are numbered per version; replies inherit their thread's asset/version.
create or replace function public.prepare_comment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_parent public.comments%rowtype;
begin
  if new.parent_id is not null then
    select * into v_parent from public.comments where id = new.parent_id;
    if not found then
      raise exception 'Parent comment not found';
    end if;
    -- Flatten threads: replies always hang off the root pin.
    if v_parent.parent_id is not null then
      new.parent_id := v_parent.parent_id;
    end if;
    new.asset_id   := v_parent.asset_id;
    new.version_id := v_parent.version_id;
    new.pin_number := null;
    new.x_percent  := null;
    new.y_percent  := null;
  else
    perform pg_advisory_xact_lock(hashtext(new.version_id::text));
    select coalesce(max(c.pin_number), 0) + 1 into new.pin_number
    from public.comments c where c.version_id = new.version_id and c.parent_id is null;
  end if;
  new.resolved := false;
  return new;
end;
$$;

create trigger comments_prepare before insert on public.comments
  for each row execute function public.prepare_comment();

create or replace function public.guard_comment_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Structural columns are immutable.
  new.asset_id   := old.asset_id;
  new.version_id := old.version_id;
  new.parent_id  := old.parent_id;
  new.pin_number := old.pin_number;
  new.author_id  := old.author_id;
  new.created_at := old.created_at;

  if new.body is distinct from old.body and old.author_id is distinct from auth.uid() then
    raise exception 'Only the author can edit a comment';
  end if;

  if new.resolved is distinct from old.resolved then
    new.resolved_by := case when new.resolved then auth.uid() else null end;
    new.resolved_at := case when new.resolved then now() else null end;
  else
    new.resolved_by := old.resolved_by;
    new.resolved_at := old.resolved_at;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger comments_guard before update on public.comments
  for each row execute function public.guard_comment_update();

-- An approval decision moves the asset's status along with it.
create or replace function public.apply_approval_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- The approval itself is logged; skip the duplicate "status changed" entry.
  perform set_config('proofy.skip_status_activity', 'on', true);
  update public.assets
     set status = case new.decision
                    when 'approved' then 'approved'::public.asset_status
                    else 'changes_requested'::public.asset_status
                  end
   where id = new.asset_id;
  perform set_config('proofy.skip_status_activity', 'off', true);
  return new;
end;
$$;

create trigger approvals_apply_status after insert on public.approvals
  for each row execute function public.apply_approval_status();

-- -----------------------------------------------------------------------------
-- Triggers: activity log
-- -----------------------------------------------------------------------------
create or replace function public.log_activity(
  p_asset_id uuid, p_kind text, p_meta jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_project uuid;
begin
  select project_id into v_project from public.assets where id = p_asset_id;
  if v_project is null then return; end if;
  insert into public.activity (project_id, asset_id, actor_id, kind, meta)
  values (v_project, p_asset_id, auth.uid(), p_kind, coalesce(p_meta, '{}'::jsonb));
end;
$$;

revoke all on function public.log_activity(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.activity_on_version()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.log_activity(
    new.asset_id,
    case when new.version_number = 1 then 'creative_added' else 'version_added' end,
    jsonb_build_object('version_id', new.id, 'version_number', new.version_number)
  );
  return new;
end;
$$;

create trigger activity_versions after insert on public.asset_versions
  for each row execute function public.activity_on_version();

create or replace function public.activity_on_comment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_activity(
      new.asset_id,
      case when new.parent_id is null then 'comment_added' else 'reply_added' end,
      jsonb_build_object(
        'comment_id', coalesce(new.parent_id, new.id),
        'pin_number', coalesce(new.pin_number, (select pin_number from public.comments where id = new.parent_id)),
        'excerpt', left(new.body, 140)
      )
    );
  elsif new.resolved is distinct from old.resolved and new.parent_id is null then
    perform public.log_activity(
      new.asset_id,
      case when new.resolved then 'comment_resolved' else 'comment_reopened' end,
      jsonb_build_object('comment_id', new.id, 'pin_number', new.pin_number)
    );
  end if;
  return new;
end;
$$;

create trigger activity_comments after insert or update on public.comments
  for each row execute function public.activity_on_comment();

create or replace function public.activity_on_asset_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status
     and coalesce(current_setting('proofy.skip_status_activity', true), 'off') <> 'on' then
    perform public.log_activity(
      new.id, 'status_changed', jsonb_build_object('from', old.status, 'to', new.status)
    );
  end if;
  return new;
end;
$$;

create trigger activity_asset_status after update of status on public.assets
  for each row execute function public.activity_on_asset_status();

create or replace function public.activity_on_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.log_activity(
    new.asset_id,
    case when new.decision = 'approved' then 'approved' else 'changes_requested' end,
    jsonb_build_object(
      'approval_id', new.id,
      'version_number', (select version_number from public.asset_versions where id = new.version_id),
      'note', new.note
    )
  );
  return new;
end;
$$;

create trigger activity_approvals after insert on public.approvals
  for each row execute function public.activity_on_approval();

-- -----------------------------------------------------------------------------
-- RPC: workspaces
-- -----------------------------------------------------------------------------
create or replace function public.create_workspace(p_name text)
returns public.workspaces language plpgsql security definer set search_path = '' as $$
declare
  v_ws public.workspaces%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  insert into public.workspaces (name, created_by) values (trim(p_name), auth.uid()) returning * into v_ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (v_ws.id, auth.uid(), 'owner');
  return v_ws;
end;
$$;

revoke all on function public.create_workspace(text) from public, anon;
grant execute on function public.create_workspace(text) to authenticated;

-- Invite people by email (owners only). Each email is either added straight
-- away (it belongs to a confirmed Canopy account), invited (it joins on first
-- sign-in) or already a member. Inviting someone again updates their role.
-- Returns [{ "email": …, "result": "added" | "invited" | "member" }].
create or replace function public.invite_to_workspace(
  p_workspace_id uuid, p_emails text[], p_role public.workspace_role default 'member'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email  text;
  v_user   uuid;
  v_added  boolean;
  v_result text;
  v_out    jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not public.is_workspace_owner(p_workspace_id) then
    raise exception 'Only workspace owners can invite people' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_emails), 0) > 50 then
    raise exception 'Invite up to 50 people at a time' using errcode = '22023';
  end if;

  for v_email in
    select distinct lower(btrim(e)) from unnest(p_emails) as e where btrim(e) <> ''
  loop
    if char_length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise exception '% isn''t an email address', v_email using errcode = '22023';
    end if;

    if exists (
      select 1 from public.workspace_members m
        join public.profiles p on p.id = m.user_id
       where m.workspace_id = p_workspace_id and p.email = v_email
    ) then
      v_result := 'member';
    else
      v_added := false;
      for v_user in
        insert into public.workspace_members (workspace_id, user_id, role)
        select p_workspace_id, u.id, p_role from auth.users u
         where lower(u.email) = v_email and u.email_confirmed_at is not null
        on conflict (workspace_id, user_id) do nothing
        returning user_id
      loop
        v_added := true;
        perform public.drop_unused_personal_workspaces(v_user);
      end loop;

      if v_added then
        delete from public.workspace_invites i where i.workspace_id = p_workspace_id and i.email = v_email;
        v_result := 'added';
      else
        insert into public.workspace_invites (workspace_id, email, role, invited_by)
        values (p_workspace_id, v_email, p_role, auth.uid())
        on conflict (workspace_id, email) do update
          set role = excluded.role, invited_by = excluded.invited_by, created_at = now();
        v_result := 'invited';
      end if;
    end if;

    v_out := v_out || jsonb_build_object('email', v_email, 'result', v_result);
  end loop;

  return v_out;
end;
$$;

revoke all on function public.invite_to_workspace(uuid, text[], public.workspace_role) from public, anon;
grant execute on function public.invite_to_workspace(uuid, text[], public.workspace_role) to authenticated;

-- -----------------------------------------------------------------------------
-- RPC: share links (guest access)
-- Guests never touch the tables directly; these functions validate the token,
-- the email allow-list and the link's permission level on every call.
-- -----------------------------------------------------------------------------
create or replace function public.share_link_for(p_token text, p_min public.share_permission)
returns public.share_links language plpgsql stable security definer set search_path = '' as $$
declare
  v_link   public.share_links%rowtype;
  v_ws     uuid;
  v_member boolean;
  v_email  text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  select * into v_link from public.share_links l
   where l.share_token = p_token and l.is_active and (l.expires_at is null or l.expires_at > now());
  if not found then
    raise exception 'This share link is no longer active' using errcode = 'P0002';
  end if;

  select workspace_id into v_ws from public.projects where id = v_link.project_id;
  v_member := auth.uid() is not null and public.is_workspace_member(v_ws);

  if p_min > 'view' and auth.uid() is null then
    raise exception 'Sign in required' using errcode = '28000';
  end if;
  if v_link.restrict_to_emails and not v_member and not (v_email <> '' and v_email = any (v_link.allowed_emails)) then
    raise exception 'This link is restricted to invited emails' using errcode = '42501';
  end if;
  if v_link.permission_level < p_min and not v_member then
    raise exception 'This link does not allow that action' using errcode = '42501';
  end if;
  return v_link;
end;
$$;

revoke all on function public.share_link_for(text, public.share_permission) from public, anon, authenticated;

create or replace function public.get_share_bundle(p_token text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_link    public.share_links%rowtype;
  v_project public.projects%rowtype;
  v_uid     uuid := auth.uid();
  v_email   text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_member  boolean;
begin
  select * into v_link from public.share_links l
   where l.share_token = p_token and l.is_active and (l.expires_at is null or l.expires_at > now());
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select * into v_project from public.projects where id = v_link.project_id;
  v_member := v_uid is not null and public.is_workspace_member(v_project.workspace_id);

  if v_link.restrict_to_emails and not v_member
     and not (v_email <> '' and v_email = any (v_link.allowed_emails)) then
    return jsonb_build_object(
      'status', 'restricted',
      'signed_in', v_uid is not null,
      'email', nullif(v_email, ''),
      'project_name', v_project.name
    );
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'is_member', v_member,
    'link', jsonb_build_object(
      'id', v_link.id,
      'permission', case when v_member then 'approve'::public.share_permission else v_link.permission_level end,
      'asset_id', v_link.asset_id,
      'label', v_link.label
    ),
    'project', jsonb_build_object(
      'id', v_project.id, 'name', v_project.name, 'description', v_project.description
    ),
    'assets', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.position desc)
      from public.assets a
      where a.project_id = v_project.id and (v_link.asset_id is null or a.id = v_link.asset_id)
    ), '[]'::jsonb),
    'versions', coalesce((
      select jsonb_agg(to_jsonb(v) order by v.version_number)
      from public.asset_versions v
      join public.assets a on a.id = v.asset_id
      where a.project_id = v_project.id and (v_link.asset_id is null or a.id = v_link.asset_id)
    ), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(
        (to_jsonb(c) - 'resolved_by') || jsonb_build_object('author', jsonb_build_object(
          'id', pr.id, 'full_name', pr.full_name, 'avatar_url', pr.avatar_url
        ))
        order by c.created_at)
      from public.comments c
      join public.assets a on a.id = c.asset_id
      left join public.profiles pr on pr.id = c.author_id
      where a.project_id = v_project.id and (v_link.asset_id is null or a.id = v_link.asset_id)
    ), '[]'::jsonb),
    'approvals', coalesce((
      select jsonb_agg(
        (to_jsonb(ap) - 'share_link_id') || jsonb_build_object('user', jsonb_build_object(
          'id', pr.id, 'full_name', pr.full_name, 'avatar_url', pr.avatar_url
        ))
        order by ap.created_at)
      from public.approvals ap
      join public.assets a on a.id = ap.asset_id
      left join public.profiles pr on pr.id = ap.user_id
      where a.project_id = v_project.id and (v_link.asset_id is null or a.id = v_link.asset_id)
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_share_bundle(text) from public;
grant execute on function public.get_share_bundle(text) to anon, authenticated;

-- Internal: confirm an asset is inside a link's scope.
create or replace function public.share_assert_asset(p_link public.share_links, p_asset_id uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if p_link.asset_id is not null and p_link.asset_id <> p_asset_id then
    raise exception 'That creative is not part of this link' using errcode = '42501';
  end if;
  if not exists (select 1 from public.assets where id = p_asset_id and project_id = p_link.project_id) then
    raise exception 'That creative is not part of this link' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.share_assert_asset(public.share_links, uuid) from public, anon, authenticated;

create or replace function public.share_add_comment(
  p_token      text,
  p_asset_id   uuid,
  p_version_id uuid,
  p_parent_id  uuid,
  p_x          double precision,
  p_y          double precision,
  p_body       text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_link public.share_links%rowtype;
  v_id   uuid;
begin
  v_link := public.share_link_for(p_token, 'comment');
  perform public.share_assert_asset(v_link, p_asset_id);

  if p_parent_id is not null
     and not exists (select 1 from public.comments where id = p_parent_id and asset_id = p_asset_id) then
    raise exception 'Thread not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.asset_versions where id = p_version_id and asset_id = p_asset_id) then
    raise exception 'Version not found' using errcode = 'P0002';
  end if;

  insert into public.comments (asset_id, version_id, parent_id, x_percent, y_percent, body, author_id)
  values (p_asset_id, p_version_id, p_parent_id, p_x, p_y, trim(p_body), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.share_add_comment(text, uuid, uuid, uuid, double precision, double precision, text) from public, anon;
grant execute on function public.share_add_comment(text, uuid, uuid, uuid, double precision, double precision, text) to authenticated;

create or replace function public.share_set_comment_resolved(
  p_token text, p_comment_id uuid, p_resolved boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_link  public.share_links%rowtype;
  v_asset uuid;
begin
  v_link := public.share_link_for(p_token, 'comment');
  select asset_id into v_asset from public.comments where id = p_comment_id and parent_id is null;
  if v_asset is null then
    raise exception 'Comment not found' using errcode = 'P0002';
  end if;
  perform public.share_assert_asset(v_link, v_asset);
  update public.comments set resolved = p_resolved where id = p_comment_id;
end;
$$;

revoke all on function public.share_set_comment_resolved(text, uuid, boolean) from public, anon;
grant execute on function public.share_set_comment_resolved(text, uuid, boolean) to authenticated;

create or replace function public.share_submit_approval(
  p_token      text,
  p_asset_id   uuid,
  p_version_id uuid,
  p_decision   public.approval_decision,
  p_note       text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_link public.share_links%rowtype;
  v_id   uuid;
begin
  v_link := public.share_link_for(p_token, 'approve');
  perform public.share_assert_asset(v_link, p_asset_id);
  if p_version_id is not null
     and not exists (select 1 from public.asset_versions where id = p_version_id and asset_id = p_asset_id) then
    raise exception 'Version not found' using errcode = 'P0002';
  end if;

  insert into public.approvals (asset_id, version_id, user_id, decision, note, share_link_id)
  values (p_asset_id, p_version_id, auth.uid(), p_decision, nullif(trim(p_note), ''), v_link.id)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.share_submit_approval(text, uuid, uuid, public.approval_decision, text) from public, anon;
grant execute on function public.share_submit_approval(text, uuid, uuid, public.approval_decision, text) to authenticated;

-- Trigger functions and RLS helpers don't need to be callable over the API.
revoke all on function public.handle_new_user()          from public, anon, authenticated;
revoke all on function public.handle_user_confirmed()    from public, anon, authenticated;
revoke all on function public.handle_user_updated()      from public, anon, authenticated;
revoke all on function public.guard_last_owner()         from public, anon, authenticated;
revoke all on function public.accept_workspace_invites(uuid, text)  from public, anon, authenticated;
revoke all on function public.drop_unused_personal_workspaces(uuid) from public, anon, authenticated;
revoke all on function public.assign_version_number()    from public, anon, authenticated;
revoke all on function public.prepare_comment()          from public, anon, authenticated;
revoke all on function public.apply_approval_status()    from public, anon, authenticated;
revoke all on function public.activity_on_version()      from public, anon, authenticated;
revoke all on function public.activity_on_comment()      from public, anon, authenticated;
revoke all on function public.activity_on_asset_status() from public, anon, authenticated;
revoke all on function public.activity_on_approval()     from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Storage: private "creatives" bucket
-- Members read/write through RLS; share-link guests get short-lived signed
-- URLs minted server-side by /api/share/[token].
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'creatives', 'creatives', false, 52428800,
  array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "creatives: members read" on storage.objects
  for select to authenticated
  using (bucket_id = 'creatives' and public.can_access_storage_path(name));

create policy "creatives: members upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'creatives' and public.can_access_storage_path(name));

create policy "creatives: members update" on storage.objects
  for update to authenticated
  using (bucket_id = 'creatives' and public.can_access_storage_path(name));

create policy "creatives: members delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'creatives' and public.can_access_storage_path(name));

-- -----------------------------------------------------------------------------
-- Backfill: anyone who signed in before this schema existed gets a profile and
-- a personal workspace.
-- -----------------------------------------------------------------------------
do $$
declare
  u record;
  v_ws uuid;
  v_name text;
begin
  for u in select * from auth.users where id not in (select id from public.profiles) loop
    v_name := coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name');
    insert into public.profiles (id, email, full_name, avatar_url)
    values (u.id, lower(u.email), v_name,
            coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture'));
    insert into public.workspaces (name, created_by)
    values (coalesce(split_part(v_name, ' ', 1) || '''s Studio', 'My Studio'), u.id)
    returning id into v_ws;
    insert into public.workspace_members (workspace_id, user_id, role) values (v_ws, u.id, 'owner');
  end loop;
end;
$$;
