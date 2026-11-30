-- Run this once in the Supabase dashboard: SQL Editor -> New query -> Run.

create table public.notes (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id      text not null,
  title   text not null default '',
  body    text not null default '',
  updated bigint not null,
  primary key (user_id, id)
);

-- Row Level Security: each signed-in user can only see and change their own notes.
alter table public.notes enable row level security;

create policy "Users manage their own notes"
  on public.notes
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);


create table push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null
);

alter table push_subscriptions enable row level security;

create policy "own subscriptions" on push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Reminders. If the tables above already exist, run only this block.
create table public.reminders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  text       text not null check (char_length(text) between 1 and 200),
  remind_at  timestamptz not null,
  created_at timestamptz not null default now()
);

create index reminders_user_time_idx on public.reminders (user_id, remind_at);

alter table public.reminders enable row level security;

create policy "Users manage their own reminders"
  on public.reminders
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);


-- Reminder notifications. Run this block once (after the reminders block above).
-- notified_at is set by the send-reminders function when it sends the push.
alter table public.reminders add column if not exists notified_at timestamptz;

-- Reminders that were already past due before notifications existed shouldn't all fire at once.
update public.reminders set notified_at = now() where notified_at is null and remind_at <= now();

-- The function looks up "due and not yet sent" every minute. This partial index keeps that cheap.
create index if not exists reminders_pending_idx
  on public.reminders (remind_at)
  where notified_at is null;

-- Repeating reminders: "every <repeat_every> <repeat>", e.g. every 3 days. Safe to run more than once.
alter table public.reminders
  add column if not exists repeat text not null default 'none',
  add column if not exists repeat_every integer not null default 1
    check (repeat_every between 1 and 999),
  add column if not exists time_zone text not null default 'UTC',
  -- The occurrence that last went off and hasn't been dismissed. Keeps a missed repeating reminder in "Due"
  -- after remind_at has moved on to the next occurrence.
  add column if not exists fired_at timestamptz;

-- An earlier version stored 'daily' / 'weekly' / 'monthly'. Rename those to units, then allow the full set.
alter table public.reminders drop constraint if exists reminders_repeat_check;
update public.reminders set repeat = case repeat
  when 'daily' then 'day'
  when 'weekly' then 'week'
  when 'monthly' then 'month'
  else repeat
end
where repeat in ('daily', 'weekly', 'monthly');
alter table public.reminders add constraint reminders_repeat_check
  check (repeat in ('none', 'minute', 'hour', 'day', 'week', 'month', 'year'));

-- Moves every repeating reminder that was just sent to its next future occurrence, and records the
-- occurrence that just went off in fired_at until the user dismisses it.
create or replace function public.advance_repeating_reminders()
returns integer
language plpgsql
as $$
declare
  r record;
  step interval;
  next_at timestamptz;
  next_local timestamp;
  moved integer := 0;
begin
  for r in
    select id, remind_at, repeat, repeat_every, time_zone
    from public.reminders
    where repeat <> 'none' and notified_at is not null
    for update
  loop
    step := r.repeat_every * case r.repeat
      when 'minute' then interval '1 minute'
      when 'hour'   then interval '1 hour'
      when 'day'    then interval '1 day'
      when 'week'   then interval '1 week'
      when 'month'  then interval '1 month'
      when 'year'   then interval '1 year'
    end;

    if r.repeat in ('minute', 'hour') then
      -- Minutes and hours are real elapsed time, so "every 2 hours" stays 2 hours apart across DST.
      -- Jump straight to the first step after now instead of looping, since a long outage could
      -- otherwise mean tens of thousands of one-minute steps.
      next_at := r.remind_at + step * (
        floor(extract(epoch from now() - r.remind_at) / extract(epoch from step))::integer + 1
      );
    else
      -- Days and longer step in the user's local wall-clock time, so "9:00 daily" stays 9:00 across DST.
      next_local := r.remind_at at time zone r.time_zone;
      loop
        next_local := next_local + step;
        exit when (next_local at time zone r.time_zone) > now();  -- skip occurrences missed while down
      end loop;
      next_at := next_local at time zone r.time_zone;
    end if;

    update public.reminders
    set remind_at = next_at,
        notified_at = null,
        fired_at = r.remind_at
    where id = r.id;
    moved := moved + 1;
  end loop;
  return moved;
end;
$$;

-- Supabase exposes public functions over its RPC endpoint, so only allow the service role to call this one.
revoke execute on function public.advance_repeating_reminders() from public, anon, authenticated;
