CREATE TABLE IF NOT EXISTS private.app_access_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT true,
  message text NOT NULL DEFAULT 'YRDLY is temporarily unavailable while we carry out maintenance. Please try again shortly.',
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.app_access_control FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.app_access_is_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(
    (SELECT enabled FROM private.app_access_control WHERE singleton = true),
    true
  );
$function$;

REVOKE ALL ON FUNCTION private.app_access_is_enabled() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_current_session_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT private.app_access_is_enabled()
    AND EXISTS (
      SELECT 1
      FROM private.active_account_sessions a
      JOIN auth.sessions s ON s.id = a.session_id AND s.user_id = a.user_id
      LEFT JOIN public.users u ON u.id = a.user_id
      WHERE a.user_id = auth.uid()
        AND a.session_id::text = auth.jwt()->>'session_id'
        AND (s.not_after IS NULL OR s.not_after > now())
        AND NOT coalesce(u.is_suspended, false)
        AND NOT coalesce(u.is_banned, false)
        AND coalesce(u.status, '') NOT IN ('suspended', 'banned')
    );
$function$;

CREATE OR REPLACE FUNCTION private.block_auth_during_maintenance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NOT private.app_access_is_enabled() THEN
    RAISE EXCEPTION 'YRDLY is temporarily unavailable while we carry out maintenance. Please try again shortly.'
      USING ERRCODE = '57P03';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.block_auth_during_maintenance() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS yrdly_block_user_creation_during_maintenance ON auth.users;
CREATE TRIGGER yrdly_block_user_creation_during_maintenance
BEFORE INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION private.block_auth_during_maintenance();

DROP TRIGGER IF EXISTS yrdly_block_session_creation_during_maintenance ON auth.sessions;
CREATE TRIGGER yrdly_block_session_creation_during_maintenance
BEFORE INSERT ON auth.sessions
FOR EACH ROW EXECUTE FUNCTION private.block_auth_during_maintenance();

INSERT INTO private.app_access_control (singleton, enabled, message, updated_at)
VALUES (
  true,
  false,
  'YRDLY is temporarily unavailable while we carry out maintenance. Please try again shortly.',
  now()
)
ON CONFLICT (singleton) DO UPDATE
SET enabled = false,
    message = EXCLUDED.message,
    updated_at = now();

DELETE FROM private.active_account_sessions;
DELETE FROM auth.sessions;
