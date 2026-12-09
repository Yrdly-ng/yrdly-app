import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';

export async function POST(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body.title !== 'string' || !body.title.trim() || body.title.length > 200 ||
      typeof body.description !== 'string' || !body.description.trim() || body.description.length > 5000 ||
      !['information', 'caution', 'urgent'].includes(body.severity) || !['safety', 'amber', 'info'].includes(body.type)) {
    return NextResponse.json({ error: 'Invalid alert' }, { status: 400 });
  }
  const { data: admin } = await supabaseAdmin.from('users').select('is_admin').eq('id', user.id).single();
  if (!admin?.is_admin) {
    // Stop double taps and alert floods before they reach the review queue.
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { data: recent } = await supabaseAdmin.from('safety_alerts')
      .select('title, created_at').eq('user_id', user.id).gte('created_at', since);
    const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
    const title = body.title.trim().toLowerCase();
    if (recent?.some(a => String(a.title).trim().toLowerCase() === title && Date.parse(a.created_at) > tenMinutesAgo))
      return NextResponse.json({ error: 'You sent this alert a moment ago. It is waiting for review.' }, { status: 429 });
    if ((recent?.length ?? 0) >= 5)
      return NextResponse.json({ error: 'You have sent several alerts in the last hour. Please try again later.' }, { status: 429 });
  }
  const fields = Object.fromEntries(['title', 'description', 'severity', 'type', 'area_name', 'state', 'lga', 'ward', 'action']
    .filter(key => typeof body[key] === 'string').map(key => [key, body[key]]));
  const { data, error: insertError } = await supabaseAdmin.from('safety_alerts')
    .insert({ ...fields, user_id: user.id, status: admin?.is_admin && body.publish === true ? 'approved' : 'pending' }).select().single();
  if (insertError) return NextResponse.json({ error: 'Could not create alert' }, { status: 500 });
  return NextResponse.json({ data });
}

export async function PATCH(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { data: admin } = await supabaseAdmin.from('users').select('is_admin').eq('id', user.id).single();
  if (!admin?.is_admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id) ||
      (body.action !== 'resolve' && !['approved', 'rejected'].includes(body.status))) return NextResponse.json({ error: 'Invalid moderation action' }, { status: 400 });
  if (body.action === 'resolve') {
    const { data, error: resolveError } = await supabaseAdmin.from('safety_alerts')
      .update({ is_resolved: true, resolved_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', body.id).eq('status', 'approved').select('id').maybeSingle();
    if (resolveError) return NextResponse.json({ error: 'Could not resolve alert' }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Only approved alerts can be resolved' }, { status: 409 });
    return NextResponse.json({ success: true });
  }
  const { error: updateError } = await supabaseAdmin.from('safety_alerts')
    .update({ status: body.status, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', body.id);
  return updateError ? NextResponse.json({ error: 'Could not moderate alert' }, { status: 500 }) : NextResponse.json({ success: true });
}
