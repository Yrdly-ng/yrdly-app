-- Avengers: Doomsday giveaway. Additive and disabled by default.
-- Apply only after review/approval; never modifies Daily Prompts or Daily Challenges.
BEGIN;

CREATE TABLE IF NOT EXISTS public.avengers_giveaway_campaign (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  slug text NOT NULL UNIQUE DEFAULT 'avengers-doomsday',
  starts_at timestamptz NOT NULL DEFAULT '2026-12-14T00:00:00+01:00',
  ends_at timestamptz,
  enabled boolean NOT NULL DEFAULT false,
  push_enabled boolean NOT NULL DEFAULT false,
  max_winners integer NOT NULL DEFAULT 5 CHECK (max_winners = 5),
  likes_required integer NOT NULL DEFAULT 20 CHECK (likes_required = 20),
  referrals_required integer NOT NULL DEFAULT 10 CHECK (referrals_required = 10),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO public.avengers_giveaway_campaign(id) VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.avengers_giveaway_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id boolean NOT NULL DEFAULT true REFERENCES public.avengers_giveaway_campaign(id),
  inviter_id uuid NOT NULL,
  referred_user_id uuid NOT NULL UNIQUE,
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT avengers_giveaway_no_self_referral CHECK (inviter_id <> referred_user_id)
);
CREATE INDEX IF NOT EXISTS avengers_giveaway_referrals_inviter_idx
  ON public.avengers_giveaway_referrals(inviter_id, captured_at);

