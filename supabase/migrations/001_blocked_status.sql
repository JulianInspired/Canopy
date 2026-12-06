-- 001: Add a "blocked" creative status (shown in red), between
-- "changes_requested" and "approved".
alter type public.asset_status add value if not exists 'blocked' after 'changes_requested';
