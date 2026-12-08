import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { lagosPromptClock } from '@/lib/daily-prompts/daily-prompt-clock';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validDate = (v: unknown): v is string => typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v + 'T00:00:00Z')) &&
  new Date(v + 'T00:00:00Z').toISOString().slice(0,10) === v;

async function adminUser(request: Request) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return { user: null, status: 401 };
  const { data, error: profileError } = await supabaseAdmin.from('users')
    .select('is_admin').eq('id', user.id).single();
  if (profileError || data?.is_admin !== true) return { user: null, status: 403 };
  return { user, status: 200 };
}

export async function GET(request: NextRequest) {
  const auth = await adminUser(request);
  if (!auth.user) return NextResponse.json({ error: 'Forbidden' }, { status: auth.status });
  const [{ data: schedule, error: scheduleError }, { data: prompts, error: promptError },
    { data: challenges, error: challengeError }] = await Promise.all([
    supabaseAdmin.from('daily_engagement_schedule')
      .select('id,engagement_date,activity_type,prompt_id,challenge_id,status,updated_at')
      .gte('engagement_date',lagosPromptClock().date).order('engagement_date',{ascending:true}).limit(120),
    supabaseAdmin.from('daily_prompts').select('id,prompt_date,question,status')
      .in('status',['draft','approved']).order('prompt_date',{ascending:true}).limit(120),
    supabaseAdmin.from('daily_challenges').select('id,title,prompt,starts_at,ends_at,status,scope')
      .in('status',['draft','scheduled','active','paused']).order('starts_at',{ascending:true}).limit(120),
  ]);
  if (scheduleError || promptError || challengeError)
    return NextResponse.json({ error: 'Could not load the daily engagement calendar' }, { status: 503 });
  return NextResponse.json({ schedule: schedule ?? [], prompts: prompts ?? [], challenges: challenges ?? [] },
    { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const auth = await adminUser(request);
  if (!auth.user) return NextResponse.json({ error: 'Forbidden' }, { status: auth.status });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== 'string' || !validDate(body.date))
    return NextResponse.json({ error: 'Choose a valid Nigeria-local date and action' }, { status: 400 });
  if (body.date < lagosPromptClock().date)
    return NextResponse.json({ error: 'Past dates cannot be scheduled or changed' }, { status: 400 });

  if (body.action === 'cancel') {
    const { data, error } = await supabaseAdmin.from('daily_engagement_schedule')
      .update({ status:'cancelled',updated_by:auth.user.id,updated_at:new Date().toISOString() })
      .eq('engagement_date',body.date).eq('status','scheduled')
      .select('id,engagement_date,status').maybeSingle();
    if (error) return NextResponse.json({ error:'Could not cancel this schedule' },{status:503});
    if (!data) return NextResponse.json({ error:'No active schedule exists for this date' },{status:404});
    return NextResponse.json({ schedule:data });
  }

  if (body.action !== 'schedule' || !['prompt','challenge'].includes(body.activityType) || !UUID.test(body.contentId ?? ''))
    return NextResponse.json({ error:'Choose either a prompt or a challenge' },{status:400});

  let promptId: string | null = null;
  let challengeId: string | null = null;
  if (body.activityType === 'prompt') {
    const { data, error } = await supabaseAdmin.from('daily_prompts')
      .select('id,prompt_date,status').eq('id',body.contentId).maybeSingle();
    if (error) return NextResponse.json({error:'Could not verify the prompt'},{status:503});
    if (!data || data.status !== 'approved' || data.prompt_date !== body.date)
      return NextResponse.json({error:'Only an approved prompt created for this exact date can be scheduled'},{status:409});
    promptId = data.id;
  } else {
    const { data, error } = await supabaseAdmin.from('daily_challenges')
      .select('id,status,starts_at,ends_at,scope').eq('id',body.contentId).maybeSingle();
    if (error) return NextResponse.json({error:'Could not verify the challenge'},{status:503});
    const startDate = data?.starts_at ? new Date(data.starts_at).toLocaleDateString('en-CA',{timeZone:'Africa/Lagos'}) : '';
    const endDate = data?.ends_at ? new Date(data.ends_at).toLocaleDateString('en-CA',{timeZone:'Africa/Lagos'}) : '';
    if (!data || data.scope !== 'national' || !['scheduled','active'].includes(data.status) || startDate > body.date || endDate < body.date)
      return NextResponse.json({error:'Choose a nationwide scheduled or active challenge whose active window includes this calendar date'},{status:409});
    challengeId = data.id;
  }

  const { data, error } = await supabaseAdmin.from('daily_engagement_schedule').upsert({
    engagement_date:body.date,activity_type:body.activityType,prompt_id:promptId,challenge_id:challengeId,
    status:'scheduled',created_by:auth.user.id,updated_by:auth.user.id,updated_at:new Date().toISOString(),
  },{onConflict:'engagement_date'}).select('id,engagement_date,activity_type,prompt_id,challenge_id,status').single();
  if (error) {
    console.error('[daily-engagement-admin] schedule write failed',error.code);
    return NextResponse.json({error:error.code==='23503'?'Selected content no longer exists':error.code==='23514'?'This date is locked. Its featured activity cannot be changed after the Nigeria-local day begins.':'Could not save the daily schedule'},{status:['23503','23514'].includes(error.code??'')?409:503});
  }
  return NextResponse.json({schedule:data});
}
