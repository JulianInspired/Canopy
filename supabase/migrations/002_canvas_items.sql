-- 002: Multi-image creative pages.
-- A creative's canvas can hold several images plus text labels. Items belong
-- to a version, so every version is a snapshot of the page that was reviewed;
-- pins anchor to an image item (x/y are percentages of that image) and move
-- with it. Older versions are read-only.

-- -----------------------------------------------------------------------------
-- Items
-- -----------------------------------------------------------------------------
create table public.canvas_items (
  id              uuid primary key default gen_random_uuid(),
  asset_id        uuid not null,
  version_id      uuid not null,
  kind            text not null check (kind in ('image', 'text')),
  -- Position and size in page units (1 unit = 1px at 100% zoom).
  x               double precision not null default 0,
  y               double precision not null default 0,
  width           double precision not null default 240 check (width > 0),
  -- Images: display height. Text: last measured height (labels grow with text).
  height          double precision not null default 0 check (height >= 0),
  z               integer not null default 0,
  storage_path    text,
  mime_type       text,
  natural_width   integer,
  natural_height  integer,
  file_size       bigint,
  text            text check (text is null or char_length(text) <= 5000),
  style           jsonb not null default '{}'::jsonb,
  created_by      uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  foreign key (version_id, asset_id) references public.asset_versions (id, asset_id) on delete cascade,
  unique (id, version_id),
  check (kind <> 'image' or storage_path is not null)
);

create index on public.canvas_items (asset_id);
create index on public.canvas_items (version_id);

alter table public.canvas_items enable row level security;

create policy "canvas_items: members all" on public.canvas_items
  for all to authenticated
  using (public.can_access_asset(asset_id))
  with check (public.can_access_asset(asset_id));

grant select, insert, update, delete on public.canvas_items to authenticated;
grant all on public.canvas_items to service_role;

-- -----------------------------------------------------------------------------
-- Pins anchor to an image. If the image is removed, its threads stay in the
-- comments list (item_id becomes null).
-- -----------------------------------------------------------------------------
alter table public.comments add column item_id uuid;
alter table public.comments
  add constraint comments_item_fkey foreign key (item_id, version_id)
  references public.canvas_items (id, version_id) on delete set null (item_id);
create index on public.comments (item_id);

-- -----------------------------------------------------------------------------
-- Backfill: every existing version becomes a one-image page at real size,
-- and its pins anchor to that image (same percentages, same spot).
-- -----------------------------------------------------------------------------
insert into public.canvas_items
  (asset_id, version_id, kind, x, y, width, height, z,
   storage_path, mime_type, natural_width, natural_height, file_size, created_by, created_at)
select v.asset_id, v.id, 'image', 0, 0, coalesce(v.width, 1200), coalesce(v.height, 900), 1,
       v.storage_path, v.mime_type, v.width, v.height, v.file_size, v.created_by, v.created_at
from public.asset_versions v
where not exists (select 1 from public.canvas_items c where c.version_id = v.id);

update public.comments c
   set item_id = i.id
  from public.canvas_items i
 where i.version_id = c.version_id
   and i.kind = 'image'
   and c.parent_id is null
   and c.item_id is null;

-- -----------------------------------------------------------------------------
-- Only the latest version's page can change; structural columns are fixed.
-- (Deleting a version or creative cascades here after its row is gone, which
-- is allowed.)
-- -----------------------------------------------------------------------------
create or replace function public.guard_canvas_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_version uuid;
  v_asset   uuid;
  v_latest  uuid;
begin
  if tg_op = 'DELETE' then
    v_version := old.version_id;
    v_asset   := old.asset_id;
  else
    v_version := new.version_id;
    v_asset   := new.asset_id;
  end if;

  select v.id into v_latest from public.asset_versions v
   where v.asset_id = v_asset order by v.version_number desc limit 1;
  if v_latest is not null and v_latest <> v_version
     and exists (select 1 from public.asset_versions where id = v_version) then
    raise exception 'Older versions are read-only. Upload a new version to change the page.';
  end if;

  if tg_op = 'UPDATE' then
    new.asset_id   := old.asset_id;
    new.version_id := old.version_id;
    new.kind       := old.kind;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger canvas_items_guard before insert or update or delete on public.canvas_items
  for each row execute function public.guard_canvas_item();

-- Replies carry no anchor of their own.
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
    new.item_id    := null;
  else
    perform pg_advisory_xact_lock(hashtext(new.version_id::text));
    select coalesce(max(c.pin_number), 0) + 1 into new.pin_number
    from public.comments c where c.version_id = new.version_id and c.parent_id is null;
  end if;
  new.resolved := false;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC: add a version. The new version carries the page forward, with the
-- uploaded file replacing one image:
--   * p_replace_item_id, if given (an image on the latest version);
--   * otherwise the only image, when the page has exactly one;
--   * otherwise the file is added to the right of the page.
-- The very first version is just the uploaded image at its real size.
-- Runs with the caller's rights, so RLS applies to every insert.
-- -----------------------------------------------------------------------------
create or replace function public.add_version(
  p_asset_id        uuid,
  p_version_id      uuid,
  p_storage_path    text,
  p_mime_type       text,
  p_width           int,
  p_height          int,
  p_file_size       bigint,
  p_replace_item_id uuid default null
) returns public.asset_versions
language plpgsql security invoker set search_path = '' as $$
declare
  v_prev   public.asset_versions%rowtype;
  v_new    public.asset_versions%rowtype;
  v_target uuid;
  v_images int;
  v_w      double precision := coalesce(p_width, 1200);
  v_h      double precision := coalesce(p_height, 900);
  v_scale  double precision;
  v_right  double precision;
  v_top    double precision;
  v_z      int;
