-- 003: Blank canvases.
-- A canvas can now start empty, with nothing uploaded yet, so a version no
-- longer needs a file of its own. Images get added to its page afterwards.

alter table public.asset_versions alter column storage_path drop not null;
alter table public.asset_versions alter column mime_type drop not null;

-- Create a canvas and its empty v1 in one step. Runs with the caller's
-- rights, so RLS decides whether they can add to this project.
create or replace function public.create_canvas(
  p_project_id uuid,
  p_title      text default 'Untitled canvas'
) returns public.assets
language plpgsql security invoker set search_path = '' as $$
declare
  v_asset public.assets%rowtype;
begin
  insert into public.assets (project_id, title)
  values (p_project_id, left(coalesce(nullif(trim(p_title), ''), 'Untitled canvas'), 200))
  returning * into v_asset;

  -- version_number is assigned by the asset_versions_number trigger.
  insert into public.asset_versions (asset_id, version_number) values (v_asset.id, 0);
  return v_asset;
end;
$$;

revoke all on function public.create_canvas(uuid, text) from public, anon;
grant execute on function public.create_canvas(uuid, text) to authenticated;
