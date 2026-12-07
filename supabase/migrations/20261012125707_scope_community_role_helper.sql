-- RLS and the community approval/content functions ask about their own caller.
-- Keep that recursion-safe lookup while removing the arbitrary-user role oracle.
CREATE OR REPLACE FUNCTION public.is_community_mod_or_admin(p_community_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND p_user_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.community_memberships
    WHERE community_id = p_community_id AND user_id = auth.uid()
      AND role IN ('moderator', 'admin') AND status = 'active'
  );
$$;

-- Anonymous SELECT policies call the helper with auth.uid() = NULL. It must
-- remain callable for those policies, and always returns false for that caller.
REVOKE ALL ON FUNCTION public.is_community_mod_or_admin(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_community_mod_or_admin(uuid,uuid) TO anon,authenticated,service_role;

-- Community lifecycle ACLs are applied after their functions are created.
-- See 20261126123956_security_performance_advisor_remediation.sql.

NOTIFY pgrst, 'reload schema';