begin
  select * into v_prev from public.asset_versions
   where asset_id = p_asset_id order by version_number desc limit 1;

  -- version_number is assigned by the asset_versions_number trigger.
  insert into public.asset_versions (id, asset_id, version_number, storage_path, mime_type, width, height, file_size)
  values (p_version_id, p_asset_id, 0, p_storage_path, p_mime_type, p_width, p_height, p_file_size)
  returning * into v_new;

  if v_prev.id is null then
    insert into public.canvas_items
      (asset_id, version_id, kind, x, y, width, height, z, storage_path, mime_type, natural_width, natural_height, file_size)
    values
      (p_asset_id, v_new.id, 'image', 0, 0, v_w, v_h, 1, p_storage_path, p_mime_type, p_width, p_height, p_file_size);
    return v_new;
  end if;

  if p_replace_item_id is not null then
    select id into v_target from public.canvas_items
     where id = p_replace_item_id and version_id = v_prev.id and kind = 'image';
    if v_target is null then
      raise exception 'That image is not on the latest version';
    end if;
  else
    select count(*) into v_images from public.canvas_items where version_id = v_prev.id and kind = 'image';
    if v_images = 1 then
      select id into v_target from public.canvas_items where version_id = v_prev.id and kind = 'image';
    end if;
  end if;

  -- Carry the page forward. A replaced image keeps its spot; if it was shown
  -- at real size it stays at real size, otherwise it keeps its width.
  insert into public.canvas_items
    (asset_id, version_id, kind, x, y, width, height, z, storage_path, mime_type,
     natural_width, natural_height, file_size, text, style)
  select c.asset_id, v_new.id, c.kind, c.x, c.y,
         case when c.id is distinct from v_target then c.width
              when c.natural_width is not null and abs(c.width - c.natural_width) < 0.5 then v_w
              else c.width end,
         case when c.id is distinct from v_target then c.height
              when c.natural_width is not null and abs(c.width - c.natural_width) < 0.5 then v_h
              else c.width * v_h / v_w end,
         c.z,
         case when c.id = v_target then p_storage_path else c.storage_path end,
         case when c.id = v_target then p_mime_type else c.mime_type end,
         case when c.id = v_target then p_width else c.natural_width end,
         case when c.id = v_target then p_height else c.natural_height end,
         case when c.id = v_target then p_file_size else c.file_size end,
         c.text, c.style
  from public.canvas_items c
  where c.version_id = v_prev.id;

  if v_target is null then
    select coalesce(max(x + width) + 80, 0), coalesce(min(y), 0), coalesce(max(z), 0) + 1
      into v_right, v_top, v_z
      from public.canvas_items where version_id = v_new.id;
    v_scale := least(1, 2400 / greatest(v_w, v_h));
    insert into public.canvas_items
      (asset_id, version_id, kind, x, y, width, height, z, storage_path, mime_type, natural_width, natural_height, file_size)
    values
      (p_asset_id, v_new.id, 'image', v_right, v_top, v_w * v_scale, v_h * v_scale, v_z,
       p_storage_path, p_mime_type, p_width, p_height, p_file_size);
  end if;

  return v_new;
end;
$$;

revoke all on function public.add_version(uuid, uuid, text, text, int, int, bigint, uuid) from public, anon;
grant execute on function public.add_version(uuid, uuid, text, text, int, int, bigint, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Share links: the bundle includes page items; guests pin onto an image.
-- -----------------------------------------------------------------------------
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
    'items', coalesce((
      select jsonb_agg(to_jsonb(i) - 'created_by' order by i.z)
      from public.canvas_items i
      join public.assets a on a.id = i.asset_id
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

drop function public.share_add_comment(text, uuid, uuid, uuid, double precision, double precision, text);

create or replace function public.share_add_comment(
  p_token      text,
  p_asset_id   uuid,
  p_version_id uuid,
  p_parent_id  uuid,
  p_item_id    uuid,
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
  if p_parent_id is null and p_item_id is not null
     and not exists (select 1 from public.canvas_items where id = p_item_id and version_id = p_version_id and kind = 'image') then
    raise exception 'Image not found' using errcode = 'P0002';
  end if;

  insert into public.comments (asset_id, version_id, parent_id, item_id, x_percent, y_percent, body, author_id)
  values (p_asset_id, p_version_id, p_parent_id, p_item_id, p_x, p_y, trim(p_body), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.share_add_comment(text, uuid, uuid, uuid, uuid, double precision, double precision, text) from public, anon;
grant execute on function public.share_add_comment(text, uuid, uuid, uuid, uuid, double precision, double precision, text) to authenticated;

revoke all on function public.guard_canvas_item() from public, anon, authenticated;
revoke all on function public.prepare_comment()   from public, anon, authenticated;
