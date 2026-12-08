BEGIN;
CREATE OR REPLACE FUNCTION private.run_community_action(cid uuid, action text, input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  c public.communities;
  mine public.community_memberships;
  target public.community_memberships;
  request public.community_join_requests;
  actor_role text;
  target_user uuid := nullif(input->>'userId','')::uuid;
  next_role text := input->>'role';
  invitation public.community_invites;
  transfer public.community_ownership_transfers;
  review public.community_content_reviews;
  target_post public.community_posts;
  target_comment public.community_comments;
  content_id uuid;
  content_kind text;
  text_value text := btrim(coalesce(input->>'content',''));
  image_values text[];
  video_values text[];
  mentions uuid[];
  announcement boolean := coalesce((input->>'announcement')::boolean,false);
  recipient uuid;
BEGIN
  IF actor IS NULL OR NOT public.is_current_session_active() THEN RAISE EXCEPTION 'Please sign in again' USING ERRCODE='28000'; END IF;
  SELECT * INTO c FROM public.communities WHERE id=cid AND approval_status='approved' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Community is unavailable'; END IF;
  SELECT * INTO mine FROM public.community_memberships WHERE community_id=cid AND user_id=actor;
  actor_role := private.community_role(cid,actor);
  IF action IN ('join','request','leave','accept_invite') AND mine.status='banned' THEN RAISE EXCEPTION 'You are banned from this community'; END IF;

  IF action='join' THEN
    IF c.privacy<>'open' THEN RAISE EXCEPTION 'Membership requires approval or an invitation'; END IF;
    INSERT INTO public.community_memberships(community_id,user_id,role,status,is_auto_joined)
      VALUES(cid,actor,'member','active',false)
      ON CONFLICT(community_id,user_id) DO UPDATE SET status='active',role='member',updated_at=now()
      WHERE community_memberships.status<>'active';
  ELSIF action='leave' THEN
    IF c.owner_id=actor THEN RAISE EXCEPTION 'Transfer ownership before leaving'; END IF;
    UPDATE public.community_memberships SET status='left',role='member',updated_at=now() WHERE community_id=cid AND user_id=actor AND status='active';
  ELSIF action='mute' THEN
    IF mine.status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Join this community first'; END IF;
    UPDATE public.community_memberships SET is_muted=coalesce((input->>'muted')::boolean,false),muted_at=CASE WHEN (input->>'muted')::boolean THEN now() END,updated_at=now() WHERE community_id=cid AND user_id=actor;
  ELSIF action='request' THEN
    IF c.privacy<>'request' THEN RAISE EXCEPTION 'This community does not accept join requests'; END IF;
    IF mine.status='active' THEN RAISE EXCEPTION 'You are already a member'; END IF;
    SELECT * INTO request FROM public.community_join_requests WHERE community_id=cid AND user_id=actor;
    IF request.status='pending' THEN RETURN jsonb_build_object('status','pending'); END IF;
    IF request.status='rejected' AND request.reviewed_at>now()-interval '7 days' THEN RAISE EXCEPTION 'You can reapply seven days after rejection'; END IF;
    INSERT INTO public.community_join_requests(community_id,user_id,status,message)
      VALUES(cid,actor,'pending',left(input->>'message',500))
      ON CONFLICT(community_id,user_id) DO UPDATE SET status='pending',message=excluded.message,created_at=now(),reviewed_at=NULL,reviewed_by=NULL;
  ELSIF action='withdraw' THEN
    UPDATE public.community_join_requests SET status='withdrawn' WHERE community_id=cid AND user_id=actor AND status='pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'No pending request'; END IF;
  ELSIF action='review_request' THEN
    IF actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin','moderator') THEN RAISE EXCEPTION 'Not authorized'; END IF;
    IF input->>'decision' NOT IN ('approved','rejected') OR input->>'decision' IS NULL THEN RAISE EXCEPTION 'Invalid decision'; END IF;
    SELECT * INTO target FROM public.community_memberships WHERE community_id=cid AND user_id=target_user;
    IF target.status='banned' THEN RAISE EXCEPTION 'Lift the ban before approving membership'; END IF;
    UPDATE public.community_join_requests SET status=input->>'decision',reviewed_by=actor,reviewed_at=now() WHERE community_id=cid AND user_id=target_user AND status='pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'No pending request'; END IF;
    IF input->>'decision'='approved' THEN
      INSERT INTO public.community_memberships(community_id,user_id,role,status,is_auto_joined) VALUES(cid,target_user,'member','active',false)
        ON CONFLICT(community_id,user_id) DO UPDATE SET status='active',role='member',updated_at=now();
    END IF;
  ELSIF action='invite' THEN
    IF actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin','moderator') THEN RAISE EXCEPTION 'Not authorized'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.followers WHERE follower_id=actor AND following_id=target_user)
      OR NOT EXISTS(SELECT 1 FROM public.followers WHERE follower_id=target_user AND following_id=actor)
      OR EXISTS(SELECT 1 FROM public.users WHERE (id=actor AND target_user=ANY(blocked_users)) OR (id=target_user AND actor=ANY(blocked_users))) THEN
      RAISE EXCEPTION 'Invitations require unblocked mutual friends';
    END IF;
    IF EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=cid AND user_id=target_user AND status IN ('active','banned')) THEN RAISE EXCEPTION 'This user is already a member or banned'; END IF;
    INSERT INTO public.community_invites(community_id,invited_user_id,invited_by,status,expires_at) VALUES(cid,target_user,actor,'pending',now()+interval '7 days')
      ON CONFLICT(community_id,invited_user_id) DO UPDATE SET invited_by=actor,status='pending',expires_at=excluded.expires_at,created_at=now(),responded_at=NULL;
  ELSIF action IN ('accept_invite','decline_invite','revoke_invite') THEN
    IF action='revoke_invite' THEN
      IF actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin','moderator') THEN RAISE EXCEPTION 'Not authorized'; END IF;
    ELSE target_user:=actor; END IF;
    SELECT * INTO invitation FROM public.community_invites WHERE community_id=cid AND invited_user_id=target_user AND status='pending' FOR UPDATE;
    IF NOT FOUND OR invitation.expires_at<=now() THEN RAISE EXCEPTION 'No valid pending invitation'; END IF;
    IF action='accept_invite' THEN
      IF EXISTS(SELECT 1 FROM public.users WHERE (id=actor AND invitation.invited_by=ANY(blocked_users)) OR (id=invitation.invited_by AND actor=ANY(blocked_users))) THEN RAISE EXCEPTION 'Invitation is unavailable'; END IF;
      INSERT INTO public.community_memberships(community_id,user_id,role,status,is_auto_joined) VALUES(cid,actor,'member','active',false)
        ON CONFLICT(community_id,user_id) DO UPDATE SET status='active',role='member',updated_at=now() WHERE community_memberships.status<>'active';
    END IF;
    UPDATE public.community_invites SET status=CASE action WHEN 'accept_invite' THEN 'accepted' WHEN 'decline_invite' THEN 'declined' ELSE 'revoked' END,responded_at=now() WHERE id=invitation.id;
  ELSIF action IN ('offer_ownership','accept_ownership','decline_ownership','cancel_ownership','staff_recover') THEN
    IF c.type<>'interest' THEN RAISE EXCEPTION 'Official location communities remain under staff oversight'; END IF;
    IF action='offer_ownership' THEN
      IF actor_role IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Only the owner may transfer ownership'; END IF;
      IF target_user=actor OR NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=cid AND user_id=target_user AND status='active') THEN RAISE EXCEPTION 'Choose another active member'; END IF;
      INSERT INTO public.community_ownership_transfers(community_id,offered_by,recipient_id) VALUES(cid,actor,target_user)
        ON CONFLICT(community_id) DO UPDATE SET offered_by=actor,recipient_id=target_user,created_at=now();
    ELSIF action='staff_recover' THEN
      IF actor_role IS DISTINCT FROM 'staff' THEN RAISE EXCEPTION 'Staff only'; END IF;
      IF c.owner_id IS NOT NULL AND EXISTS(
        SELECT 1
        FROM public.community_memberships m
        JOIN public.users u ON u.id=m.user_id
        WHERE m.community_id=cid AND m.user_id=c.owner_id AND m.status='active'
          AND coalesce(u.status,'active')='active'
          AND NOT coalesce(u.is_suspended,false)
          AND NOT coalesce(u.is_banned,false)
          AND NOT coalesce(u.delete_requested,false)
      ) THEN RAISE EXCEPTION 'Community already has an active owner'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=cid AND user_id=target_user AND status='active') THEN RAISE EXCEPTION 'Choose an active member'; END IF;
      UPDATE public.communities SET owner_id=target_user,updated_at=now() WHERE id=cid;
      UPDATE public.community_memberships SET role='admin' WHERE community_id=cid AND user_id=target_user;
    ELSE
      SELECT * INTO transfer FROM public.community_ownership_transfers WHERE community_id=cid FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'No ownership offer'; END IF;
      IF action='cancel_ownership' THEN
        IF actor IS DISTINCT FROM c.owner_id THEN RAISE EXCEPTION 'Only the owner may cancel'; END IF;
      ELSE
        IF transfer.recipient_id<>actor OR transfer.offered_by IS DISTINCT FROM c.owner_id OR mine.status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Ownership offer is unavailable'; END IF;
        IF action='accept_ownership' THEN
          UPDATE public.communities SET owner_id=actor,updated_at=now() WHERE id=cid;
          UPDATE public.community_memberships SET role='admin',updated_at=now() WHERE community_id=cid AND user_id=actor;
        END IF;
      END IF;
      DELETE FROM public.community_ownership_transfers WHERE community_id=cid;
    END IF;
  ELSIF action='settings' THEN
    IF actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin') THEN RAISE EXCEPTION 'Not authorized'; END IF;
    IF c.is_official AND actor_role<>'staff' THEN RAISE EXCEPTION 'Staff manage official community settings'; END IF;
    IF char_length(btrim(input->>'name')) NOT BETWEEN 3 AND 60 OR char_length(coalesce(input->>'description',''))>500
      OR input->>'privacy' NOT IN ('open','request','invite') OR input->>'privacy' IS NULL
      OR jsonb_typeof(input->'rules') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Check community name, description, privacy and rules'; END IF;
    IF jsonb_array_length(input->'rules')>10 OR EXISTS(SELECT 1 FROM jsonb_array_elements(input->'rules') r WHERE jsonb_typeof(r)<>'string' OR char_length(r#>>'{}')>500) THEN RAISE EXCEPTION 'Use up to 10 rules of 500 characters'; END IF;
    UPDATE public.communities SET name=btrim(input->>'name'),description=btrim(input->>'description'),privacy=input->>'privacy',rules=input->'rules',
      avatar_url=coalesce(input->>'avatarUrl',avatar_url),banner_url=coalesce(input->>'bannerUrl',banner_url),updated_at=now() WHERE id=cid;
  ELSIF action IN ('role','ban','unban','remove') THEN
    IF target_user IS NULL OR target_user=actor OR target_user=c.owner_id THEN RAISE EXCEPTION 'Cannot change your own or the owner membership'; END IF;
    SELECT * INTO target FROM public.community_memberships WHERE community_id=cid AND user_id=target_user;
    IF NOT FOUND THEN RAISE EXCEPTION 'Member not found'; END IF;
    IF actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin','moderator') THEN RAISE EXCEPTION 'Not authorized'; END IF;
    IF actor_role='moderator' AND (target.role<>'member' OR action='role') THEN RAISE EXCEPTION 'Moderators may manage ordinary members only'; END IF;
    IF actor_role='admin' AND (target.role='admin' OR (action='role' AND next_role='admin')) THEN RAISE EXCEPTION 'Only the owner may manage admins'; END IF;
    IF action='unban' AND target.status<>'banned' THEN RAISE EXCEPTION 'This member is not banned'; END IF;
    IF action='role' THEN
      IF next_role IS NULL OR next_role NOT IN ('member','moderator','admin') OR target.status<>'active' THEN RAISE EXCEPTION 'Invalid role or inactive member'; END IF;
      UPDATE public.community_memberships SET role=next_role,updated_at=now() WHERE id=target.id;
    ELSE
      UPDATE public.community_memberships SET status=CASE action WHEN 'ban' THEN 'banned' ELSE 'left' END,role='member',updated_at=now() WHERE id=target.id;
    END IF;
  ELSIF action IN ('submit_post','submit_comment','edit_post','edit_comment') THEN
    IF mine.status IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Join this community before posting'; END IF;
    content_kind:=CASE WHEN action IN ('submit_post','edit_post') THEN 'post' ELSE 'comment' END;
    IF char_length(text_value)>(CASE WHEN content_kind='post' THEN 1000 ELSE 500 END) THEN RAISE EXCEPTION 'Your message is too long'; END IF;
    SELECT coalesce(array_agg(v),'{}') INTO image_values FROM jsonb_array_elements_text(coalesce(input->'imageUrls','[]')) v;
    SELECT coalesce(array_agg(v),'{}') INTO video_values FROM jsonb_array_elements_text(coalesce(input->'videoUrls','[]')) v;
    SELECT coalesce(array_agg(v::uuid),'{}') INTO mentions FROM jsonb_array_elements_text(coalesce(input->'mentions','[]')) v;
    IF char_length(text_value)=0 AND cardinality(image_values)+cardinality(video_values)=0 THEN RAISE EXCEPTION 'Write a message or add media'; END IF;
    IF cardinality(image_values)>10 OR cardinality(video_values)>3 OR cardinality(mentions)>20 THEN RAISE EXCEPTION 'Too many attachments or mentions'; END IF;
    IF content_kind='comment' AND cardinality(image_values)+cardinality(video_values)>0 THEN RAISE EXCEPTION 'Replies support text only'; END IF;
    IF announcement AND actor_role NOT IN ('staff','owner','admin') THEN RAISE EXCEPTION 'Only owners and admins may announce'; END IF;
    IF action='edit_post' THEN
      SELECT * INTO target_post FROM public.community_posts WHERE id=(input->>'postId')::uuid AND community_id=cid AND author_id=actor FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Post unavailable or not yours'; END IF;
    END IF;
    IF EXISTS(SELECT 1 FROM unnest(image_values||video_values) v WHERE NOT (
      (v LIKE 'storage://community-media/'||cid::text||'/'||actor::text||'/%'
       AND v NOT LIKE '%..%' AND v NOT LIKE '%\\%'
       AND EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='community-media' AND o.name=substring(v FROM length('storage://community-media/')+1)))
      OR (action='edit_post' AND v LIKE 'https://%' AND v=ANY(coalesce(target_post.image_urls,'{}')||coalesce(target_post.video_urls,'{}')))
    )) THEN RAISE EXCEPTION 'Use community media uploaded by your account'; END IF;
    IF EXISTS(
      SELECT 1 FROM (
        SELECT v AS reference,'image/'::text AS mime_prefix,10485760::numeric AS max_size FROM unnest(image_values) v
        UNION ALL SELECT v,'video/',41943040::numeric FROM unnest(video_values) v
      ) attachment
      JOIN storage.objects o ON o.bucket_id='community-media' AND o.name=substring(attachment.reference FROM length('storage://community-media/')+1)
      WHERE attachment.reference LIKE 'storage://community-media/%' AND (
        coalesce(o.metadata->>'mimetype','') NOT LIKE attachment.mime_prefix||'%'
        OR CASE WHEN coalesce(o.metadata->>'size','') ~ '^[0-9]+$' THEN (o.metadata->>'size')::numeric NOT BETWEEN 1 AND attachment.max_size ELSE true END
      )
    ) THEN RAISE EXCEPTION 'Attachments exceed community media limits or have the wrong media type'; END IF;
    IF EXISTS(SELECT 1 FROM unnest(mentions) uid WHERE NOT EXISTS(SELECT 1 FROM public.community_memberships WHERE community_id=cid AND user_id=uid AND status='active')) THEN RAISE EXCEPTION 'Mention active community members only'; END IF;
    IF action='submit_post' THEN
      INSERT INTO public.community_posts(community_id,author_id,author_name,author_image,content,image_urls,video_urls,moderation_status)
        SELECT cid,actor,u.name,u.avatar_url,text_value,image_values,video_values,'pending' FROM public.users u WHERE u.id=actor RETURNING id INTO content_id;
    ELSIF action='submit_comment' THEN
      IF NOT EXISTS(SELECT 1 FROM public.community_posts WHERE id=(input->>'postId')::uuid AND community_id=cid AND moderation_status='approved') THEN RAISE EXCEPTION 'Post is no longer available'; END IF;
      INSERT INTO public.community_comments(community_id,post_id,author_id,author_name,author_image,content,moderation_status)
        SELECT cid,(input->>'postId')::uuid,actor,u.name,u.avatar_url,text_value,'pending' FROM public.users u WHERE u.id=actor RETURNING id INTO content_id;
    ELSIF action='edit_post' THEN
      SELECT * INTO target_post FROM public.community_posts WHERE id=(input->>'postId')::uuid AND community_id=cid AND author_id=actor FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Post unavailable or not yours'; END IF;
      content_id:=target_post.id;
    ELSE
      SELECT * INTO target_comment FROM public.community_comments WHERE id=(input->>'commentId')::uuid AND community_id=cid AND author_id=actor FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Reply unavailable or not yours'; END IF;
      content_id:=target_comment.id;
    END IF;
    UPDATE public.community_content_reviews SET status='superseded' WHERE target_id=content_id AND status='pending';
    INSERT INTO public.community_content_reviews(community_id,kind,target_id,author_id,content,image_urls,video_urls,mentioned_user_ids,is_announcement,is_revision)
      VALUES(cid,content_kind,content_id,actor,text_value,image_values,video_values,mentions,announcement,action LIKE 'edit_%') RETURNING * INTO review;
    INSERT INTO public.community_jobs(community_id,kind,payload) VALUES(cid,'moderation',jsonb_build_object('reviewId',review.id));
    RETURN jsonb_build_object('id',content_id,'reviewId',review.id,'moderation_status','pending');
  ELSIF action='review_content' THEN
    IF actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin','moderator') THEN RAISE EXCEPTION 'Not authorized'; END IF;
    SELECT * INTO review FROM public.community_content_reviews WHERE id=(input->>'reviewId')::uuid AND community_id=cid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Review not found'; END IF;
    PERFORM private.resolve_community_content(review.id,input->>'decision',input->>'reason');
  ELSIF action IN ('delete_post','delete_comment','pin','report') THEN
    content_kind:=CASE WHEN action='delete_comment' OR input->>'kind'='comment' THEN 'comment' ELSE 'post' END;
    content_id:=coalesce(nullif(input->>'postId',''),nullif(input->>'commentId',''),nullif(input->>'targetId',''))::uuid;
    IF mine.status IS DISTINCT FROM 'active' AND actor_role IS DISTINCT FROM 'staff' THEN RAISE EXCEPTION 'Join this community first'; END IF;
    IF content_kind='post' THEN
      SELECT * INTO target_post FROM public.community_posts WHERE id=content_id AND community_id=cid;
      IF NOT FOUND THEN RAISE EXCEPTION 'Post unavailable'; END IF;
      recipient:=target_post.author_id;
    ELSE
      SELECT * INTO target_comment FROM public.community_comments WHERE id=content_id AND community_id=cid;
      IF NOT FOUND THEN RAISE EXCEPTION 'Reply unavailable'; END IF;
      recipient:=target_comment.author_id;
    END IF;
    IF action='report' THEN
      IF char_length(btrim(coalesce(input->>'reason',''))) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Explain your report in 3 to 500 characters'; END IF;
      INSERT INTO public.community_reports(community_id,reporter_id,target_id,kind,reason) VALUES(cid,actor,content_id,content_kind,btrim(input->>'reason'))
        ON CONFLICT(reporter_id,target_id,kind) DO NOTHING;
    ELSE
      IF (action='pin' OR recipient<>actor) AND (actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin','moderator')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
      IF action='pin' THEN UPDATE public.community_posts SET is_pinned=coalesce((input->>'pinned')::boolean,false),updated_at=now() WHERE id=content_id;
      ELSE
        UPDATE public.community_content_reviews SET status='superseded' WHERE target_id=content_id AND status='pending';
        IF content_kind='post' THEN DELETE FROM public.community_posts WHERE id=content_id; ELSE DELETE FROM public.community_comments WHERE id=content_id; END IF;
      END IF;
    END IF;
  ELSIF action='resolve_report' THEN
    IF actor_role IS NULL OR actor_role NOT IN ('staff','owner','admin','moderator') THEN RAISE EXCEPTION 'Not authorized'; END IF;
    UPDATE public.community_reports SET status='resolved' WHERE id=(input->>'reportId')::uuid AND community_id=cid;
  ELSE
    RAISE EXCEPTION 'Unknown community action';
  END IF;
  IF action='request' THEN
    FOR recipient IN SELECT user_id FROM public.community_memberships WHERE community_id=cid AND status='active' AND role IN ('admin','moderator') LOOP
      PERFORM private.community_notify(cid,recipient,'join_request','New community join request');
    END LOOP;
  ELSIF action='review_request' THEN
    PERFORM private.community_notify(cid,target_user,'request_'||(input->>'decision'),'Your community join request was '||(input->>'decision'));
  ELSIF action='invite' THEN
    PERFORM private.community_notify(cid,target_user,'invitation','You have been invited to a community');
  ELSIF action='offer_ownership' THEN
    PERFORM private.community_notify(cid,target_user,'ownership_offer','You have been offered community ownership');
  ELSIF action IN ('role','ban','unban','remove') THEN
    PERFORM private.community_notify(cid,target_user,'membership_'||action,'Your community membership has changed');
  END IF;
  RETURN jsonb_build_object('ok',true);
END;
$function$
;
COMMIT;