CREATE TABLE IF NOT EXISTS public.avengers_giveaway_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id boolean NOT NULL DEFAULT true REFERENCES public.avengers_giveaway_campaign(id),
  user_id uuid NOT NULL,
  qualifying_post_id uuid NOT NULL,
  likes_at_completion integer NOT NULL CHECK (likes_at_completion >= 20),
  referrals_at_completion integer NOT NULL CHECK (referrals_at_completion >= 10),
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  verification_status text NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending','approved','rejected')),
  verified_by uuid,
  verified_at timestamptz,
  verification_reason text,
  ticket_status text NOT NULL DEFAULT 'unfulfilled'
    CHECK (ticket_status IN ('unfulfilled','issued','cancelled')),
  cinema text,
  ticket_reference text,
  UNIQUE(campaign_id,user_id),
  UNIQUE(campaign_id,qualifying_post_id)
);
CREATE TABLE IF NOT EXISTS public.avengers_giveaway_preferences (
  user_id uuid PRIMARY KEY,
  preferred_cinema text NOT NULL CHECK(length(trim(preferred_cinema)) BETWEEN 2 AND 120),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.avengers_giveaway_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avengers_giveaway_preferences FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.avengers_giveaway_preferences TO service_role;

CREATE UNIQUE INDEX IF NOT EXISTS avengers_giveaway_ticket_reference_unique
  ON public.avengers_giveaway_completions(ticket_reference)
  WHERE ticket_reference IS NOT NULL;

ALTER TABLE public.avengers_giveaway_campaign ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.avengers_giveaway_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.avengers_giveaway_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avengers_giveaway_campaign, public.avengers_giveaway_referrals,
  public.avengers_giveaway_completions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.avengers_giveaway_referrals TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.avengers_giveaway_completions TO service_role;
GRANT SELECT, UPDATE ON public.avengers_giveaway_campaign TO service_role;

CREATE OR REPLACE FUNCTION public.capture_avengers_giveaway_referral(p_inviter_username text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  inviter uuid;
  campaign public.avengers_giveaway_campaign;
  created timestamptz;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to record a referral' USING ERRCODE='42501'; END IF;
  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true;
  IF NOT FOUND OR NOT campaign.enabled OR clock_timestamp() < campaign.starts_at
    OR (campaign.ends_at IS NOT NULL AND clock_timestamp() >= campaign.ends_at) THEN
    RAISE EXCEPTION 'Giveaway referrals are not open';
  END IF;
  IF p_inviter_username IS NULL OR length(trim(p_inviter_username)) NOT BETWEEN 3 AND 30 THEN
    RAISE EXCEPTION 'Invalid referral code';
  END IF;
  SELECT id INTO inviter FROM public.users
    WHERE lower(username)=lower(trim(p_inviter_username)) AND account_erased_at IS NULL;
  IF inviter IS NULL OR inviter=actor THEN RAISE EXCEPTION 'Invalid referral code'; END IF;
  SELECT created_at INTO created FROM auth.users WHERE id=actor;
  IF created IS NULL OR created < campaign.starts_at THEN
    RAISE EXCEPTION 'Only newly registered accounts can count as referrals';
  END IF;
  INSERT INTO public.avengers_giveaway_referrals(inviter_id,referred_user_id)
    VALUES(inviter,actor) ON CONFLICT(referred_user_id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.avengers_giveaway_referrals WHERE referred_user_id=actor AND inviter_id=inviter) THEN
    RAISE EXCEPTION 'This account already has a referral attribution';
  END IF;
  RETURN jsonb_build_object('recorded',true);
END $$;

CREATE OR REPLACE FUNCTION public.read_avengers_giveaway()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  campaign public.avengers_giveaway_campaign;
  own_likes integer := 0;
  own_referrals integer := 0;
  winners jsonb := '[]'::jsonb;
  own_completion jsonb := NULL;
  own_cinema text := NULL;
  own_position integer := NULL;
BEGIN
  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Giveaway unavailable'; END IF;
  IF actor IS NOT NULL THEN
    SELECT COALESCE(max(like_total),0)::integer INTO own_likes
      FROM (
        SELECT count(DISTINCT liked.user_id)::integer AS like_total
        FROM public.posts p
        CROSS JOIN LATERAL unnest(COALESCE(p.liked_by,'{}'::uuid[])) AS liked(user_id)
        JOIN public.users liker ON liker.id=liked.user_id
        WHERE p.user_id=actor AND p.created_at>=campaign.starts_at AND p.moderation_status='approved'
          AND lower(COALESCE(p.visibility,'public'))='public' AND p.group_id IS NULL
          AND liked.user_id<>actor AND liker.account_erased_at IS NULL
          AND liker.status='active' AND NOT liker.is_banned AND NOT liker.is_suspended AND NOT liker.is_flagged
        GROUP BY p.id
      ) eligible_posts;
    SELECT count(*)::integer INTO own_referrals
      FROM public.avengers_giveaway_referrals r
      JOIN public.users u ON u.id=r.referred_user_id
      WHERE r.inviter_id=actor AND u.account_erased_at IS NULL
        AND u.status='active' AND NOT u.is_banned AND NOT u.is_suspended AND NOT u.is_flagged;
    SELECT to_jsonb(c) INTO own_completion FROM public.avengers_giveaway_completions c
      WHERE c.user_id=actor;
    SELECT preferred_cinema INTO own_cinema FROM public.avengers_giveaway_preferences WHERE user_id=actor;
    SELECT ranked.position INTO own_position FROM (
      SELECT c.user_id,row_number() OVER(ORDER BY c.completed_at,c.id)::integer AS position
      FROM public.avengers_giveaway_completions c
      JOIN public.users u ON u.id=c.user_id
      WHERE c.campaign_id=true AND c.verification_status<>'rejected'
        AND (c.ticket_status='issued' OR (u.account_erased_at IS NULL AND u.status='active'
          AND NOT u.is_banned AND NOT u.is_suspended AND NOT u.is_flagged))
    ) ranked WHERE ranked.user_id=actor;
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'position',ranked.position,'user_id',ranked.user_id,'name',ranked.name,
    'completed_at',ranked.completed_at,'verification_status',ranked.verification_status,
    'ticket_status',ranked.ticket_status,'cinema',ranked.cinema
  ) ORDER BY ranked.position),'[]'::jsonb) INTO winners
  FROM (
    SELECT row_number() OVER(ORDER BY c.completed_at,c.id)::integer position,
      c.user_id, CASE WHEN u.account_erased_at IS NULL THEN u.name ELSE 'YRDLY Member' END AS name,
      c.completed_at, c.verification_status,c.ticket_status,c.cinema
    FROM public.avengers_giveaway_completions c
    JOIN public.users u ON u.id=c.user_id
    WHERE c.campaign_id=true AND c.verification_status<>'rejected'
      AND (c.ticket_status='issued' OR (u.account_erased_at IS NULL AND u.status='active'
        AND NOT u.is_banned AND NOT u.is_suspended AND NOT u.is_flagged))
    ORDER BY c.completed_at,c.id LIMIT campaign.max_winners
  ) ranked;
  RETURN jsonb_build_object(
    'enabled',campaign.enabled AND clock_timestamp()>=campaign.starts_at
      AND (campaign.ends_at IS NULL OR clock_timestamp()<campaign.ends_at),
    'starts_at',campaign.starts_at,'ends_at',campaign.ends_at,
    'likes_required',campaign.likes_required,'referrals_required',campaign.referrals_required,
    'max_winners',campaign.max_winners,
    'likes_progress',own_likes,'referrals_progress',own_referrals,'preferred_cinema',own_cinema,
    'completed',own_completion IS NOT NULL AND COALESCE(own_completion->>'verification_status','')<>'rejected',
    'own_completion',own_completion,
    'own_position',own_position,
    'winners',winners,'winners_count',jsonb_array_length(winners),
    'remaining',greatest(campaign.max_winners-jsonb_array_length(winners),0)
  );
