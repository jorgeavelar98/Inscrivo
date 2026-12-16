-- Manage links issued after a booking is placed. bookings.manage_token_hash holds the link the
-- customer gets when booking; this table holds the ones the server issues later (status, refund
-- and payment emails, reminders), since only hashes are stored and the first token can't be read
-- back. A booking can have several. Only the server (service role) reads or writes this table:
-- no policies, no grants.

create table public.booking_links (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  token_hash text not null unique,
  -- What the link was issued for (email, reminder, ...)
  purpose text not null check (char_length(purpose) between 1 and 40),
  created_at timestamptz not null default now()
);
create index booking_links_booking_idx on public.booking_links (booking_id);

alter table public.booking_links enable row level security;
revoke all on public.booking_links from anon, authenticated;
