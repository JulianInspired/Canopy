-- 006: Start dates for the Tasks timeline (Gantt view).
-- A project's bar runs from its start date to its due date. Projects without
-- a start date fall back to the day they were created, in the app.

alter table public.projects add column if not exists start_date date;
