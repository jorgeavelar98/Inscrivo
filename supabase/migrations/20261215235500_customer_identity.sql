-- Phase 6: a customer is found only by something they proved (src/lib/booking/customers.ts,
-- findCustomerByBooker): their email (customers.email is only ever written from an email
-- sign-in) or a phone they verified by SMS (phone_verified_at). A phone typed into the booking
-- form is only a way to reach them: it never signs anyone in, and it never ties two people's
-- bookings together, because /account trusts customer_id as proof that a booking is theirs.

alter table public.customers add column phone_verified_at timestamptz;

-- Only an SMS sign-in creates a customer without an email, and an email is never added later:
-- those phones were verified. A phone on a customer with an email was typed, so it stays unverified.
update public.customers
set phone_verified_at = created_at
where email is null and phone is not null;

-- One customer per verified phone; a typed phone may be anyone's
drop index public.customers_business_phone;
create unique index customers_business_verified_phone on public.customers (business_id, phone)
  where phone_verified_at is not null;

-- A verified phone is a phone
alter table public.customers
  add constraint customers_verified_phone_check check (phone_verified_at is null or phone is not null);
