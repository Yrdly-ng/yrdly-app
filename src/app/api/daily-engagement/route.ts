import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { lagosPromptClock, DAILY_PROMPTS_ENABLED } from '@/lib/daily-prompts/daily-prompt-clock';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { date, hour } = lagosPromptClock();
  const empty = { date, activityType: null, prompt: null, challenge: null };
  const { data: slot, error } = await supabaseAdmin.from('daily_engagement_schedule')
    .select('activity_type,prompt_id,challenge_id')
    .eq('engagement_date',date).eq('status','scheduled').maybeSingle();
  if (error) return NextResponse.json({error:'Daily engagement is temporarily unavailable'},{status:503});
  if (!slot) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
  if (slot.activity_type === 'prompt') {
    if (hour < 7) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    if (!DAILY_PROMPTS_ENABLED() || !slot.prompt_id) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    const {data:prompt,error:promptError}=await supabaseAdmin.from('daily_prompts')
      .select('id,prompt_date,question,category,status').eq('id',slot.prompt_id).eq('status','approved').maybeSingle();
    if(promptError)return NextResponse.json({error:'Daily engagement is temporarily unavailable'},{status:503});
    if(!prompt || prompt.prompt_date!==date)return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    return NextResponse.json({date,activityType:'prompt',prompt,challenge:null},{headers:{'Cache-Control':'no-store'}});
  }
  if (slot.activity_type === 'challenge' && slot.challenge_id) {
    const {data:challenge,error:challengeError}=await supabaseAdmin.from('daily_challenges')
      .select('id,title,prompt,category,format,starts_at,ends_at,status,slug,scope,state,lga,ward')
      .eq('id',slot.challenge_id).in('status',['scheduled','active']).maybeSingle();
    if(challengeError)return NextResponse.json({error:'Daily engagement is temporarily unavailable'},{status:503});
    if(!challenge)return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    const { data: { user } } = await getAuthenticatedUser(request);
    if (challenge.scope !== 'national') {
      if (!user) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
      const { data: home } = await supabaseAdmin.from('users').select('home_state,home_lga,home_ward').eq('id',user.id).maybeSingle();
      const inScope = !!home?.home_state && challenge.state === home.home_state &&
        (challenge.scope === 'state' ||
          (challenge.scope === 'lga' && challenge.lga === home.home_lga) ||
          (challenge.scope === 'ward' && challenge.lga === home.home_lga && challenge.ward === home.home_ward));
      if (!inScope) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    }
    const [{count},{data:reward},{data:ownSubmission,error:ownSubmissionError}] = await Promise.all([
      supabaseAdmin.from('posts').select('id',{count:'exact',head:true})
        .eq('daily_challenge_id',challenge.id).eq('moderation_status','approved').eq('visibility','public'),
      supabaseAdmin.from('daily_challenge_rewards').select('reward_type,network,data_size_mb,value_kobo,winner_count,terms')
        .eq('challenge_id',challenge.id).in('status',['approved','locked','fulfilled']).maybeSingle(),
      user ? supabaseAdmin.from('daily_challenge_participations').select('post_id').eq('challenge_id',challenge.id).eq('user_id',user.id).maybeSingle()
        : Promise.resolve({data:null,error:null}),
    ]);
    if (ownSubmissionError) return NextResponse.json({error:'Daily engagement is temporarily unavailable'},{status:503});
    return NextResponse.json({date,activityType:'challenge',prompt:null,challenge:{
      ...challenge,participant_count:count??0,reward:reward??null,
      has_joined:!!ownSubmission,own_submission_id:ownSubmission?.post_id??null,
    }},{headers:{'Cache-Control':'no-store'}});
  }
  return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
}
