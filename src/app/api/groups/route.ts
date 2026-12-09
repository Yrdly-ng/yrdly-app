import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { invokeServerFunction } from '@/lib/notifications/server-functions';

// Groups are created instantly by people with a verified phone number. The name,
// description and photo go through the same automatic check as posts; anyone can
// report a group and admins can remove it. There is no approval queue.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_OWNED = 10;
const MAX_NEW_PER_DAY = 3;

type Input = { id?: unknown; name?: unknown; description?: unknown; privacy?: unknown; avatar_url?: unknown };

function readFields(input: Input, partial: boolean) {
  const fields: Record<string, string | null> = {};
  if (!partial || input.name !== undefined) {
    if (typeof input.name !== 'string') return { error: 'Give the group a name.' };
    const name = input.name.trim().replace(/\s+/g, ' ');
    if (name.length < 3 || name.length > 60) return { error: 'The name must be 3 to 60 characters.' };
    fields.name = name;
  }
  if (!partial || input.description !== undefined) {
    const description = input.description == null ? '' : input.description;
    if (typeof description !== 'string' || description.length > 500)
      return { error: 'Keep the description under 500 characters.' };
    fields.description = description.trim();
  }
  if (!partial || input.privacy !== undefined) {
    if (input.privacy !== 'public' && input.privacy !== 'private') return { error: 'Choose public or private.' };
    fields.privacy = input.privacy;
  }
  if (input.avatar_url !== undefined) {
    if (input.avatar_url !== null && (typeof input.avatar_url !== 'string' || !/^https:\/\//.test(input.avatar_url) || input.avatar_url.length > 1000))
      return { error: 'That photo could not be used.' };
    fields.avatar_url = input.avatar_url as string | null;
  }
  return { fields };
}

/** Blocks only content the checker marks unsafe; a checker outage does not stop people. */
async function passesContentCheck(fields: Record<string, string | null>) {
  const text = [fields.name, fields.description].filter(Boolean).join('\n');
  const checks = await Promise.all([
    text ? invokeServerFunction(supabaseAdmin, 'moderate-content', { type: 'text', content: text }) : null,
    fields.avatar_url ? invokeServerFunction(supabaseAdmin, 'moderate-content', { type: 'image', content: fields.avatar_url }) : null,
  ]);
  return checks.every(check => !check || check.error || check.data?.isSafe !== false);
}

async function readBody(request: NextRequest): Promise<Input | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === 'object' ? body as Input : null;
}

export async function POST(request: NextRequest) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await readBody(request);
  if (!body) return NextResponse.json({ error: 'Invalid group details' }, { status: 400 });
  const parsed = readFields(body, false);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const { data: profile } = await supabaseAdmin.from('users')
    .select('phone_verified,home_state,home_lga').eq('id', user.id).maybeSingle();
  if (!profile?.phone_verified)
    return NextResponse.json({ error: 'Verify your phone number to start a group.' }, { status: 403 });

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [{ count: owned }, { count: recent }] = await Promise.all([
    supabaseAdmin.from('groups').select('id', { count: 'exact', head: true }).eq('owner_id', user.id),
    supabaseAdmin.from('groups').select('id', { count: 'exact', head: true }).eq('owner_id', user.id).gte('created_at', since),
  ]);
  if ((owned ?? 0) >= MAX_OWNED)
    return NextResponse.json({ error: `You can run up to ${MAX_OWNED} groups.` }, { status: 429 });
  if ((recent ?? 0) >= MAX_NEW_PER_DAY)
    return NextResponse.json({ error: 'You have started enough groups for today. Try again tomorrow.' }, { status: 429 });

  if (!(await passesContentCheck(parsed.fields)))
    return NextResponse.json({ error: 'That name, description or photo is not allowed on Yrdly.' }, { status: 422 });

  const { data: group, error: insertError } = await supabaseAdmin.from('groups').insert({
    ...parsed.fields,
    owner_id: user.id,
    state: profile.home_state ?? null,
    lga: profile.home_lga ?? null,
  }).select('*').single();
  if (insertError || !group) return NextResponse.json({ error: 'Could not start the group' }, { status: 500 });
  return NextResponse.json({ group });
}

async function loadEditable(request: NextRequest, body: Input | null) {
  const { data: { user }, error } = await getAuthenticatedUser(request);
  if (error || !user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  if (!body || typeof body.id !== 'string' || !UUID_PATTERN.test(body.id))
    return { response: NextResponse.json({ error: 'Invalid group' }, { status: 400 }) };
  const [{ data: group }, { data: account }] = await Promise.all([
    supabaseAdmin.from('groups').select('*').eq('id', body.id).maybeSingle(),
    supabaseAdmin.from('users').select('is_admin').eq('id', user.id).maybeSingle(),
  ]);
  if (!group) return { response: NextResponse.json({ error: 'Group not found' }, { status: 404 }) };
  return { user, group, isOwner: group.owner_id === user.id, isAdmin: account?.is_admin === true };
}

export async function PATCH(request: NextRequest) {
  const body = await readBody(request);
  const loaded = await loadEditable(request, body);
  if ('response' in loaded) return loaded.response;
  if (!loaded.isOwner) return NextResponse.json({ error: 'Only the owner can edit this group.' }, { status: 403 });
  const parsed = readFields(body!, true);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (!Object.keys(parsed.fields).length) return NextResponse.json({ group: loaded.group });
  if (!(await passesContentCheck(parsed.fields)))
    return NextResponse.json({ error: 'That name, description or photo is not allowed on Yrdly.' }, { status: 422 });

  const { data: group, error } = await supabaseAdmin.from('groups')
    .update(parsed.fields).eq('id', loaded.group.id).select('*').single();
  if (error || !group) return NextResponse.json({ error: 'Could not save the group' }, { status: 500 });
  // Opening a private group lets everyone who was waiting straight in.
  if (loaded.group.privacy === 'private' && group.privacy === 'public') {
    await supabaseAdmin.from('group_members').update({ status: 'active' })
      .eq('group_id', group.id).eq('status', 'pending');
  }
  return NextResponse.json({ group });
}

export async function DELETE(request: NextRequest) {
  const body = await readBody(request);
  const loaded = await loadEditable(request, body);
  if ('response' in loaded) return loaded.response;
  if (!loaded.isOwner && !loaded.isAdmin)
    return NextResponse.json({ error: 'Only the owner can delete this group.' }, { status: 403 });
  const { error } = await supabaseAdmin.from('groups').delete().eq('id', loaded.group.id);
  if (error) return NextResponse.json({ error: 'Could not delete the group' }, { status: 500 });
  return NextResponse.json({ ok: true });
}
