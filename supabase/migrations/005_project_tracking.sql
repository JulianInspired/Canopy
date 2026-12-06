-- 005: Project tracking for the Tasks list.
-- Every project becomes a row in the workspace Tasks list, with a status,
-- a priority, a due date and an assignee. The project's existing brief is
-- its description, and its canvases are the links back to the work.

do $$ begin
  create type public.project_status as enum ('not_started', 'in_progress', 'in_review', 'on_hold', 'done');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.project_priority as enum ('low', 'medium', 'high', 'urgent');
exception when duplicate_object then null; end $$;

alter table public.projects
  add column if not exists status      public.project_status not null default 'not_started',
  add column if not exists priority    public.project_priority,
  add column if not exists due_date    date,
  add column if not exists assignee_id uuid references public.profiles (id) on delete set null;

create index if not exists projects_workspace_due_idx on public.projects (workspace_id, due_date);
create index if not exists projects_assignee_idx on public.projects (assignee_id);

-- Only someone in the project's workspace can be its assignee. Checked when
-- the assignee is set, so later edits to a project never fail because of it.
create or replace function public.guard_project_assignee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.assignee_id is not null and not exists (
    select 1 from public.workspace_members m
     where m.workspace_id = new.workspace_id and m.user_id = new.assignee_id
  ) then
    raise exception 'The assignee must be a member of this workspace' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists projects_guard_assignee on public.projects;
create trigger projects_guard_assignee
  before insert or update of assignee_id on public.projects
  for each row execute function public.guard_project_assignee();

revoke all on function public.guard_project_assignee() from public, anon, authenticated;
