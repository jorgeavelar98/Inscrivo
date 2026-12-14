-- Review fix: transition_booking accepted any target status and payment from any member who
-- called it directly, skipping the app's role and transition rules (src/lib/booking/status.ts).
-- It is now server-only: the transitionBooking action checks the member's permission, reads the
-- booking through RLS and plans the change, then calls this function with the service role.
revoke execute on function public.transition_booking(uuid, text, text, jsonb, jsonb) from authenticated;
