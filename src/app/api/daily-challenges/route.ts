import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const now = new Date().toISOString();
  // Promote scheduled challenges and close expired ones on demand. This keeps
  // publication windows correct without creating a new notification cron.
  await Promise.all([
    supabaseAdmin.from('daily_challenges').update({status:'active',updated_at:now})
      .eq('status','scheduled').lte('starts_at',now).gt('ends_at',now),
    supabaseAdmin.from('daily_challenges').update({status:'closed',updated_at:now})
      .eq('status','active').lte('ends_at',now),
  ]);
  const id = request.nextUrl.searchParams.get('id');
  const status = request.nextUrl.searchParams.get('status');
  const sort = request.nextUrl.searchParams.get('sort');
  const requestedPage = Number.parseInt(request.nextUrl.searchParams.get('page') || '1', 10);
  const page = Number.isFinite(requestedPage) ? Math.max(1, Math.min(requestedPage, 1000)) : 1;
  const pageSize = status === 'archive' ? 20 : 10;
  const rawSubmissionsPage = Number.parseInt(request.nextUrl.searchParams.get('submissionsPage') || '1', 10);
  const submissionsPage = Number.isFinite(rawSubmissionsPage) ? Math.max(1, Math.min(rawSubmissionsPage, 1000)) : 1;
  if (id && !UUID.test(id)) return NextResponse.json({ error: 'Invalid challenge' }, { status: 400 });

  let query = supabaseAdmin.from('daily_challenges')
    .select('id,slug,title,prompt,description,category,format,scope,state,lga,ward,starts_at,ends_at,status,rules,cover_image_url,created_at')
    .in('status', status === 'archive' ? ['closed','archived'] : status === 'upcoming' ? ['scheduled'] : ['active','scheduled','closed'])
    .order('starts_at', { ascending: status === 'upcoming' }).limit(500);
  if (id) query = supabaseAdmin.from('daily_challenges')
    .select('id,slug,title,prompt,description,category,format,scope,state,lga,ward,starts_at,ends_at,status,rules,cover_image_url,created_at')
    .eq('id', id).in('status', ['active','scheduled','closed','archived']);
  if (!id && status === 'upcoming') query = query.gt('starts_at', new Date().toISOString());
  else if (!id && status === 'archive') query = query.order('ends_at', { ascending: false });
  else if (!id) query = query.lte('starts_at', new Date().toISOString()).gte('ends_at', new Date().toISOString());

  const { data, error } = id ? await query.maybeSingle() : await query;
  if (error) {
    console.error('Daily challenge lookup failed:', error.code);
    return NextResponse.json({ error: 'Challenges are temporarily unavailable' }, { status: 503 });
  }
  if (id && !data) return NextResponse.json({ error: 'Challenge not found' }, { status: 404 });
  if (id) {
    const challenge = data as any;
    if (challenge.scope !== 'national') {
      const { data: { user } } = await getAuthenticatedUser(request);
      if (!user) return NextResponse.json({ error: 'Challenge not found' }, { status: 404 });
      const { data: home } = await supabaseAdmin.from('users').select('home_state,home_lga,home_ward').eq('id',user.id).maybeSingle();
      const inScope = !!home?.home_state && challenge.state === home.home_state &&
        (challenge.scope === 'state' ||
          (challenge.scope === 'lga' && challenge.lga === home.home_lga) ||
          (challenge.scope === 'ward' && challenge.lga === home.home_lga && challenge.ward === home.home_ward));
      if (!inScope) return NextResponse.json({ error: 'Challenge not found' }, { status: 404 });
    }
    const [{ count, error: countError }, { data: submissions, error: postsError }] = await Promise.all([
      supabaseAdmin.from('posts').select('id', { count: 'exact', head: true })
        .eq('daily_challenge_id', id).eq('moderation_status', 'approved').eq('visibility', 'public'),
      supabaseAdmin.from('posts').select('id,user_id,author_name,author_image,text,title,image_url,image_urls,video_urls,created_at,comment_count,liked_by')
        .eq('daily_challenge_id', id).eq('moderation_status', 'approved').eq('visibility', 'public')
        .order('created_at', { ascending: false }).range((submissionsPage - 1) * 30, submissionsPage * 30 - 1),
    ]);
    if (countError || postsError) return NextResponse.json({ error: 'Challenge responses are unavailable' }, { status: 503 });
    const { data: { user: viewer } } = await getAuthenticatedUser(request);
    const { data: participation, error: participationError } = viewer
      ? await supabaseAdmin.from('daily_challenge_participations').select('post_id,submitted_at')
          .eq('challenge_id',id).eq('user_id',viewer.id).maybeSingle()
      : { data: null, error: null };
    const { data: ownWinner, error: ownWinnerError } = viewer
      ? await supabaseAdmin.from('daily_challenge_winners')
          .select('id,approval_status,delivery_status,recipient_confirmed_received_at')
          .eq('challenge_id',id).eq('user_id',viewer.id).maybeSingle()
      : { data: null, error: null };
    if (participationError || ownWinnerError) return NextResponse.json({ error: 'Your challenge participation is unavailable' }, { status: 503 });
    const { data: ownSubmission, error: ownSubmissionError } = participation?.post_id
      ? await supabaseAdmin.from('posts').select('id,title,text,image_url,image_urls,video_urls,created_at,moderation_status')
          .eq('id',participation.post_id).eq('user_id',viewer?.id).maybeSingle()
      : { data: null, error: null };
    if (ownSubmissionError) return NextResponse.json({ error: 'Your challenge entry is unavailable' }, { status: 503 });
    const { data: reward } = await supabaseAdmin.from('daily_challenge_rewards')
      .select('reward_type,network,data_size_mb,value_kobo,winner_count,terms,status')
      .eq('challenge_id', id).in('status', ['approved','locked','fulfilled']).maybeSingle();
    const {data:leaderboardPosts} = await supabaseAdmin.from('posts')
      .select('id,user_id,author_name,author_image,comment_count,liked_by')
      .eq('daily_challenge_id',id).eq('moderation_status','approved').eq('visibility','public')
      .order('created_at',{ascending:false}).limit(1000);
    const leaderboardMap = new Map<string,{user_id:string;name:string;avatar:string|null;points:number;submissions:number;likes:number;comments:number}>();
    for (const post of leaderboardPosts ?? []) {
      const current = leaderboardMap.get(post.user_id) ?? {user_id:post.user_id,name:post.author_name||'YRDLY member',avatar:post.author_image||null,points:0,submissions:0,likes:0,comments:0};
      const likes = Array.isArray(post.liked_by) ? post.liked_by.length : 0;
      const comments = Number(post.comment_count)||0;
      current.submissions += 1; current.likes += likes; current.comments += comments;
      current.points += 3 + likes + comments * 2;
      leaderboardMap.set(post.user_id,current);
    }
    const leaderboard = Array.from(leaderboardMap.values()).sort((a,b)=>b.points-a.points).slice(0,10).map((person,index)=>({rank:index+1,name:person.name,avatar:person.avatar,points:person.points,submissions:person.submissions,likes:person.likes,comments:person.comments}));
    const { data: winnerRows } = await supabaseAdmin.from('daily_challenge_winners')
      .select('selected_at,delivery_status,approval_status,submission_post_id,recipient_confirmed_received_at')
      .eq('challenge_id',id).eq('approval_status','approved').order('selected_at',{ascending:true});
    const winnerPostIds = [...new Set((winnerRows ?? []).map(winner => winner.submission_post_id).filter(Boolean))];
    const { data: winnerPosts } = winnerPostIds.length
      ? await supabaseAdmin.from('posts').select('id,author_name,author_image').in('id',winnerPostIds)
      : { data: [] };
    const winnerPostsById = new Map((winnerPosts ?? []).map(post => [post.id,post]));
    const winners = ['closed','archived'].includes(challenge.status)
      ? (winnerRows ?? []).map((winner,index)=>({
          name: winnerPostsById.get(winner.submission_post_id)?.author_name || 'YRDLY member',
          avatar: winnerPostsById.get(winner.submission_post_id)?.author_image || null,
          selected_at: winner.selected_at,
          delivery_status: winner.recipient_confirmed_received_at ? 'received' : winner.delivery_status === 'delivered' ? 'delivered' : winner.delivery_status === 'verified' ? 'verified' : 'processing',
        }))
      : [];
    return NextResponse.json({ challenge: { ...challenge, participant_count: count ?? 0, reward }, submissions: submissions ?? [], own_submission: participation ? (ownSubmission ?? { id: null, created_at: participation.submitted_at }) : null, own_winner: ownWinner ?? null, submissions_page: submissionsPage, submissions_has_more: submissionsPage * 30 < (count ?? 0), leaderboard, winners },
      { headers: { 'Cache-Control': 'no-store' } });
  }
  let visible = Array.isArray(data) ? data : data ? [data] : [];
  const { data: { user } } = await getAuthenticatedUser(request);
  if (visible.length) {
    const { data: home } = user
      ? await supabaseAdmin.from('users').select('home_state,home_lga,home_ward').eq('id',user.id).maybeSingle()
      : { data: null };
    visible = visible.filter(challenge =>
      challenge.scope === 'national' ||
      (!!user && !!home?.home_state && challenge.state === home.home_state &&
        (challenge.scope === 'state' ||
          (challenge.scope === 'lga' && challenge.lga === home.home_lga) ||
          (challenge.scope === 'ward' && challenge.lga === home.home_lga && challenge.ward === home.home_ward)))
    );
  }
  if (sort === 'trending' && visible.length) {
    const ids = visible.map(challenge=>challenge.id);
    const sevenDaysAgo = new Date(Date.now()-7*86400000).toISOString();
    const [{data:posts},{data:events}] = await Promise.all([
      supabaseAdmin.from('posts').select('daily_challenge_id,liked_by,comment_count,created_at').in('daily_challenge_id',ids).eq('moderation_status','approved').eq('visibility','public').gte('created_at',sevenDaysAgo),
      supabaseAdmin.from('daily_challenge_events').select('challenge_id,event_type,created_at').in('challenge_id',ids).gte('created_at',sevenDaysAgo),
    ]);
    const scores = new Map<string,number>();
    for (const post of posts||[]) { const id=post.daily_challenge_id; const likes=Array.isArray(post.liked_by)?post.liked_by.length:0; const comments=Number(post.comment_count)||0; const ageDays=Math.max(0,(Date.now()-Date.parse(post.created_at))/86400000); const score=(3+likes+comments*2)/(1+ageDays); scores.set(id,(scores.get(id)||0)+score); }
    for (const event of events||[]) if(event.event_type==='challenge_shared') { const ageDays=Math.max(0,(Date.now()-Date.parse(event.created_at))/86400000); scores.set(event.challenge_id,(scores.get(event.challenge_id)||0)+2/(1+ageDays)); }
    visible = visible.slice().sort((a,b)=>(scores.get(b.id)||0)-(scores.get(a.id)||0));
  }
  const start = (page - 1) * pageSize;
  return NextResponse.json({ challenges: visible.slice(start, start + pageSize), page, page_size: pageSize, has_more: visible.length > start + pageSize }, { headers: { 'Cache-Control': 'no-store' } });
}
