import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { DAILY_PROMPTS_ENABLED, lagosPromptClock, isVisiblePrompt } from '@/lib/daily-prompts/daily-prompt-clock';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { date, hour } = lagosPromptClock();
  if (!DAILY_PROMPTS_ENABLED()) {
    return NextResponse.json({ date, prompt: null, hasAnswered: false }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const promptId = request.nextUrl.searchParams.get('promptId');
  if (promptId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(promptId))
    return NextResponse.json({ error: 'Invalid question' }, { status: 400 });
  if (promptId === null && hour < 7)
    return NextResponse.json({ date, prompt: null, hasAnswered: false }, { headers: { 'Cache-Control': 'no-store' } });

  // Current-day prompts are visible only when the admin calendar selects Prompt.
  // Explicit promptId links remain available for historical answers and old notifications.
  let scheduledPromptId: string | null = null;
  if (promptId === null) {
    const { data: slot, error: slotError } = await supabaseAdmin.from('daily_engagement_schedule')
      .select('activity_type,prompt_id').eq('engagement_date',date).eq('status','scheduled').maybeSingle();
    if (slotError) return NextResponse.json({ error:'Question unavailable' },{status:503});
    if (slot?.activity_type !== 'prompt' || !slot.prompt_id)
      return NextResponse.json({ date, prompt:null, hasAnswered:false },{headers:{'Cache-Control':'no-store'}});
    scheduledPromptId = slot.prompt_id;
  }

  let query = supabaseAdmin.from('daily_prompts')
    .select('id,prompt_date,question,category,status').eq('status', 'approved');
  query = promptId === null ? query.eq('id', scheduledPromptId) : query.eq('id', promptId);
  const { data, error } = await query.maybeSingle();

  if (error) {
    console.error('Could not fetch approved daily prompt:', error.code);
    return NextResponse.json({ error: 'Question unavailable' }, { status: 503 });
  }
  if (promptId !== null && !isVisiblePrompt(data))
    return NextResponse.json({ error: 'Question unavailable' }, { status: 404 });
  if (promptId !== null && data?.prompt_date === date) {
    const { data: selectedActivity, error: scheduleError } = await supabaseAdmin.from('daily_engagement_schedule')
      .select('activity_type,prompt_id').eq('engagement_date',date).eq('status','scheduled').maybeSingle();
    if (scheduleError) return NextResponse.json({ error:'Question unavailable' },{status:503});
    if (selectedActivity?.activity_type !== 'prompt' || selectedActivity.prompt_id !== data.id)
      return NextResponse.json({ error:'Question unavailable' },{status:404});
  }
  const prompt = data && isVisiblePrompt(data) ? { id: data.id, prompt_date: data.prompt_date, question: data.question, category: data.category } : null;
  let hasAnswered = false;
  if (prompt) {
    const { data: { user }, error: authError } = await getAuthenticatedUser(request);
    if (authError && request.headers.get('authorization')?.startsWith('Bearer '))
      return NextResponse.json({ error: 'Sign in again to view your prompt status' }, { status: 401 });
    if (user) {
      const { data: answer, error: answerError } = await supabaseAdmin.from('posts')
        .select('id').eq('daily_prompt_id', prompt.id).eq('user_id', user.id).limit(1).maybeSingle();
      if (answerError) {
        console.error('Could not check daily prompt answer status:', answerError.code);
        return NextResponse.json({ error: 'Could not check answer status' }, { status: 503 });
      }
      hasAnswered = !!answer;
    }
  }
  return NextResponse.json({ date, prompt, hasAnswered }, { headers: { 'Cache-Control': 'no-store' } });
}
