-- Every 15 minutes, ask the web app to send booking reminders (a day and two hours before a
-- confirmed appointment) and to close booking requests that were never answered in time.
-- The route is /api/cron/booking-reminders; it checks the bearer token against
-- BOOKING_JOBS_SECRET in Vercel, which must match the vault secret yrdly_booking_jobs_secret.
-- The job does nothing until that vault secret exists.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'booking-reminders') THEN
    PERFORM cron.unschedule('booking-reminders');
  END IF;
END;
$$;

SELECT cron.schedule(
  'booking-reminders',
  '*/15 * * * *',
  $job$
    SELECT net.http_post(
      url := 'https://app.yrdly.ng/api/cron/booking-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'yrdly_booking_jobs_secret'
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    )
    WHERE EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'yrdly_booking_jobs_secret');
  $job$
);
