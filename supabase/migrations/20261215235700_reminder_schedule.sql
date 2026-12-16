-- Phase 6: when each booking's next reminder is due, so the tick (src/lib/booking/reminder-tick.ts)
-- works only on what is due now or what changed, never on every upcoming booking.
--
-- What is due stays decided in TypeScript (dueReminder, nextReminderAt in reminders.ts). The
-- database only marks a booking "look again now" whenever something reminders depend on changes,
-- on the tables themselves, so no write path can forget it: a booking placed, moved, confirmed or
-- canceled, or its business's reminder times or status. The tick claims due rows, asks the rules,
-- queues what is due in the email outbox, and writes back when to look next.
--
-- Its own table, not a bookings column: every bookings update bumps bookings.version, which the
-- customer's and the owner's pages check before a change.

create table public.booking_reminders (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- When to look at the booking again; null once no reminder is left
  due_at timestamptz,
  -- Bumped by every mark: the tick's answer is written only for the booking as it read it
  revision bigint not null default 1
);
create index booking_reminders_due_idx on public.booking_reminders (due_at) where due_at is not null;
create index booking_reminders_business_idx on public.booking_reminders (business_id);
-- Server only: no member reads or writes it
call private.apply_tenant_policies('public.booking_reminders', null, false);

create function private.mark_booking_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.booking_reminders (booking_id, business_id, due_at)
  values (new.id, new.business_id, now())
  on conflict (booking_id) do update
    set due_at = now(), revision = public.booking_reminders.revision + 1;
  return null;
end;
$$;

create trigger bookings_reminders_placed after insert on public.bookings
  for each row when (new.type in ('appointment', 'preorder'))
  execute function private.mark_booking_reminders();

create trigger bookings_reminders_changed after update of status, starts_at, confirmed_at on public.bookings
  for each row when (
    new.type in ('appointment', 'preorder')
    and (old.status is distinct from new.status
      or old.starts_at is distinct from new.starts_at
      or old.confirmed_at is distinct from new.confirmed_at)
  )
  execute function private.mark_booking_reminders();

-- New reminder times, or a business suspended or back: its upcoming bookings are looked at again
create function private.mark_business_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.booking_reminders r
  set due_at = now(), revision = r.revision + 1
  from public.bookings b
  where r.business_id = new.id
    and b.id = r.booking_id
    and b.starts_at > now();
  return null;
end;
$$;

create trigger businesses_reminders_changed after update of booking_settings, status on public.businesses
  for each row when (
    old.booking_settings -> 'reminderHoursBefore' is distinct from new.booking_settings -> 'reminderHoursBefore'
    or old.status is distinct from new.status
  )
  execute function private.mark_business_reminders();

-- Claims due rows by pushing them back a lease, so two ticks never work on the same booking and
-- a booking that fails waits behind the others; the tick then writes the real next time.
create function public.claim_due_reminders(
  p_now timestamptz default now(),
  p_limit integer default 200,
  p_lease interval default interval '10 minutes'
)
returns table (booking_id uuid, revision bigint)
language sql
security definer
set search_path = ''
as $$
  update public.booking_reminders r
  set due_at = p_now + p_lease
  where r.booking_id in (
    select x.booking_id
    from public.booking_reminders x
    where x.due_at is not null and x.due_at <= p_now
    order by x.due_at
    limit p_limit
    for update skip locked
  )
  returning r.booking_id, r.revision;
$$;

-- When to look next, per booking ([{ booking_id, revision, due_at }]), only where nothing marked
-- it since it was claimed: a booking that changed meanwhile stays due now.
create function public.schedule_reminders(p jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with s as (
    select (e ->> 'booking_id')::uuid as booking_id,
           (e ->> 'revision')::bigint as revision,
           (e ->> 'due_at')::timestamptz as due_at
    from jsonb_array_elements(p) e
  ), done as (
    update public.booking_reminders r
    set due_at = s.due_at
    from s
    where r.booking_id = s.booking_id and r.revision = s.revision
    returning 1
  )
  select count(*)::integer from done;
$$;

revoke all on function public.claim_due_reminders(timestamptz, integer, interval) from public, anon, authenticated;
grant execute on function public.claim_due_reminders(timestamptz, integer, interval) to service_role;
revoke all on function public.schedule_reminders(jsonb) from public, anon, authenticated;
grant execute on function public.schedule_reminders(jsonb) to service_role;

-- Bookings still to come are looked at by the first tick
insert into public.booking_reminders (booking_id, business_id, due_at)
select b.id, b.business_id, now()
from public.bookings b
where b.type in ('appointment', 'preorder') and b.starts_at > now();
