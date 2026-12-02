-- Draw giveaway winners from the complete eligible population in one transaction.
-- This avoids the PostgREST row cap and prevents concurrent admins from drawing twice.
CREATE OR REPLACE FUNCTION public.draw_daily_challenge_winners(
  p_challenge_id uuid,
  p_admin_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $draw$
DECLARE
  challenge_row public.daily_challenges%ROWTYPE;
  reward_row public.daily_challenge_rewards%ROWTYPE;
  eligible_count integer;
  selection_batch uuid := gen_random_uuid();
  winner_payload jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.users
     WHERE id = p_admin_id AND is_admin IS TRUE
  ) THEN
    RAISE EXCEPTION 'Only an administrator can draw challenge winners' USING ERRCODE='42501';
  END IF;

  SELECT * INTO challenge_row
    FROM public.daily_challenges
   WHERE id = p_challenge_id
   FOR UPDATE;
  IF NOT FOUND OR challenge_row.ends_at > now()
     OR challenge_row.status NOT IN ('active','closed','archived') THEN
    RAISE EXCEPTION 'The challenge must have ended before selecting winners' USING ERRCODE='23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.daily_challenge_winners
     WHERE challenge_id = p_challenge_id
  ) THEN
    RAISE EXCEPTION 'Winners have already been selected for this challenge' USING ERRCODE='23514';
  END IF;

  SELECT * INTO reward_row
    FROM public.daily_challenge_rewards
   WHERE challenge_id = p_challenge_id
   FOR UPDATE;
  IF NOT FOUND OR reward_row.status NOT IN ('approved','locked') THEN
    RAISE EXCEPTION 'An approved YRDLY-funded reward is required' USING ERRCODE='23514';
  END IF;

  SELECT count(*)::integer INTO eligible_count
    FROM public.posts p
    JOIN public.users u ON u.id = p.user_id
   WHERE p.daily_challenge_id = p_challenge_id
     AND p.moderation_status = 'approved'
     AND p.visibility = 'public'
     AND p.created_at >= challenge_row.starts_at
     AND p.created_at <= challenge_row.ends_at
     AND u.phone_verified IS TRUE
     AND u.status = 'active'
     AND u.is_suspended IS FALSE
     AND u.is_banned IS FALSE;

  IF eligible_count = 0 THEN
    RAISE EXCEPTION 'No entries meet the verified-account eligibility requirement' USING ERRCODE='23514';
  END IF;

  IF reward_row.status = 'approved' THEN
    UPDATE public.daily_challenge_rewards
       SET status = 'locked'
     WHERE id = reward_row.id;
  END IF;

  IF challenge_row.status = 'active' THEN
    UPDATE public.daily_challenges
       SET status = 'closed', updated_at = now()
     WHERE id = p_challenge_id;
  END IF;

  WITH eligible AS (
    SELECT p.id, p.user_id
      FROM public.posts p
      JOIN public.users u ON u.id = p.user_id
     WHERE p.daily_challenge_id = p_challenge_id
       AND p.moderation_status = 'approved'
       AND p.visibility = 'public'
       AND p.created_at >= challenge_row.starts_at
       AND p.created_at <= challenge_row.ends_at
       AND u.phone_verified IS TRUE
       AND u.status = 'active'
       AND u.is_suspended IS FALSE
       AND u.is_banned IS FALSE
  ),
  chosen AS (
    SELECT id, user_id
      FROM eligible
     ORDER BY gen_random_uuid()
     LIMIT reward_row.winner_count
  ),
  inserted AS (
    INSERT INTO public.daily_challenge_winners(
      challenge_id,reward_id,user_id,submission_post_id,selection_method,
      eligible_entry_count,selection_batch,selected_by
    )
    SELECT p_challenge_id,reward_row.id,chosen.user_id,chosen.id,'random_draw',
           eligible_count,selection_batch,p_admin_id
      FROM chosen
    RETURNING id,user_id,submission_post_id,delivery_status,selected_at
  )
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object(
      'id',id,
      'user_id',user_id,
      'submission_post_id',submission_post_id,
      'delivery_status',delivery_status,
      'selected_at',selected_at
    )),
    '[]'::jsonb
  )
  INTO winner_payload
  FROM inserted;

  RETURN jsonb_build_object(
    'selection_batch',selection_batch,
    'eligible_entry_count',eligible_count,
    'winners',winner_payload
  );
END;
$draw$;

REVOKE ALL ON FUNCTION public.draw_daily_challenge_winners(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draw_daily_challenge_winners(uuid,uuid) TO service_role;
