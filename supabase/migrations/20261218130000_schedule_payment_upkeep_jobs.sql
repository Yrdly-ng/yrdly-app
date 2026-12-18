-- Database-scheduled payment upkeep. GitHub's scheduled workflows run hours late in practice,
-- so these jobs run from pg_cron instead.
--
-- expire-checkout-reservations (every 5 minutes): releases unpaid item checkouts after their
--   10-minute hold and checks one delayed withdrawal using read-only provider history.
--   Route: /api/cron/expire-checkout-reservations. Bearer token: vault yrdly_maintenance_cron_secret,
--   which must match MAINTENANCE_CRON_SECRET in Vercel.
-- advance-event-withdrawals (every 5 minutes): moves one organiser-requested ticket withdrawal
--   forward by one bounded step. It never starts a withdrawal on its own.
--   Route: /api/cron/advance-event-withdrawals. Bearer token: vault yrdly_event_payout_cron_secret,
--   which must match EVENT_PAYOUT_CRON_SECRET in Vercel.
-- Each job does nothing until its vault secret exists.

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['expire-checkout-reservations', 'advance-event-withdrawals'] LOOP
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = name) THEN
      PERFORM cron.unschedule(name);
    END IF;
  END LOOP;
END;
$$;

SELECT cron.schedule(
  'expire-checkout-reservations',
  '*/5 * * * *',
  $job$
    SELECT net.http_get(
      url := 'https://app.yrdly.ng/api/cron/expire-checkout-reservations',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'yrdly_maintenance_cron_secret'
        )
      ),
      timeout_milliseconds := 30000
    )
    WHERE EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'yrdly_maintenance_cron_secret');
  $job$
);

SELECT cron.schedule(
  'advance-event-withdrawals',
  '2-59/5 * * * *',
  $job$
    SELECT net.http_get(
      url := 'https://app.yrdly.ng/api/cron/advance-event-withdrawals',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'yrdly_event_payout_cron_secret'
        )
      ),
      timeout_milliseconds := 30000
    )
    WHERE EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'yrdly_event_payout_cron_secret');
  $job$
);