END $$;

CREATE OR REPLACE FUNCTION private.try_complete_avengers_giveaway(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  campaign public.avengers_giveaway_campaign;
  selected_post uuid;
  like_count integer := 0;
  referral_count integer := 0;
  actor_active boolean := false;
  result public.avengers_giveaway_completions;
BEGIN
  IF p_actor IS NULL THEN RETURN jsonb_build_object('qualified',false); END IF;
  SELECT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_actor
    AND u.account_erased_at IS NULL AND u.status='active'
    AND NOT u.is_banned AND NOT u.is_suspended AND NOT u.is_flagged)
    INTO actor_active;
  IF NOT actor_active THEN RETURN jsonb_build_object('qualified',false); END IF;
  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true FOR UPDATE;
  IF NOT FOUND OR NOT campaign.enabled OR clock_timestamp()<campaign.starts_at
    OR (campaign.ends_at IS NOT NULL AND clock_timestamp()>=campaign.ends_at) THEN
    RETURN jsonb_build_object('qualified',false);
  END IF;
  IF EXISTS(SELECT 1 FROM public.avengers_giveaway_completions WHERE user_id=p_actor) THEN
    SELECT * INTO result FROM public.avengers_giveaway_completions WHERE user_id=p_actor;
    RETURN jsonb_build_object('qualified',true,'already_recorded',true,'completion',to_jsonb(result));
  END IF;
  SELECT p.id,count(DISTINCT liked.user_id)::integer INTO selected_post,like_count
    FROM public.posts p
    CROSS JOIN LATERAL unnest(COALESCE(p.liked_by,'{}'::uuid[])) AS liked(user_id)
    JOIN public.users liker ON liker.id=liked.user_id
    WHERE p.user_id=p_actor AND p.created_at>=campaign.starts_at AND p.moderation_status='approved'
      AND lower(COALESCE(p.visibility,'public'))='public' AND p.group_id IS NULL
      AND liked.user_id<>p_actor AND liker.account_erased_at IS NULL
      AND liker.status='active' AND NOT liker.is_banned AND NOT liker.is_suspended AND NOT liker.is_flagged
    GROUP BY p.id
    HAVING count(DISTINCT liked.user_id)>=campaign.likes_required
    ORDER BY p.timestamp,p.id LIMIT 1;
  SELECT count(*)::integer INTO referral_count
    FROM public.avengers_giveaway_referrals r
    JOIN public.users u ON u.id=r.referred_user_id
    WHERE r.inviter_id=p_actor AND u.account_erased_at IS NULL
      AND u.status='active' AND NOT u.is_banned AND NOT u.is_suspended AND NOT u.is_flagged;
  IF selected_post IS NULL OR referral_count<campaign.referrals_required THEN
    RETURN jsonb_build_object('qualified',false,'likes',COALESCE(like_count,0),'referrals',referral_count);
  END IF;
  INSERT INTO public.avengers_giveaway_completions(user_id,qualifying_post_id,likes_at_completion,referrals_at_completion)
    VALUES(p_actor,selected_post,like_count,referral_count) ON CONFLICT(campaign_id,user_id) DO NOTHING
    RETURNING * INTO result;
  IF result.id IS NULL THEN
    SELECT * INTO result FROM public.avengers_giveaway_completions WHERE user_id=p_actor;
  END IF;
  RETURN jsonb_build_object('qualified',result.id IS NOT NULL,'completion',to_jsonb(result));
