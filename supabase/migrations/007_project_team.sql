-- 007: Teams. Every project can belong to one team (Retail, EComm,
-- Operations or Marketing). The workspace switcher filters by team, so each
-- team sees its own projects inside the one shared workspace.

alter table public.projects
  add column if not exists team text
  constraint projects_team_check check (team in ('retail', 'ecomm', 'operations', 'marketing'));

create index if not exists projects_workspace_team_idx on public.projects (workspace_id, team);
