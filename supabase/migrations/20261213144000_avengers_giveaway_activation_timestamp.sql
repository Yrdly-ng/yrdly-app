-- Ensure activation time always marks the moment an admin re-opens a disabled campaign.
-- This prevents pre-activation posts and signups from counting after a delayed launch.
CREATE OR REPLACE FUNCTION public.admin_set_avengers_giveaway_state(
  p_enabled boolean,p_push_enabled boolean,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  campaign public.avengers_giveaway_campaign;
  prior jsonb;
  v_inviter record;
BEGIN
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=actor AND is_admin) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
  END IF;
  IF length(trim(COALESCE(p_reason,''))) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'A reason is required'; END IF;
  IF p_push_enabled AND NOT p_enabled THEN RAISE EXCEPTION 'Push announcements require an enabled campaign'; END IF;
  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Giveaway unavailable'; END IF;
  prior := to_jsonb(campaign);
  UPDATE public.avengers_giveaway_campaign
  SET enabled=p_enabled,
      push_enabled=p_push_enabled,
      starts_at=CASE WHEN p_enabled AND NOT campaign.enabled THEN clock_timestamp() ELSE campaign.starts_at END,
      updated_at=clock_timestamp()
  WHERE id=true RETURNING * INTO campaign;

  IF p_enabled THEN
    INSERT INTO public.avengers_giveaway_referrals(inviter_id,referred_user_id)
    SELECT inviter.id,referred.id
    FROM auth.users auth_user
    JOIN public.users referred ON referred.id=auth_user.id
    JOIN public.users inviter ON lower(inviter.username)=lower(auth_user.raw_user_meta_data->>'giveaway_referrer_username')
    WHERE auth_user.created_at>=campaign.starts_at
      AND auth_user.created_at<COALESCE(campaign.ends_at,'infinity'::timestamptz)
      AND auth_user.raw_user_meta_data->>'giveaway_referrer_username' IS NOT NULL
      AND inviter.id<>referred.id
      AND inviter.account_erased_at IS NULL AND referred.account_erased_at IS NULL
    ORDER BY auth_user.created_at,referred.id
    ON CONFLICT(referred_user_id) DO NOTHING;
    FOR v_inviter IN
      SELECT r.inviter_id,min(auth_user.created_at) AS first_referral_at
      FROM public.avengers_giveaway_referrals r
      JOIN auth.users auth_user ON auth_user.id=r.referred_user_id
      GROUP BY r.inviter_id
      ORDER BY min(auth_user.created_at),r.inviter_id
    LOOP
      PERFORM private.try_complete_avengers_giveaway(v_inviter.inviter_id);
    END LOOP;
  END IF;

  INSERT INTO public.avengers_giveaway_admin_audit(actor_id,action,reason,before_state,after_state)
  VALUES(actor,'campaign_settings',trim(p_reason),prior,to_jsonb(campaign));
  RETURN to_jsonb(campaign);
END $$;