END $$;

CREATE OR REPLACE FUNCTION public.set_avengers_giveaway_cinema(p_cinema text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); saved public.avengers_giveaway_preferences;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sign in to save a cinema preference' USING ERRCODE='42501'; END IF;
  IF p_cinema IS NULL OR length(trim(p_cinema)) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'Enter a valid cinema name';
  END IF;
  INSERT INTO public.avengers_giveaway_preferences(user_id,preferred_cinema)
    VALUES(actor,trim(p_cinema))
    ON CONFLICT(user_id) DO UPDATE SET preferred_cinema=EXCLUDED.preferred_cinema,
      updated_at=clock_timestamp()
    RETURNING * INTO saved;
  RETURN to_jsonb(saved);
END $$;

CREATE OR REPLACE FUNCTION public.sync_avengers_giveaway_completion()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to continue' USING ERRCODE='42501'; END IF;
  RETURN private.try_complete_avengers_giveaway(auth.uid());
END $$;

CREATE OR REPLACE FUNCTION private.try_complete_avengers_giveaway_after_like()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.liked_by IS DISTINCT FROM OLD.liked_by THEN
    PERFORM private.try_complete_avengers_giveaway(NEW.user_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS avengers_giveaway_post_like_completion ON public.posts;
CREATE TRIGGER avengers_giveaway_post_like_completion
AFTER UPDATE OF liked_by ON public.posts FOR EACH ROW
EXECUTE FUNCTION private.try_complete_avengers_giveaway_after_like();

CREATE OR REPLACE FUNCTION private.try_complete_avengers_giveaway_after_referral()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.try_complete_avengers_giveaway(NEW.inviter_id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS avengers_giveaway_referral_completion ON public.avengers_giveaway_referrals;
CREATE TRIGGER avengers_giveaway_referral_completion
AFTER INSERT ON public.avengers_giveaway_referrals FOR EACH ROW
EXECUTE FUNCTION private.try_complete_avengers_giveaway_after_referral();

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
  IF length(trim(COALESCE(p_reason,''))) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'A reason is required'; END IF;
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
        AND p.created_at >= (SELECT starts_at FROM public.avengers_giveaway_campaign WHERE id=true)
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
    IF NOT participant_active OR current_likes<20 OR current_referrals<10 THEN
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
    IF target.verification_status<>'pending' THEN RAISE EXCEPTION 'Only pending entries can be approved'; END IF;
    UPDATE public.avengers_giveaway_completions SET verification_status='approved',
      verified_by=actor,verified_at=clock_timestamp(),verification_reason=trim(p_reason)
      WHERE user_id=p_user_id RETURNING * INTO target;
  ELSIF p_action='reject' THEN
    IF target.ticket_status='issued' THEN RAISE EXCEPTION 'An issued ticket cannot be rejected'; END IF;
    UPDATE public.avengers_giveaway_completions SET verification_status='rejected',
      verified_by=actor,verified_at=clock_timestamp(),verification_reason=trim(p_reason)
      WHERE user_id=p_user_id RETURNING * INTO target;
  ELSIF p_action='issue_ticket' THEN
    IF target.verification_status<>'approved' OR length(trim(COALESCE(p_cinema,'')))<2
      OR length(trim(COALESCE(p_ticket_reference,'')))<3 THEN
      RAISE EXCEPTION 'Approve the winner and provide cinema and ticket reference first';
    END IF;
    UPDATE public.avengers_giveaway_completions SET ticket_status='issued',
      cinema=trim(p_cinema),ticket_reference=trim(p_ticket_reference)
      WHERE user_id=p_user_id AND ticket_status='unfulfilled' RETURNING * INTO target;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ticket has already been fulfilled'; END IF;
  ELSE RAISE EXCEPTION 'Unsupported giveaway action'; END IF;
  INSERT INTO public.avengers_giveaway_admin_audit(actor_id,action,subject_user_id,reason,after_state)
    VALUES(actor,p_action,p_user_id,trim(p_reason),to_jsonb(target));
  RETURN to_jsonb(target);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_avengers_giveaway_state(
  p_enabled boolean,p_push_enabled boolean,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); campaign public.avengers_giveaway_campaign; prior jsonb; v_inviter record;
BEGIN
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=actor AND is_admin) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
  END IF;
  IF length(trim(COALESCE(p_reason,''))) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'A reason is required'; END IF;
  IF p_push_enabled AND NOT p_enabled THEN RAISE EXCEPTION 'Push announcements require an enabled campaign'; END IF;
  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true FOR UPDATE;
  prior:=to_jsonb(campaign);
  UPDATE public.avengers_giveaway_campaign SET enabled=p_enabled,push_enabled=p_push_enabled,
    updated_at=clock_timestamp() WHERE id=true RETURNING * INTO campaign;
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
  END IF;
  IF p_enabled THEN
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

CREATE OR REPLACE FUNCTION public.claim_avengers_giveaway_push_delivery(
  p_user_id uuid,p_opted_out boolean
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE claimed integer := 0;
BEGIN
  IF p_opted_out THEN
    INSERT INTO public.avengers_giveaway_push_deliveries(user_id,status,last_error)
      VALUES(p_user_id,'skipped','Recipient opted out of post updates.')
      ON CONFLICT(user_id) DO UPDATE
      SET status=CASE WHEN public.avengers_giveaway_push_deliveries.status='failed'
        THEN 'skipped' ELSE public.avengers_giveaway_push_deliveries.status END,
        last_error=CASE WHEN public.avengers_giveaway_push_deliveries.status='failed'
        THEN 'Recipient opted out of post updates.' ELSE public.avengers_giveaway_push_deliveries.last_error END;
    RETURN false;
  END IF;
  INSERT INTO public.avengers_giveaway_push_deliveries(user_id,status)
    VALUES(p_user_id,'queued') ON CONFLICT(user_id) DO NOTHING;
  GET DIAGNOSTICS claimed = ROW_COUNT;
  IF claimed=1 THEN RETURN true; END IF;
  UPDATE public.avengers_giveaway_push_deliveries
    SET status='queued',last_error=NULL,attempted_at=clock_timestamp()
    WHERE user_id=p_user_id AND status='failed';
  GET DIAGNOSTICS claimed = ROW_COUNT;
  RETURN claimed=1;
END $$;

REVOKE ALL ON FUNCTION public.claim_avengers_giveaway_push_delivery(uuid,boolean),
  public.capture_avengers_giveaway_referral(text),
  public.read_avengers_giveaway(),public.sync_avengers_giveaway_completion(),
  public.set_avengers_giveaway_cinema(text),
  public.admin_avengers_giveaway_action(text,uuid,text,text,text),
  public.admin_set_avengers_giveaway_state(boolean,boolean,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.claim_avengers_giveaway_push_delivery(uuid,boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.capture_avengers_giveaway_referral(text),
  public.read_avengers_giveaway(),public.sync_avengers_giveaway_completion(),
  public.set_avengers_giveaway_cinema(text),
  public.admin_avengers_giveaway_action(text,uuid,text,text,text),
  public.admin_set_avengers_giveaway_state(boolean,boolean,text) TO authenticated,service_role;


-- Capture referral attribution from trusted Supabase Auth signup metadata when
-- the public profile is first created. This works for web, mobile and OAuth
-- profile bootstrap without trusting a client-supplied referred-user ID.
CREATE OR REPLACE FUNCTION private.capture_avengers_giveaway_signup_referral()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  inviter_username text;
  inviter uuid;
  registered_at timestamptz;
  campaign public.avengers_giveaway_campaign;
BEGIN
  SELECT raw_user_meta_data->>'giveaway_referrer_username', created_at
    INTO inviter_username, registered_at
    FROM auth.users WHERE id=NEW.id;
  IF inviter_username IS NULL OR length(trim(inviter_username)) NOT BETWEEN 3 AND 30 THEN
    RETURN NEW;
  END IF;
  SELECT * INTO campaign FROM public.avengers_giveaway_campaign WHERE id=true;
  IF NOT FOUND OR NOT campaign.enabled OR registered_at < campaign.starts_at
    OR (campaign.ends_at IS NOT NULL AND registered_at >= campaign.ends_at) THEN
    RETURN NEW;
  END IF;
  SELECT id INTO inviter FROM public.users
    WHERE lower(username)=lower(trim(inviter_username)) AND account_erased_at IS NULL;
  IF inviter IS NULL OR inviter=NEW.id THEN RETURN NEW; END IF;
  INSERT INTO public.avengers_giveaway_referrals(inviter_id,referred_user_id)
    VALUES(inviter,NEW.id) ON CONFLICT(referred_user_id) DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS capture_avengers_giveaway_signup_referral ON public.users;
CREATE TRIGGER capture_avengers_giveaway_signup_referral
AFTER INSERT ON public.users FOR EACH ROW
EXECUTE FUNCTION private.capture_avengers_giveaway_signup_referral();


CREATE TABLE IF NOT EXISTS public.avengers_giveaway_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  action text NOT NULL,
  subject_user_id uuid,
  reason text NOT NULL,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.avengers_giveaway_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avengers_giveaway_admin_audit FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.avengers_giveaway_admin_audit TO service_role;

-- One-time announcement delivery ledger. Opt-outs are recorded as skipped so
-- retries cannot later deliver a campaign push to someone who opted out.
CREATE TABLE IF NOT EXISTS public.avengers_giveaway_push_deliveries (
  user_id uuid PRIMARY KEY,
  status text NOT NULL CHECK(status IN ('queued','sent','skipped','failed')),
  notification_id uuid,
  last_error text,
  attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz
);
ALTER TABLE public.avengers_giveaway_push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.avengers_giveaway_push_deliveries FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.avengers_giveaway_push_deliveries TO service_role;


-- Account erasure removes referral attribution, cinema preference and push
-- delivery metadata. Winner/ticket and admin audit records remain pseudonymised
-- as part of the existing ticketing_and_audit_history retention category.
CREATE OR REPLACE FUNCTION private.cleanup_avengers_giveaway_on_account_erasure()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.account_erased_at IS NULL AND NEW.account_erased_at IS NOT NULL THEN
    DELETE FROM public.avengers_giveaway_referrals
      WHERE inviter_id=NEW.id OR referred_user_id=NEW.id;
    DELETE FROM public.avengers_giveaway_preferences WHERE user_id=NEW.id;
    DELETE FROM public.avengers_giveaway_push_deliveries WHERE user_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cleanup_avengers_giveaway_on_account_erasure ON public.users;
CREATE TRIGGER cleanup_avengers_giveaway_on_account_erasure
AFTER UPDATE OF account_erased_at ON public.users
FOR EACH ROW EXECUTE FUNCTION private.cleanup_avengers_giveaway_on_account_erasure();

REVOKE ALL ON FUNCTION private.try_complete_avengers_giveaway(uuid),
  private.try_complete_avengers_giveaway_after_like(),
  private.try_complete_avengers_giveaway_after_referral(),
  private.capture_avengers_giveaway_signup_referral(),
  private.cleanup_avengers_giveaway_on_account_erasure()
  FROM PUBLIC,anon,authenticated;

COMMIT;
