import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { NotificationService } from '@/lib/notifications/server-notification-service';
import { captureWebError } from '@/lib/telemetry/sentry';

export async function POST(request: NextRequest) {
  try {
    const { data: { user }, error } = await getAuthenticatedUser(request);
    if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json().catch(() => null);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!body || !uuid.test(body.conversationId) || !uuid.test(body.messageId)) {
      return NextResponse.json({ error: 'Invalid group message reference' }, { status: 400 });
    }

    const { data: rate, error: rateError } = await supabaseAdmin.rpc('consume_rate_limit', {
      p_user_id: user.id,
      p_endpoint: '/api/notifications/group-message',
      p_max_requests: 60,
      p_window_seconds: 60,
    });
    if (rateError || !rate) return NextResponse.json({ error: 'Notification unavailable' }, { status: rateError ? 503 : 429 });

    const [{ data: conversation }, { data: senderMembership }, { data: message }] = await Promise.all([
      supabaseAdmin.from('conversations').select('id,type,title,participant_ids').eq('id', body.conversationId).maybeSingle(),
      supabaseAdmin.from('conversation_members').select('role,status').eq('conversation_id', body.conversationId).eq('user_id', user.id).maybeSingle(),
      supabaseAdmin.from('messages').select('id,sender_id,conversation_id,message_type,deleted_for_everyone_at,created_at').eq('id', body.messageId).maybeSingle(),
    ]);

    const authorized = conversation?.type === 'group'
      && conversation.participant_ids?.includes(user.id)
      && senderMembership?.status === 'active'
      && message?.conversation_id === conversation.id
      && message?.sender_id === user.id
      && message?.message_type === 'user'
      && !message?.deleted_for_everyone_at
      && !!message?.created_at
      && new Date(message.created_at).getTime() >= Date.now() - 2 * 60 * 1000;
    if (!authorized) return NextResponse.json({ error: 'Group notification is not supported by an authorized message' }, { status: 403 });

    const { data: members, error: membersError } = await supabaseAdmin
      .from('conversation_members')
      .select('user_id,muted_until')
      .eq('conversation_id', conversation.id)
      .eq('status', 'active');
    if (membersError) throw membersError;

    const now = Date.now();
    const recipients = (members || []).filter((member) =>
      member.user_id !== user.id &&
      (!member.muted_until || new Date(member.muted_until).getTime() <= now)
    );
    const title = conversation.title || 'Group chat';
    const { data: sender } = await supabaseAdmin.from('users').select('name').eq('id', user.id).maybeSingle();
    const actorName = typeof sender?.name === 'string' && sender.name.trim() ? sender.name.trim().slice(0, 80) : 'Someone';

    // The client can retry notification delivery after an uncertain response.
    // Skip recipients who already have this exact message notification.
    let pendingRecipients = recipients;
    if (recipients.length > 0) {
      const { data: existingNotifications, error: existingError } = await supabaseAdmin
        .from('notifications')
        .select('user_id')
        .eq('type', 'message')
        .eq('related_id', conversation.id)
        .contains('data', { messageId: message.id })
        .in('user_id', recipients.map((member) => member.user_id));
      if (existingError) throw existingError;
      const alreadyNotified = new Set((existingNotifications || []).map((row) => row.user_id));
      pendingRecipients = recipients.filter((member) => !alreadyNotified.has(member.user_id));
    }

    const results = await Promise.allSettled(pendingRecipients.map((member) =>
      NotificationService.createNotification({
        userId: member.user_id,
        type: 'message',
        senderId: user.id,
        relatedId: conversation.id,
        relatedType: 'conversation',
        title,
        message: `${actorName} sent a message in ${title}.`,
        data: { conversationId: conversation.id, messageId: message.id },
      })
    ));

    const sentCount = results.filter((result) => result.status === 'fulfilled').length;
    if (sentCount === 0 && pendingRecipients.length > 0) {
      const failed = results.find((result) => result.status === 'rejected');
      if (failed && failed.status === 'rejected') throw failed.reason;
      throw new Error('Group notifications could not be delivered');
    }
    return NextResponse.json({
      sentCount,
      alreadyNotifiedCount: recipients.length - pendingRecipients.length,
      mutedCount: (members || []).length - recipients.length - 1,
    });
  } catch (error) {
    captureWebError(error, { operation: 'notification.group-message' });
    return NextResponse.json({ error: 'Group notifications are temporarily unavailable.' }, { status: 503 });
  }
}
