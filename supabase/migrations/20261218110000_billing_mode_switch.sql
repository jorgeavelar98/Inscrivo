-- Phase 8 review fixes, round 4: switching the billing mode and what it calls for commit together.
--
-- Until now the operator's route saved the mode, then asked for rederive_billing(). A failure in
-- between left the new mode saved and every business as the old mode's subscriptions made it, and a
-- retry saw nothing changed and skipped the recompute for good. The recompute is now part of the
-- change itself: whenever billing_livemode changes, by any writer (the /ops switch, a runbook step
-- run by hand), the same transaction re-derives every business from the new mode's subscriptions
-- and brings the locks in line. Either all of it commits, or none of it does.

create or replace function private.billing_mode_switched()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- rederive_billing reads the mode from platform_settings: in an AFTER trigger that is the new one
  perform public.rederive_billing();
  perform public.sync_billing_locks(now(), null::uuid);
  return null;
end;
$$;

revoke all on function private.billing_mode_switched() from public, anon, authenticated;

create trigger platform_settings_billing_mode_switched
after update of billing_livemode on public.platform_settings
for each row
when (old.billing_livemode is distinct from new.billing_livemode)
execute function private.billing_mode_switched();
