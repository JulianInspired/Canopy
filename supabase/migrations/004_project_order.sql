-- 004: Sidebar order for projects.
-- Projects get a position so they can be dragged into any order in the
-- sidebar. Existing projects keep the order they had (alphabetical);
-- new projects go to the bottom.

alter table public.projects add column if not exists position double precision;

update public.projects p
   set position = r.n
  from (
    select id, row_number() over (partition by workspace_id order by lower(name), created_at) as n
    from public.projects
  ) r
 where r.id = p.id
   and p.position is null;

alter table public.projects alter column position set default extract(epoch from now());
alter table public.projects alter column position set not null;

create index if not exists projects_workspace_position_idx on public.projects (workspace_id, position);
