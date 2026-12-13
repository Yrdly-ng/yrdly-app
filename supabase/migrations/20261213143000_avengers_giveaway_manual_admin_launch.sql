-- Make the Avengers giveaway launch explicitly admin-controlled.
-- Activation records the actual start time; no midnight scheduler can open it.
-- Keep all eligibility and winner-verification checks aligned to 10 likes / 10 referrals.
BEGIN;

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
  IF length(trim(COALESCE(p_reason,''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'A reason is required';
  END IF;
  IF p_push_enabled AND NOT p_enabled THEN
    RAISE EXCEPTION 'Push announcements require an enabled campaign';
  END IF;

  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Giveaway unavailable'; END IF;
  prior := to_jsonb(campaign);

  UPDATE public.avengers_giveaway_campaign
  SET enabled=p_enabled,
      push_enabled=p_push_enabled,
      starts_at=CASE
        WHEN p_enabled AND starts_at > clock_timestamp() THEN clock_timestamp()
        ELSE starts_at
      END,
      updated_at=clock_timestamp()
  WHERE id=true
  RETURNING * INTO campaign;

  IF p_enabled THEN
    INSERT INTO public.avengers_giveaway_referrals(inviter_id,referred_user_id)
    SELECT inviter.id,referred.id
    FROM auth.users auth_user
    JOIN public.users referred ON referred.id=auth_user.id
    JOIN public.users inviter
      ON lower(inviter.username)=lower(auth_user.raw_user_meta_data->>'giveaway_referrer_username')
    WHERE auth_user.created_at>=campaign.starts_at
      AND auth_user.created_at<COALESCE(campaign.ends_at,'infinity'::timestamptz)
      AND auth_user.raw_user_meta_data->>'giveaway_referrer_username' IS NOT NULL
      AND inviter.id<>referred.id
      AND inviter.account_erased_at IS NULL
      AND referred.account_erased_at IS NULL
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

CREATE OR REPLACE FUNCTION public.admin_avengers_giveaway_action(
  p_action text,p_user_id uuid,p_reason text,p_cinema text DEFAULT NULL,p_ticket_reference text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  target public.avengers_giveaway_completions;
  current_likes integer := 0;
  current_referrals integer := 0;
  participant_active boolean := false;
  campaign public.avengers_giveaway_campaign;
  current_position integer := 0;
BEGIN
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=actor AND is_admin) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
  END IF;
  IF length(trim(COALESCE(p_reason,''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'A reason is required';
  END IF;
  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Giveaway unavailable'; END IF;
  SELECT * INTO target FROM public.avengers_giveaway_completions WHERE user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Winner record not found'; END IF;

  IF p_action IN ('approve','issue_ticket') THEN
    SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user_id
      AND u.account_erased_at IS NULL AND u.status='active'
      AND NOT u.is_banned AND NOT u.is_suspended AND NOT u.is_flagged)
      INTO participant_active;
    SELECT count(DISTINCT liked.user_id)::integer INTO current_likes
    FROM public.posts p
    CROSS JOIN LATERAL unnest(COALESCE(p.liked_by,'{}'::uuid[])) AS liked(user_id)
    JOIN public.users liker ON liker.id=liked.user_id
    WHERE p.id=target.qualifying_post_id AND p.user_id=p_user_id
      AND p.created_at >= campaign.starts_at
      AND p.moderation_status='approved'
      AND lower(COALESCE(p.visibility,'public'))='public' AND p.group_id IS NULL
      AND liked.user_id<>p_user_id AND liker.account_erased_at IS NULL
      AND liker.status='active' AND NOT liker.is_banned
      AND NOT liker.is_suspended AND NOT liker.is_flagged;
    SELECT count(*)::integer INTO current_referrals
    FROM public.avengers_giveaway_referrals r
    JOIN public.users u ON u.id=r.referred_user_id
    WHERE r.inviter_id=p_user_id AND u.account_erased_at IS NULL
      AND u.status='active' AND NOT u.is_banned AND NOT u.is_suspended
      AND NOT u.is_flagged;
    IF NOT participant_active OR current_likes<campaign.likes_required
       OR current_referrals<campaign.referrals_required THEN
      RAISE EXCEPTION 'Entry no longer meets the giveaway requirements; reject or investigate it';
    END IF;
    SELECT count(*)::integer+1 INTO current_position
    FROM public.avengers_giveaway_completions c
    JOIN public.users u ON u.id=c.user_id
    WHERE c.campaign_id=true AND c.verification_status<>'rejected'
      AND (c.ticket_status='issued' OR (u.account_erased_at IS NULL AND u.status='active'
        AND NOT u.is_banned AND NOT u.is_suspended AND NOT u.is_flagged))
      AND (c.completed_at,c.id)<(target.completed_at,target.id);
    IF current_position>campaign.max_winners THEN
      RAISE EXCEPTION 'Entry is currently waitlisted until a winner place becomes available';
    END IF;
  END IF;

  IF p_action='approve' THEN
    IF target.verification_status<>'pending' THEN
      RAISE EXCEPTION 'Only pending entries can be approved';
    END IF;
    UPDATE public.avengers_giveaway_completions
    SET verification_status='approved',verified_by=actor,verified_at=clock_timestamp(),
        verification_reason=trim(p_reason)
    WHERE user_id=p_user_id RETURNING * INTO target;
  ELSIF p_action='reject' THEN
    IF target.ticket_status='issued' THEN RAISE EXCEPTION 'An issued ticket cannot be rejected'; END IF;
    UPDATE public.avengers_giveaway_completions
    SET verification_status='rejected',verified_by=actor,verified_at=clock_timestamp(),
        verification_reason=trim(p_reason)
    WHERE user_id=p_user_id RETURNING * INTO target;
  ELSIF p_action='issue_ticket' THEN
    IF target.verification_status<>'approved'
       OR length(trim(COALESCE(p_cinema,'')))<2
       OR length(trim(COALESCE(p_ticket_reference,'')))<3 THEN
      RAISE EXCEPTION 'Approve the winner and provide cinema and ticket reference first';
    END IF;
    UPDATE public.avengers_giveaway_completions
    SET ticket_status='issued',cinema=trim(p_cinema),ticket_reference=trim(p_ticket_reference)
    WHERE user_id=p_user_id AND ticket_status='unfulfilled'
    RETURNING * INTO target;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket has already been fulfilled'; END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported giveaway action';
  END IF;

  INSERT INTO public.avengers_giveaway_admin_audit(actor_id,action,subject_user_id,reason,after_state)
  VALUES(actor,p_action,p_user_id,trim(p_reason),to_jsonb(target));
  RETURN to_jsonb(target);
END $$;

COMMIT;
