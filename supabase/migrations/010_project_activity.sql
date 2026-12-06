-- 010: Project changes in the activity feed.
-- Until now only canvas events (uploads, pins, replies, reviews) were logged.
-- This logs changes to a project's own fields too: its status, assignee,
-- due date and priority, wherever they're changed (Tasks, the sidebar, a
-- project's details). It also records who accepted or declined a request.
--
-- Safe to run more than once. Changes made without a signed-in person
-- (scripts, imports, the Supabase dashboard) aren't logged.

-- -----------------------------------------------------------------------------
-- Project changes
-- -----------------------------------------------------------------------------
-- One entry per changed field, with where it started and where it ended.
-- Quick changes by the same person within 10 minutes (dragging a card back
-- and forth, fixing a date) fold into one entry, and an entry whose field
-- ends up back where it started is removed.
create or replace function public.log_project_change(
  p_project_id uuid, p_kind text, p_from jsonb, p_to jsonb, p_extra jsonb default '{}'::jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_from  jsonb := coalesce(p_from, 'null'::jsonb);
  v_to    jsonb := coalesce(p_to, 'null'::jsonb);
  v_prev  public.activity%rowtype;
begin
  if v_actor is null then return; end if;

  select * into v_prev
    from public.activity
   where project_id = p_project_id
     and asset_id is null
     and kind = p_kind
     and actor_id = v_actor
     and created_at > now() - interval '10 minutes'
   order by created_at desc
   limit 1;

  if found then
    if coalesce(v_prev.meta -> 'from', 'null'::jsonb) = v_to then
      delete from public.activity where id = v_prev.id;
    else
      update public.activity
         set meta = v_prev.meta || coalesce(p_extra, '{}'::jsonb) || jsonb_build_object('to', v_to),
             created_at = now()
       where id = v_prev.id;
    end if;
    return;
  end if;

  insert into public.activity (project_id, asset_id, actor_id, kind, meta)
  values (
    p_project_id, null, v_actor, p_kind,
    coalesce(p_extra, '{}'::jsonb) || jsonb_build_object('from', v_from, 'to', v_to)
  );
end;
$$;

create or replace function public.activity_on_project_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    perform public.log_project_change(new.id, 'project_status_changed', to_jsonb(old.status), to_jsonb(new.status));
  end if;
  if new.assignee_id is distinct from old.assignee_id then
    perform public.log_project_change(
      new.id, 'project_assigned', to_jsonb(old.assignee_id), to_jsonb(new.assignee_id),
      -- The name as it was then, so the feed reads right even if they leave.
      jsonb_build_object('to_name', (select full_name from public.profiles where id = new.assignee_id))
    );
  end if;
  if new.due_date is distinct from old.due_date then
    perform public.log_project_change(new.id, 'project_due_changed', to_jsonb(old.due_date), to_jsonb(new.due_date));
  end if;
  if new.priority is distinct from old.priority then
    perform public.log_project_change(new.id, 'project_priority_changed', to_jsonb(old.priority), to_jsonb(new.priority));
  end if;
  return new;
end;
$$;

drop trigger if exists activity_projects on public.projects;
create trigger activity_projects
  after update of status, assignee_id, due_date, priority on public.projects
  for each row execute function public.activity_on_project_update();

-- -----------------------------------------------------------------------------
-- Request decisions
-- -----------------------------------------------------------------------------
-- Requests can be declined without ever becoming a project, so they aren't
-- in the activity table (every row there belongs to a project). The request
-- remembers who decided and when instead, and the feed reads it from there.
alter table public.requests
  add column if not exists decided_by uuid references public.profiles (id) on delete set null,
  add column if not exists decided_at timestamptz;

-- Set by the database only: stamped when the status moves to accepted or
-- declined, cleared when it goes back to new, left alone otherwise.
create or replace function public.stamp_request_decision()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if new.status in ('accepted', 'declined') then
      new.decided_by := auth.uid();
      new.decided_at := now();
    else
      new.decided_by := null;
      new.decided_at := null;
    end if;
  else
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
  end if;
  return new;
end;
$$;

drop trigger if exists requests_stamp_decision on public.requests;
create trigger requests_stamp_decision before update on public.requests
  for each row execute function public.stamp_request_decision();

create index if not exists requests_workspace_decided_idx
  on public.requests (workspace_id, decided_at desc) where decided_at is not null;

-- -----------------------------------------------------------------------------
-- Trigger functions don't need to be callable over the API.
-- -----------------------------------------------------------------------------
revoke all on function public.log_project_change(uuid, text, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.activity_on_project_update() from public, anon, authenticated;
revoke all on function public.stamp_request_decision() from public, anon, authenticated;
