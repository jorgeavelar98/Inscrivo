-- Phase 3: customers verify an email (or, once Twilio is set up, a phone) with a 6-digit code
-- before booking, without an account. Codes and session tokens are stored only as SHA-256
-- hashes. Only the server (service role) reads or writes this table: no policies, no grants.

create table public.booking_verifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  channel text not null check (channel in ('email', 'sms')),
  -- Lowercased email, or an E.164 phone number
  destination text not null check (char_length(destination) between 3 and 320),
  code_hash text not null,
  attempts integer not null default 0 check (attempts >= 0),
  expires_at timestamptz not null,
  verified_at timestamptz,
  -- Set once the code is verified; the cookie on the tenant host holds the token
  session_hash text unique,
  session_expires_at timestamptz,
  -- SHA-256 of the requesting IP, to limit how many codes one visitor can send to many addresses
  requester_hash text,
  created_at timestamptz not null default now()
);
create index booking_verifications_lookup_idx on public.booking_verifications (business_id, destination, created_at desc);
create index booking_verifications_requester_idx on public.booking_verifications (requester_hash, created_at desc);

alter table public.booking_verifications enable row level security;
revoke all on public.booking_verifications from anon, authenticated;
