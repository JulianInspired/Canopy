-- 013: Notifications and @mentions.
-- The bell in the top bar lists what needs you:
--   mention            someone wrote @you in a comment or reply
--   reply              someone replied in a thread you're part of
--   comment            a new pin on a canvas you added, or on a project assigned to you
--   assigned           you were made a project's assignee
--   approved           a canvas you added, or on your project, was approved
--   changes_requested  ... or had changes requested
-- Triggers write them, so they're the same whether the comment came from the
-- app or from a share link. Only workspace members get them (share-link
-- guests have no inbox), never for your own actions, and each person gets at
-- most one per comment.
--
-- Safe to run more than once.

-- -----------------------------------------------------------------------------
-- @mentions: who a comment names. The app fills it from the @ picker.
-- -----------------------------------------------------------------------------
alter table public.comments
  add column if not exists mentions uuid[] not null default '{}';

do $$ begin
  alter table public.comments
    add constraint comments_mentions_max check (cardinality(mentions) <= 50);
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- Notifications
-- -----------------------------------------------------------------------------
create table if not exists public.notifications (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id     uuid references public.profiles (id) on delete set null,
  kind         text not null check (kind in ('mention', 'reply', 'comment', 'assigned', 'approved', 'changes_requested')),
  project_id   uuid not null references public.projects (id) on delete cascade,
  asset_id     uuid references public.assets (id) on delete cascade,
  -- The comment it's about (deleting the comment removes the notification),
  -- and its thread's root pin, which is what links open.
  comment_id   uuid references public.comments (id) on delete cascade,
  pin_id       uuid,
  pin_number   int,
  excerpt      text not null default '' check (char_length(excerpt) <= 200),
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;

alter table public.notifications enable row level security;

-- Your own, and only while you're still in that workspace.
drop policy if exists "notifications: read own" on public.notifications;
create policy "notifications: read own" on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()) and public.is_workspace_member(workspace_id));

drop policy if exists "notifications: mark own read" on public.notifications;
create policy "notifications: mark own read" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "notifications: clear own" on public.notifications;
create policy "notifications: clear own" on public.notifications
  for delete to authenticated using (user_id = (select auth.uid()));

-- Nobody writes them over the API (the triggers below do); people can only
-- mark theirs read or clear them.
revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant all on public.notifications to service_role;

-- The bell hears new ones straight away (Realtime checks the rules above, so
-- each person only hears their own).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
     ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Writing them
-- -----------------------------------------------------------------------------
create or replace function public.add_notification(
  p_user       uuid,
  p_actor      uuid,
  p_kind       text,
  p_project    uuid,
  p_asset      uuid default null,
  p_comment    uuid default null,
  p_pin        uuid default null,
  p_pin_number int  default null,
  p_excerpt    text default ''
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_workspace uuid;
begin
  if p_user is null or p_user is not distinct from p_actor then return; end if;
  select workspace_id into v_workspace from public.projects where id = p_project;
  if v_workspace is null then return; end if;
  if not exists (
    select 1 from public.workspace_members m where m.workspace_id = v_workspace and m.user_id = p_user
  ) then
    return;
  end if;
  insert into public.notifications (user_id, workspace_id, actor_id, kind, project_id, asset_id, comment_id, pin_id, pin_number, excerpt)
  values (p_user, v_workspace, p_actor, p_kind, p_project, p_asset, p_comment, p_pin, p_pin_number, left(coalesce(p_excerpt, ''), 200));
  -- Keep inboxes from growing forever.
  delete from public.notifications where user_id = p_user and created_at < now() - interval '120 days';
end;
$$;

-- A comment or reply: @mentions first, then the rest of the thread (replies)
-- or the people who look after the canvas (new pins).
create or replace function public.notify_on_comment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_project  uuid;
  v_creator  uuid;
  v_assignee uuid;
  v_root     uuid := coalesce(new.parent_id, new.id);
  v_pin      int;
  v_excerpt  text := left(new.body, 140);
  v_done     uuid[] := array[new.author_id];
  v_user     uuid;
begin
  select a.project_id, a.created_by, p.assignee_id
    into v_project, v_creator, v_assignee
    from public.assets a join public.projects p on p.id = a.project_id
   where a.id = new.asset_id;
  if v_project is null then return new; end if;
  v_pin := coalesce(new.pin_number, (select c.pin_number from public.comments c where c.id = new.parent_id));

  foreach v_user in array coalesce(new.mentions, '{}'::uuid[]) loop
    if v_user is not null and not (v_user = any(v_done)) then
      perform public.add_notification(v_user, new.author_id, 'mention', v_project, new.asset_id, new.id, v_root, v_pin, v_excerpt);
      v_done := v_done || v_user;
    end if;
  end loop;

  if new.parent_id is not null then
    for v_user in
      select distinct c.author_id from public.comments c
       where (c.id = new.parent_id or c.parent_id = new.parent_id) and c.id <> new.id
    loop
      if not (v_user = any(v_done)) then
        perform public.add_notification(v_user, new.author_id, 'reply', v_project, new.asset_id, new.id, v_root, v_pin, v_excerpt);
        v_done := v_done || v_user;
      end if;
    end loop;
  else
    foreach v_user in array array[v_assignee, v_creator] loop
      if v_user is not null and not (v_user = any(v_done)) then
        perform public.add_notification(v_user, new.author_id, 'comment', v_project, new.asset_id, new.id, v_root, v_pin, v_excerpt);
        v_done := v_done || v_user;
      end if;
    end loop;
  end if;
  return new;
end;
$$;

drop trigger if exists comments_notify on public.comments;
create trigger comments_notify after insert on public.comments
  for each row execute function public.notify_on_comment();

-- A new assignee hears about it. If they're taken off again before they've
-- read it, it goes away.
create or replace function public.notify_on_assign()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.assignee_id is not null and new.assignee_id is distinct from old.assignee_id then
    delete from public.notifications
     where user_id = old.assignee_id and project_id = new.id and kind = 'assigned' and read_at is null;
  end if;
  if new.assignee_id is not null and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id) then
    perform public.add_notification(new.assignee_id, (select auth.uid()), 'assigned', new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists projects_notify_assignee on public.projects;
create trigger projects_notify_assignee after insert or update of assignee_id on public.projects
  for each row execute function public.notify_on_assign();

-- An approval or a request for changes goes to the project's assignee and
-- whoever added the canvas.
create or replace function public.notify_on_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_project  uuid;
  v_creator  uuid;
  v_assignee uuid;
  v_done     uuid[] := array[new.user_id];
  v_user     uuid;
begin
  select a.project_id, a.created_by, p.assignee_id
    into v_project, v_creator, v_assignee
    from public.assets a join public.projects p on p.id = a.project_id
   where a.id = new.asset_id;
  if v_project is null then return new; end if;
  foreach v_user in array array[v_assignee, v_creator] loop
    if v_user is not null and not (v_user = any(v_done)) then
      perform public.add_notification(v_user, new.user_id, new.decision::text, v_project, new.asset_id, null, null, null, left(coalesce(new.note, ''), 140));
      v_done := v_done || v_user;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists approvals_notify on public.approvals;
create trigger approvals_notify after insert on public.approvals
  for each row execute function public.notify_on_approval();

revoke all on function public.add_notification(uuid, uuid, text, uuid, uuid, uuid, uuid, int, text) from public, anon, authenticated;
revoke all on function public.notify_on_comment()  from public, anon, authenticated;
revoke all on function public.notify_on_assign()   from public, anon, authenticated;
revoke all on function public.notify_on_approval() from public, anon, authenticated;
