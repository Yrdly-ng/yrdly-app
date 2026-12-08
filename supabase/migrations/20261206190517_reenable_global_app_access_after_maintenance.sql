-- The December 5 maintenance window has ended. Keep the database-backed
-- kill switch available, but restore normal sign-in and API access by default.
INSERT INTO private.app_access_control (singleton, enabled, message, updated_at)
VALUES (
  true,
  true,
  'YRDLY is temporarily unavailable while we carry out maintenance. Please try again shortly.',
  now()
)
ON CONFLICT (singleton) DO UPDATE
SET enabled = true,
    updated_at = now();
