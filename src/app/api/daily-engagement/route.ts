import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { lagosPromptClock, DAILY_PROMPTS_ENABLED } from '@/lib/daily-prompts/daily-prompt-clock';

export const dynamic = 'force-dynamic';

export async function GET() {
  const { date, hour } = lagosPromptClock();
  const empty = { date, activityType: null, prompt: null, challenge: null };
  if (hour < 7) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
  const { data: slot, error } = await supabaseAdmin.from('daily_engagement_schedule')
    .select('activity_type,prompt_id,challenge_id')
    .eq('engagement_date',date).eq('status','scheduled').maybeSingle();
  if (error) return NextResponse.json({error:'Daily engagement is temporarily unavailable'},{status:503});
  if (!slot) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
  if (slot.activity_type === 'prompt') {
    if (!DAILY_PROMPTS_ENABLED() || !slot.prompt_id) return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    const {data:prompt,error:promptError}=await supabaseAdmin.from('daily_prompts')
      .select('id,prompt_date,question,category,status').eq('id',slot.prompt_id).eq('status','approved').maybeSingle();
    if(promptError)return NextResponse.json({error:'Daily engagement is temporarily unavailable'},{status:503});
    if(!prompt || prompt.prompt_date!==date)return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    return NextResponse.json({date,activityType:'prompt',prompt,challenge:null},{headers:{'Cache-Control':'no-store'}});
  }
  if (slot.activity_type === 'challenge' && slot.challenge_id) {
    const {data:challenge,error:challengeError}=await supabaseAdmin.from('daily_challenges')
      .select('id,title,prompt,category,format,starts_at,ends_at,status,slug')
      .eq('id',slot.challenge_id).in('status',['scheduled','active']).maybeSingle();
    if(challengeError)return NextResponse.json({error:'Daily engagement is temporarily unavailable'},{status:503});
    if(!challenge)return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
    const [{count},{data:reward}] = await Promise.all([
      supabaseAdmin.from('posts').select('id',{count:'exact',head:true})
        .eq('daily_challenge_id',challenge.id).eq('moderation_status','approved').eq('visibility','public'),
      supabaseAdmin.from('daily_challenge_rewards').select('reward_type,network,data_size_mb,value_kobo,winner_count,terms')
        .eq('challenge_id',challenge.id).in('status',['approved','locked','fulfilled']).maybeSingle(),
    ]);
    return NextResponse.json({date,activityType:'challenge',prompt:null,challenge:{...challenge,participant_count:count??0,reward:reward??null}},{headers:{'Cache-Control':'no-store'}});
  }
  return NextResponse.json(empty,{headers:{'Cache-Control':'no-store'}});
}
