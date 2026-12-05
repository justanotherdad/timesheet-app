-- 2026-12-05: Snapshot of a timesheet at the moment it is rejected.
--
-- Saving a timesheet deletes its rows and inserts new ones, so the rejected
-- version has to be copied here. The resubmitted sheet compares this snapshot
-- to the current rows and lists the differences in the rejection note.
-- A later rejection replaces the snapshot. Clearing the note clears it too.
--
-- Usage:
--   psql "$SUPABASE_DB_URL" -f migrations/2026_12_05_timesheet_rejection_snapshot.sql
-- Or paste the body into the Supabase SQL editor.

alter table public.weekly_timesheets
  add column if not exists rejection_snapshot jsonb;

comment on column public.weekly_timesheets.rejection_snapshot is
  'Week ending, notes, billable rows, and non-billable rows as they were when the timesheet was rejected. Replaced on a later rejection. Cleared with the rejection note.';
