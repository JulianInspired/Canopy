-- 011: A fifth team, Cat. Man (Category Management), stored as 'catman'.
-- Projects (007) and requests (008) both check the team against a fixed list,
-- so both checks are replaced with one that includes it. Safe to re-run.

alter table public.projects drop constraint if exists projects_team_check;
alter table public.projects
  add constraint projects_team_check
  check (team in ('retail', 'ecomm', 'operations', 'marketing', 'catman'));

-- 008 declared this check inline, so Postgres named it requests_team_check.
alter table public.requests drop constraint if exists requests_team_check;
alter table public.requests
  add constraint requests_team_check
  check (team in ('retail', 'ecomm', 'operations', 'marketing', 'catman'));
