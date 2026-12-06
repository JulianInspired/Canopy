-- 012: Teammate invites.
-- Owners invite people by email from People in the workspace menu. Someone who
-- already has a Canopy account joins straight away. Anyone else joins the first
-- time they sign in with that email, and doesn't get an empty workspace of
-- their own. Owners can also remove members; a workspace always keeps at least
-- one owner.
--
-- Invites only count for a confirmed email address (Google sign-ins are), so
-- nobody can claim one by signing up with someone else's address.
--
-- Safe to run more than once.

-- -----------------------------------------------------------------------------
-- Invites
-- -----------------------------------------------------------------------------
create table if not exists public.workspace_invites (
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

create index if not exists workspace_invites_email_idx on public.workspace_invites (email);

alter table public.workspace_invites enable row level security;

-- Only owners see and revoke invites. Invitees never read this table: the
-- sign-in trigger uses up their invite for them. New invites go through
-- invite_to_workspace(), which also adds people who already have an account.
drop policy if exists "invites: owners read" on public.workspace_invites;
create policy "invites: owners read" on public.workspace_invites
  for select to authenticated using (public.is_workspace_owner(workspace_id));

drop policy if exists "invites: owners revoke" on public.workspace_invites;
create policy "invites: owners revoke" on public.workspace_invites
  for delete to authenticated using (public.is_workspace_owner(workspace_id));

revoke all on public.workspace_invites from anon, authenticated;
grant select, delete on public.workspace_invites to authenticated;
grant all on public.workspace_invites to service_role;

-- -----------------------------------------------------------------------------
-- Members: a workspace keeps at least one owner
-- -----------------------------------------------------------------------------
-- Owners can already remove anyone ("members: owners remove or self leave").
-- This stops the last owner being removed or leaving. Deleting the whole
-- workspace, or a person's account, still removes their rows.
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

drop trigger if exists workspace_members_keep_owner on public.workspace_members;
create trigger workspace_members_keep_owner before delete on public.workspace_members
  for each row execute function public.guard_last_owner();

-- -----------------------------------------------------------------------------
-- Joining
-- -----------------------------------------------------------------------------
-- Someone who signed in before they were invited got an empty workspace of
-- their own. Once they're in a real one, it's removed if they never used it:
-- just them in it, and no projects, folders or requests. Never their last one.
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
-- workspace as before. If the email is confirmed a moment after the account is
-- created, handle_user_confirmed() below does the joining.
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

drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed
  after update of email_confirmed_at, email on auth.users
  for each row execute function public.handle_user_confirmed();

-- -----------------------------------------------------------------------------
-- RPC: invite people
-- -----------------------------------------------------------------------------
-- Owners only. Each email is either added straight away (it belongs to a
-- confirmed Canopy account), invited (it joins on first sign-in) or already a
-- member. Inviting someone again updates their role. Returns
-- [{ "email": …, "result": "added" | "invited" | "member" }].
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

-- Trigger functions and helpers don't need to be callable over the API.
revoke all on function public.guard_last_owner()                            from public, anon, authenticated;
revoke all on function public.drop_unused_personal_workspaces(uuid)         from public, anon, authenticated;
revoke all on function public.accept_workspace_invites(uuid, text)          from public, anon, authenticated;
revoke all on function public.handle_new_user()                             from public, anon, authenticated;
revoke all on function public.handle_user_confirmed()                       from public, anon, authenticated;
