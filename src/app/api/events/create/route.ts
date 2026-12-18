import { isMoneyAmount } from '@/lib/marketplace/price-policy';
import { invokeServerFunction } from '@/lib/notifications/server-functions';
import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/supabase/supabase-server';
import { supabaseAdmin } from '@/lib/supabase/supabase-admin';
import { EVENT_CONSTANTS } from '@/lib/shared/constants';
import { allowStagingPaidEventWithoutPayoutAccount, paylukEventCheckoutEnabled, PAID_TICKETS_UNAVAILABLE_MESSAGE } from '@/lib/events/payluk-event-checkout';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { data: { user }, error: authError } = await getAuthenticatedUser(request);
  if (authError || !user) {
    return NextResponse.json({ error: 'Invalid session' }, { status: authError?.status === 403 ? 403 : authError?.status === 503 ? 503 : 401 });
  }
  return NextResponse.json({
    allowPaidEventsWithoutPayoutAccount: allowStagingPaidEventWithoutPayoutAccount(),
    paidTicketsEnabled: paylukEventCheckoutEnabled(),
  });
}

/**
 * POST /api/events/create
 * Creates an event with ticket tiers for the authenticated mobile user.
 */
export async function POST(request: NextRequest) {
  try {
    const {
      data: { user },
      error: authError,
    } = await getAuthenticatedUser(request);
    if (authError || !user) {
      return NextResponse.json({ error: 'Invalid session' }, { status: authError?.status === 403 ? 403 : authError?.status === 503 ? 503 : 401 });
    }

    const body = await request.json();
    const {
      title, description, category,
      coverImageUrl, imageUrls, videoUrls,
      locationAddress, locationOnline, onlineLink,
      lat, lng, ward, lga, state,
      startTime, endTime, visibility, publish,
      status: reqStatus,
      ticketTiers,
    } = body;

    if (typeof title !== 'string' || !title.trim() || title.length > 200 ||
        !Number.isFinite(Date.parse(startTime)) || !Number.isFinite(Date.parse(endTime)) ||
        Date.parse(endTime) <= Date.parse(startTime)) {
      return NextResponse.json(
        { error: 'Missing required fields: title, startTime, endTime' },
        { status: 400 }
      );
    }

    // Validate minimum price for paid ticket tiers
    if (!Array.isArray(ticketTiers) || ticketTiers.length < 1 || ticketTiers.length > 30) {
      return NextResponse.json({ error: 'Provide between 1 and 30 ticket tiers.' }, { status: 400 });
    }
    if (Array.isArray(ticketTiers)) {
      for (const tier of ticketTiers) {
        const tierPrice = Number(tier.price);
        if (!isMoneyAmount(tierPrice) ||
            !Number.isInteger(Number(tier.capacity)) || Number(tier.capacity) < 1 ||
            typeof tier.name !== 'string' || !tier.name.trim()) {
          return NextResponse.json({ error: 'Each tier needs a name, a non-negative price and an integer capacity of at least 1.' }, { status: 400 });
        }
        if (tierPrice > 0 && tierPrice < EVENT_CONSTANTS.MIN_TICKET_PRICE) {
          return NextResponse.json(
            { error: `Paid ticket tiers must be at least ₦${EVENT_CONSTANTS.MIN_TICKET_PRICE.toLocaleString()}.` },
            { status: 400 }
          );
        }
      }
    }

    // Block paid events if no payout account linked
    const hasPaidTiers = Array.isArray(ticketTiers) && ticketTiers.some((t: any) => (t.price ?? 0) > 0);
    // Without live checkout a paid tier can be published but never bought: buyers would
    // hit "temporarily unavailable" at the last step. Refuse it here instead.
    if (hasPaidTiers && !paylukEventCheckoutEnabled()) {
      return NextResponse.json(
        { error: 'PAID_TICKETS_UNAVAILABLE', message: PAID_TICKETS_UNAVAILABLE_MESSAGE },
        { status: 409 }
      );
    }
    if (hasPaidTiers) {
      const { data: sellerAccount } = await supabaseAdmin
        .from('seller_accounts')
        .select('id')
        .eq('user_id', user.id)
        .eq('is_active', true)
        .eq('is_primary', true)
        .eq('verification_status', 'verified')
        .maybeSingle();
      if (!sellerAccount && !allowStagingPaidEventWithoutPayoutAccount()) {
        return NextResponse.json(
          { error: 'PAYOUT_ACCOUNT_REQUIRED', message: 'Link a bank account in Settings → Payout Settings before creating paid events.' },
          { status: 400 }
        );
      }
    }

    const { data: moderation, error: moderationError } = await invokeServerFunction(supabaseAdmin, 'moderate-content', { type: 'text', content: `${title}\n${typeof description === 'string' ? description : ''}` });
    const moderationStatus = !moderationError && moderation?.isSafe === true ? 'approved' : 'pending';
    // Flagged or unavailable moderation stays DRAFT, even if the caller says approved.
    const status = moderationStatus === 'approved' && (publish === true || reqStatus === 'PUBLISHED') ? 'PUBLISHED' : 'DRAFT';

    const publishedAt = (status === 'PUBLISHED') ? new Date().toISOString() : null;

    const { data: newEvent, error: eventError } = await supabaseAdmin
      .from('events')
      .insert({
        organizer_id: user.id,
        title: title.trim(),
        description: (description || '').trim(),
        category: category || null,
        cover_image_url: coverImageUrl || null,
        image_urls: imageUrls || [],
        video_urls: videoUrls || [],
        location_address: locationAddress || null,
        location_online: locationOnline ?? false,
        online_link: onlineLink || null,
        lat: lat ?? null,
        lng: lng ?? null,
        ward: ward || null,
        lga: lga || null,
        state: state || null,
        start_time: startTime,
        end_time: endTime,
        timezone: 'Africa/Lagos',
        status: 'DRAFT',
        visibility: (() => {
          const v = (visibility || 'PUBLIC').toUpperCase();
          if (v === 'PRIVATE' || v === 'FRIENDS' || v === 'UNLISTED') return 'UNLISTED';
          if (['PUBLIC', 'WARD_ONLY', 'LGA_ONLY'].includes(v)) return v;
          return 'PUBLIC';
        })(),
        published_at: null,
        moderation_status: moderationStatus,
      })
      .select('id')
      .single();

    if (eventError || !newEvent) {
      console.error('[events/create] DB insert error:', eventError);
      return NextResponse.json(
        { error: eventError?.message || 'Failed to create event' },
        { status: 500 }
      );
    }

    const eventId = newEvent.id;

    if (Array.isArray(ticketTiers) && ticketTiers.length > 0) {
      const tiersToInsert = ticketTiers.map((t: any) => ({
        event_id: eventId,
        name: (t.name || 'General Admission').trim(),
        description: t.description || null,
        price: Number(t.price) || 0,
        capacity: t.capacity != null ? Number(t.capacity) : null,
        sold: 0,
        is_visible: true,
      }));
      const { error: tiersError } = await supabaseAdmin.from('ticket_tiers').insert(tiersToInsert);
      if (tiersError) {
        console.error('[events/create] Ticket tiers insert error:', tiersError);
        const { error: cleanupError } = await supabaseAdmin.from('events').delete().eq('id', eventId);
        if (cleanupError) console.error('[events/create] Failed to remove incomplete draft:', { eventId, code: cleanupError.code });
        return NextResponse.json({ error: 'Ticket tiers could not be saved. The event was not published. Please retry.' }, { status: 500 });
      }
    }

    if (status === 'PUBLISHED') {
      const { data: published, error: publishError } = await supabaseAdmin.from('events')
        .update({ status, published_at: publishedAt }).eq('id', eventId).eq('status', 'DRAFT')
        .eq('moderation_status', 'approved').select('id').single();
      if (publishError || !published) {
        return NextResponse.json({ error: 'Event saved as a draft, but could not be published.', eventId }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true, eventId, moderationStatus, status });
  } catch (err: any) {
    console.error('[events/create] Unexpected error:', err);
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
