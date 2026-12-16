-- The language a customer booked in, stored with the customer (the latest booking's wins), so
-- every email to them is written in it whoever sends it: the request, a Stripe webhook or the
-- scheduled tick (src/lib/booking/email-jobs.ts). Null for customers from before this: their
-- emails use the business's language. Checked on read (isLocale), so a new language needs no
-- migration.
alter table public.customers add column locale text;
