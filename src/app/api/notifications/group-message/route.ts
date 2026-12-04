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
      supabaseAdmin.from('messages').select('id,sender_id,conversation_id,message_type,text,deleted_for_everyone_at,created_at').eq('id', body.messageId).maybeSingle(),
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

    // Resolve @mentions only against active members of this group.
    const mentionNames = typeof message?.text === 'string'
      ? Array.from(
          new Set(
            Array.from(message.text.matchAll(/(?:^|[^a-zA-Z0-9_.-])@([a-zA-Z0-9_.-]+)/g))
              .map((match) => match[1].toLowerCase())
          )
        )
      : [];
    let mentionRecipients: typeof recipients = [];
    if (mentionNames.length > 0 && recipients.length > 0) {
      const { data: profiles, error: profilesError } = await supabaseAdmin
        .from('public_profiles')
        .select('id,username')
        .in('id', recipients.map((member) => member.user_id));
      if (profilesError) throw profilesError;
      const mentionedIds = new Set(
        (profiles || [])
          .filter((profile) => typeof profile.username === 'string' && mentionNames.includes(profile.username.toLowerCase()))
          .map((profile) => profile.id)
      );
      mentionRecipients = recipients.filter((member) => mentionedIds.has(member.user_id));
    }

    const mentionIds = new Set(mentionRecipients.map((member) => member.user_id));
    const regularRecipients = recipients.filter((member) => !mentionIds.has(member.user_id));

    // The client can retry notification delivery after an uncertain response.
    // Skip recipients who already have this exact message notification.
    let pendingRecipients = regularRecipients;
    let pendingMentionRecipients = mentionRecipients;
    if (regularRecipients.length > 0) {
      const { data: existingNotifications, error: existingError } = await supabaseAdmin
        .from('notifications')
        .select('user_id')
        .in('type', ['message', 'group_message'])
        .eq('related_id', conversation.id)
        .contains('data', { messageId: message.id })
        .in('user_id', regularRecipients.map((member) => member.user_id));
      if (existingError) throw existingError;
      const alreadyNotified = new Set((existingNotifications || []).map((row) => row.user_id));
      pendingRecipients = regularRecipients.filter((member) => !alreadyNotified.has(member.user_id));
    }
    if (mentionRecipients.length > 0) {
      const { data: existingMentions, error: mentionError } = await supabaseAdmin
        .from('notifications')
        .select('user_id')
        .eq('type', 'group_mention')
        .eq('related_id', conversation.id)
        .contains('data', { messageId: message.id })
        .in('user_id', mentionRecipients.map((member) => member.user_id));
      if (mentionError) throw mentionError;
      const alreadyMentioned = new Set((existingMentions || []).map((row) => row.user_id));
      pendingMentionRecipients = mentionRecipients.filter((member) => !alreadyMentioned.has(member.user_id));
    }

    const results = await Promise.allSettled([
      ...pendingRecipients.map((member) => NotificationService.createNotification({
        userId: member.user_id,
        type: 'group_message',
        senderId: user.id,
        relatedId: conversation.id,
        relatedType: 'conversation',
        title,
        message: actorName + ' sent a message in ' + title + '.',
        data: { conversationId: conversation.id, messageId: message.id, groupName: title },
      })),
      ...pendingMentionRecipients.map((member) => NotificationService.createNotification({
        userId: member.user_id,
        type: 'group_mention',
        senderId: user.id,
        relatedId: conversation.id,
        relatedType: 'conversation',
        title: 'You were mentioned',
        message: actorName + ' mentioned you in ' + title + '.',
        data: { conversationId: conversation.id, messageId: message.id, groupName: title },
      })),
    ]);

    const sentCount = results.filter((result) => result.status === 'fulfilled').length;
    const pendingCount = pendingRecipients.length + pendingMentionRecipients.length;
    const duplicateCount = results.filter((result) =>
      result.status === 'rejected' && (result.reason as { code?: string })?.code === '23505'
    ).length;
    if (sentCount === 0 && pendingCount > duplicateCount) {
      const failed = results.find((result) =>
        result.status === 'rejected' && (result.reason as { code?: string })?.code !== '23505'
      );
      if (failed && failed.status === 'rejected') throw failed.reason;
      throw new Error('Group notifications could not be delivered');
    }
    return NextResponse.json({
      sentCount,
      alreadyNotifiedCount:
        regularRecipients.length - pendingRecipients.length +
        mentionRecipients.length - pendingMentionRecipients.length +
        duplicateCount,
      mentionCount: pendingMentionRecipients.length,
      mutedCount: Math.max(0, (members || []).length - recipients.length - 1),
    });
  } catch (error) {
    captureWebError(error, { operation: 'notification.group-message' });
    return NextResponse.json({ error: 'Group notifications are temporarily unavailable.' }, { status: 503 });
  }
}
