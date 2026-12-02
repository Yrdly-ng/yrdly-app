BEGIN;

-- PostgREST can expose a request through the authenticator database role
-- while the verified JWT role is still authenticated. The trigger therefore
-- authorizes from auth.role(), not current_user. Nested membership writes made
-- by community_action are allowed through without re-entering the lifecycle
-- command by checking pg_trigger_depth().
CREATE OR REPLACE FUNCTION private.community_legacy_membership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' OR pg_trigger_depth() > 1 THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role <> 'member' OR NEW.status <> 'active' OR NEW.is_auto_joined THEN
      RAISE EXCEPTION 'Invalid member role or status';
    END IF;
    IF NEW.user_id = auth.uid() THEN
      PERFORM public.community_action(NEW.community_id, 'join', '{}'::jsonb);
    ELSIF NOT (
      public.is_community_mod_or_admin(NEW.community_id, auth.uid())
      AND EXISTS (
        SELECT 1
        FROM public.community_memberships
        WHERE community_id = NEW.community_id
          AND user_id = NEW.user_id
          AND status = 'active'
          AND role = 'member'
      )
    ) THEN
      RAISE EXCEPTION 'Approve a join request before adding a member';
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.community_action(
      OLD.community_id,
      CASE WHEN OLD.user_id = auth.uid() THEN 'leave' ELSE 'remove' END,
      jsonb_build_object('userId', OLD.user_id)
    );
  ELSE
    IF (to_jsonb(NEW) - ARRAY['role','status','is_muted','muted_at','updated_at'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['role','status','is_muted','muted_at','updated_at']) THEN
      RAISE EXCEPTION 'Membership identity cannot be changed';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NEW.status <> 'banned' THEN
        RAISE EXCEPTION 'Use the community admission controls';
      END IF;
      PERFORM public.community_action(
        OLD.community_id, 'ban', jsonb_build_object('userId', OLD.user_id)
      );
    ELSIF NEW.role IS DISTINCT FROM OLD.role THEN
      PERFORM public.community_action(
        OLD.community_id, 'role',
        jsonb_build_object('userId', OLD.user_id, 'role', NEW.role)
      );
    ELSE
      IF OLD.user_id <> auth.uid() THEN
        RAISE EXCEPTION 'Change your own notification preferences only';
      END IF;
      PERFORM public.community_action(
        OLD.community_id, 'mute', jsonb_build_object('muted', NEW.is_muted)
      );
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.community_legacy_membership() FROM PUBLIC, anon, authenticated, authenticator;

COMMIT;
