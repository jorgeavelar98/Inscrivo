-- At most one open card session per booking (and Stripe mode). startDepositCheckout writes the
-- pending payments row first and keys the Stripe call with its id, so a session can't be started
-- twice for one booking: a second attempt at the same moment hits this index and reuses the open
-- one. A row whose session was never created (Stripe refused, or the server stopped in between)
-- is closed (canceled) so the booking can start a new one.

create unique index payments_one_open_card_session_idx on public.payments (booking_id, livemode)
  where kind = 'deposit' and method = 'card' and status = 'pending';
