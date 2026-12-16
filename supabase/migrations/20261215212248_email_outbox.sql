-- Booking emails become an outbox. A trigger (a booking placed, a status change, a payment, a
-- refund, a dispute) queues each email under its idempotency key, with what it needs to be built
-- (params: never a secret such as a manage token). Whoever is there sends it: the request at
-- once, or the scheduled tick later (src/lib/email/outbox.ts). A send that fails stays due with
-- backoff (next_attempt_at) until it goes out, is given up, or is no longer true; a sender that
-- died mid-send leaves a claim that is taken over once it is older than any function runs.
-- Rows from before this have no next_attempt_at and are never sent late.

alter table public.notification_log
  add column params jsonb not null default '{}'::jsonb,
  add column attempts integer not null default 0,
  add column next_attempt_at timestamptz,
  add column claimed_at timestamptz,
  add column given_up_at timestamptz,
  -- Decided when the email is built (the customer's or the owner's address at that moment)
  alter column recipient drop not null;

-- New rows are due at once, by the database's clock (the one claims compare against)
alter table public.notification_log alter column next_attempt_at set default now();

create index notification_log_due_idx on public.notification_log (next_attempt_at)
  where sent_at is null and given_up_at is null and next_attempt_at is not null;

-- Claims one email to send now: not sent, not given up, due, and not held by a live claim.
-- Of two senders at once only one gets it (the second re-checks the row after the first commits).
create function public.claim_email(p_key text, p_abandon_after interval default interval '10 minutes')
returns setof public.notification_log
language sql
security definer
set search_path = ''
as $$
  update public.notification_log n
  set claimed_at = now(), attempts = n.attempts + 1
  where n.idempotency_key = p_key
    and n.sent_at is null and n.given_up_at is null
    and n.next_attempt_at is not null and n.next_attempt_at <= now()
    and (n.claimed_at is null or n.claimed_at < now() - p_abandon_after)
  returning n.*;
$$;

-- The tick's batch: due emails, oldest first, skipping rows another tick is claiming right now.
create function public.claim_due_emails(p_limit integer default 50, p_abandon_after interval default interval '10 minutes')
returns setof public.notification_log
language sql
security definer
set search_path = ''
as $$
  update public.notification_log n
  set claimed_at = now(), attempts = n.attempts + 1
  where n.id in (
    select x.id
    from public.notification_log x
    where x.sent_at is null and x.given_up_at is null
      and x.next_attempt_at is not null and x.next_attempt_at <= now()
      and (x.claimed_at is null or x.claimed_at < now() - p_abandon_after)
    order by x.next_attempt_at
    limit p_limit
    for update skip locked
  )
  returning n.*;
$$;

revoke all on function public.claim_email(text, interval) from public, anon, authenticated;
grant execute on function public.claim_email(text, interval) to service_role;
revoke all on function public.claim_due_emails(integer, interval) from public, anon, authenticated;
grant execute on function public.claim_due_emails(integer, interval) to service_role;
