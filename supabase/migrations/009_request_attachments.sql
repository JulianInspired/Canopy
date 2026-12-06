-- 009: Reference images on design requests.
-- The files live in the private "creatives" bucket under
-- <workspace>/requests/<request>/<file>, so the bucket's existing rules
-- already let workspace members see them. Embedded forms upload through
-- short-lived signed upload links that the server issues for a valid key.

alter table public.requests
  add column if not exists attachments jsonb not null default '[]'::jsonb;

alter table public.requests drop constraint if exists requests_attachments_check;
alter table public.requests
  add constraint requests_attachments_check
  check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 6);
