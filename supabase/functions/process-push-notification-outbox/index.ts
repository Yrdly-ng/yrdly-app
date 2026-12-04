import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dailyPromptRecipientEnabled } from '../_shared/daily-prompt-policy.ts';

type Delivery = {
  id: string;
  user_id: string;
  device_id: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  expires_at: string;
  provider_ticket_id: string | null;
  notification_type?: string;
};

const preferenceMap: Record<string, string> = {
  daily_prompt: "dailyPrompts",
  message: "messages",
  group_message: "messages",
  group_mention: "messages",
  group_invite: "messages",
  group_update: "messages",
  message_reaction: "messages",
  marketplace_message: "messages",
  catalog_item_inquiry: "messages",
  friend_request: "friendRequests",
  friend_request_accepted: "friendRequests",
  friend_request_declined: "friendRequests",
  new_follower: "friendRequests",
  post_comment: "comments",
  post_like: "postLikes",
  post_share: "postUpdates",
  mention: "postUpdates",
  community_update: "postUpdates",
  profile_view: "postUpdates",
  welcome: "postUpdates",
  system_announcement: "postUpdates",
  event_invite: "eventInvites",
  event_rsvp: "eventInvites",
  event_reminder: "eventInvites",
  event_updated: "eventInvites",
  event_cancelled: "eventInvites",
  ticket: "eventInvites",
  ticket_purchase: "eventInvites",
  ticket_confirmed: "eventInvites",
  marketplace_item_interest: "marketplaceUpdates",
  catalog_item_out_of_stock: "marketplaceUpdates",
  business_review_received: "marketplaceUpdates",
  marketplace_item_sold: "orderUpdates",
  item_shipped: "orderUpdates",
  delivery_confirmed: "orderUpdates",
  funds_released: "orderUpdates",
  payment_successful: "paymentReceived",
  payment_received: "paymentReceived",
  payment_refunded: "paymentReceived",
  payment_failed: "paymentReceived",
  payment: "paymentReceived",
  payout: "paymentReceived",
  payout_processed: "paymentReceived",
  payout_failed: "paymentReceived",
  dispute_opened: "disputeUpdates",
  dispute_resolved: "disputeUpdates",
  dispute: "disputeUpdates",
  appeal_decided: "disputeUpdates",
  booking_requested: "bookings",
  booking_confirmed: "bookings",
  booking_declined: "bookings",
  booking_cancelled: "bookings",
  booking_late_cancelled: "bookings",
  booking_no_show: "bookings",
  booking_reminder: "bookings",
  quote_estimated: "bookings",
  quote_converted: "bookings",
  safety_alert: "safetyAlerts",
  safety: "safetyAlerts",
  alert: "safetyAlerts",
};

const headers = { "Content-Type": "application/json" };
const backoffSeconds = (attempt: number) =>
  Math.min(60 * 2 ** Math.max(0, attempt - 1), 3600);

function expoDeliveryError(result: {
  message?: string;
  details?: { error?: string; fcm?: { response?: string } };
}): string {
  let firebaseCode: string | undefined;
  try {
    const response = JSON.parse(result.details?.fcm?.response ?? '{}');
    firebaseCode = response.error?.details?.find(
      (detail: { errorCode?: string }) => typeof detail.errorCode === 'string',
    )?.errorCode;
  } catch {
    // A provider response is untrusted and may not be JSON.
  }
  if (firebaseCode === 'SENDER_ID_MISMATCH' || result.details?.error === 'MismatchSenderId') {
    return 'FCM SENDER_ID_MISMATCH: the Firebase sender in this Android app does not match the Expo FCM credentials.';
  }
  return result.message ?? result.details?.error ?? 'Expo could not deliver the notification';
}

// Permanent Expo/FCM failures need a new token, corrected credentials,
// or a corrected payload: retrying the same job cannot repair them.
function isPermanentExpoError(result: {
  message?: string;
  details?: { error?: string; fcm?: { response?: string } };
}): boolean {
  const code = result.details?.error ?? "";
  let fcmCode = "";
  try {
    const response = JSON.parse(result.details?.fcm?.response ?? "{}");
    fcmCode = response.error?.details?.find(
      (entry: { errorCode?: string }) => typeof entry.errorCode === "string",
    )?.errorCode ?? "";
  } catch {
    // Malformed provider diagnostics must not crash this worker.
  }
  const permanent = new Set([
    "DeviceNotRegistered", "InvalidCredentials", "InvalidPushToken",
    "MessageTooBig", "MismatchSenderId", "SenderIdMismatch",
    "SENDER_ID_MISMATCH", "INVALID_ARGUMENT", "UNREGISTERED",
    "THIRD_PARTY_AUTH_ERROR",
  ]);
  return permanent.has(code) || permanent.has(fcmCode) ||
    /malformed or contained invalid parameters|recipient device is not registered|sender.id.mismatch/i
      .test(result.message ?? "");
}

function validServiceKey(req: Request): string | null {
  const legacyKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  let namedKeys: unknown;
  try {
    namedKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  } catch {
    namedKeys = {};
  }
  const secretKeys =
    namedKeys && typeof namedKeys === "object"
      ? Object.values(namedKeys).filter(
          (key): key is string =>
            typeof key === "string" && key.startsWith("sb_secret_"),
        )
      : [];
  const apiKey = req.headers.get("apikey");
  if (apiKey && (secretKeys.includes(apiKey) || apiKey === legacyKey))
    return apiKey;
  if (legacyKey && req.headers.get("authorization") === `Bearer ${legacyKey}`)
    return legacyKey;
  return null;
}

async function updateDelivery(
  admin: ReturnType<typeof createClient>,
  id: string,
  values: Record<string, unknown>,
) {
  const { error } = await admin
    .from("push_notification_deliveries")
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

serve(async (req) => {
  if (req.method !== "POST")
    return new Response("Method not allowed", { status: 405 });
  const serviceKey = validServiceKey(req);
  if (!serviceKey)
    return new Response(JSON.stringify({ error: "Forbidden" }), {
      status: 403,
      headers,
    });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, {
    auth: { persistSession: false },
  });
  const now = new Date();
  await admin
    .from("push_notification_deliveries")
    .update({
      status: "failed",
      last_error: "Notification expired before delivery",
      updated_at: now.toISOString(),
    })
    .in("status", ["queued", "sending"])
    .lte("expires_at", now.toISOString());

  // Delivery TTL stops new sends, not receipt collection for an existing ticket.
  // Expo receipts may arrive after a short-lived self-test has expired.
  const receiptCutoff = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  await admin
    .from("push_notification_deliveries")
    .update({
      status: "failed",
      last_error: "Provider receipt unavailable after 24 hours",
      updated_at: now.toISOString(),
    })
    .eq("status", "awaiting_receipt")
    .lte("last_attempt_at", receiptCutoff);

  const { data: receipts, error: receiptLoadError } = await admin
    .from("push_notification_deliveries")
    .select(
      "id, user_id, device_id, payload, attempt_count, expires_at, provider_ticket_id",
    )
    .eq("status", "awaiting_receipt")
    .lte("next_attempt_at", now.toISOString())
    .gt("last_attempt_at", receiptCutoff)
    .not("provider_ticket_id", "is", null)
    .limit(100);
  if (receiptLoadError)
    return new Response(JSON.stringify({ error: receiptLoadError.message }), {
      status: 500,
      headers,
    });

  let checkedReceipts = 0;
  const ticketIds = (receipts ?? [])
    .map((row: Delivery) => row.provider_ticket_id!)
    .filter(Boolean);
  if (ticketIds.length) {
    const receiptResponse = await fetch(
      "https://exp.host/--/api/v2/push/getReceipts",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ids: ticketIds }),
      },
    );
    if (!receiptResponse.ok)
      throw new Error(
        `Expo receipt service returned ${receiptResponse.status}`,
      );
    const receiptBody = await receiptResponse.json();
    const receiptMap = receiptBody.data ?? {};
    for (const delivery of (receipts ?? []) as Delivery[]) {
      const receipt = receiptMap[delivery.provider_ticket_id!];
      if (!receipt) {
        await updateDelivery(admin, delivery.id, {
          next_attempt_at: new Date(Date.now() + 15 * 60_000).toISOString(),
        });
        continue;
      }
      checkedReceipts += 1;
      if (receipt.status === "ok") {
        await updateDelivery(admin, delivery.id, {
          status: "delivered",
          delivered_at: new Date().toISOString(),
          last_error: null,
        });
      } else {
        const message = expoDeliveryError(receipt);
        if (receipt.details?.error === "DeviceNotRegistered") {
          await admin
            .from("user_push_tokens")
            .delete()
            .eq("user_id", delivery.user_id)
            .eq("device_id", delivery.device_id);
          await updateDelivery(admin, delivery.id, {
            status: "failed",
            last_error: message,
          });
        } else if (isPermanentExpoError(receipt)) {
          await updateDelivery(admin, delivery.id, {
            status: "failed",
            last_error: message,
          });
        } else if (
          delivery.attempt_count < 5 &&
          Date.parse(delivery.expires_at) > Date.now()
        ) {
          await updateDelivery(admin, delivery.id, {
            status: "queued",
            provider_ticket_id: null,
            last_error: message,
            next_attempt_at: new Date(
              Date.now() + backoffSeconds(delivery.attempt_count) * 1000,
            ).toISOString(),
          });
        } else {
          await updateDelivery(admin, delivery.id, {
            status: "failed",
            last_error: message,
          });
        }
      }
    }
  }

  const { data: jobs, error: claimError } = await admin.rpc(
    "claim_push_notification_deliveries",
    { p_limit: 100 },
  );
  if (claimError)
    return new Response(JSON.stringify({ error: claimError.message }), {
      status: 500,
      headers,
    });
  const claimed = (jobs ?? []) as Delivery[];
  let submitted = 0;
  let retried = 0;

  for (let offset = 0; offset < claimed.length; offset += 100) {
    const batch = claimed.slice(offset, offset + 100);
    const sendable: Array<{
      delivery: Delivery;
      token: string;
      message: Record<string, unknown>;
    }> = [];
    for (const delivery of batch) {
      const { data: recipient } = await admin
        .from("users")
        .select("notification_settings")
        .eq("id", delivery.user_id)
        .maybeSingle();
      const pushData = delivery.payload.data as
        Record<string, unknown> | undefined;
      if(pushData?.type==='community_update' && typeof pushData.communityId==='string') {
        const membership=await admin.from('community_memberships').select('is_muted,status').eq('community_id',pushData.communityId).eq('user_id',delivery.user_id).maybeSingle();
        if(membership.error) {
          await updateDelivery(admin,delivery.id,{status:'queued',next_attempt_at:new Date(Date.now()+60000).toISOString(),last_error:'Could not verify community notification preferences'});
          continue;
        }
        if(membership.data?.is_muted || (['reply','mention','announcement'].includes(String(pushData.event)) && membership.data?.status!=='active')) {
          await updateDelivery(admin,delivery.id,{status:'skipped',last_error:'Community muted or membership ended'});
          continue;
        }
      }
      const notificationType = String(pushData?.type ?? delivery.notification_type ?? "");
      // Emergency stop and strict opt-in are checked at delivery, too:
      // queued reminders must never bypass an opt-out or a campaign pause.
      if (notificationType === "daily_prompt" &&
          !await dailyPromptRecipientEnabled(admin,delivery.user_id,Deno.env.get("DAILY_PROMPT_PUSH_ENABLED"))) {
        await updateDelivery(admin, delivery.id, {
          status: "skipped",
          last_error: "Daily prompt campaign paused",
        });
        continue;
      }
      if (notificationType === "daily_prompt" &&
          recipient?.notification_settings?.dailyPrompts !== true) {
        await updateDelivery(admin, delivery.id, {
          status: "skipped",
          last_error: "Daily prompts disabled or preference unavailable",
        });
        continue;
      }
      const preference = preferenceMap[String(pushData?.type ?? "")];
      if (
        preference &&
        recipient?.notification_settings?.[preference] === false
      ) {
        await updateDelivery(admin, delivery.id, {
          status: "skipped",
          last_error: "Notification preference disabled before delivery",
        });
        continue;
      }
      const { data: tokenRow, error: tokenLoadError } = await admin
        .from("user_push_tokens")
        .select("id,push_token")
        .eq("user_id", delivery.user_id)
        .eq("device_id", delivery.device_id)
        .maybeSingle();
      if (tokenLoadError) {
        await updateDelivery(admin, delivery.id, {
          status: "queued",
          next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
          last_error: "Cannot verify native push token right now",
        });
        continue;
      }
      if (!tokenRow?.push_token) {
        await updateDelivery(admin, delivery.id, {
          status: "failed",
          last_error: "Device token was removed or signed out",
        });
        continue;
      }

      // A single Expo push token represents one app installation. Historical
      // reinstall/account-switch rows can share the same token; sending to
      // them leaks another account's message and fans out duplicates.
      // Only the latest registered row may receive pushes. Fail closed when
      // ownership cannot be verified (never send on a database read error).
      const { data: tokenOwners, error: ownershipError } = await admin
        .from("user_push_tokens")
        .select("id,user_id,device_id")
        .eq("push_token", tokenRow.push_token)
        .order("updated_at", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(501);
      if (ownershipError || !tokenOwners || tokenOwners.length >= 501) {
        await updateDelivery(admin, delivery.id, {
          status: "queued",
          next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
          last_error: "Could not verify native push token ownership",
        });
        continue;
      }
      const currentOwner = tokenOwners[0];
      if (!currentOwner ||
          currentOwner.id !== tokenRow.id ||
          currentOwner.user_id !== delivery.user_id ||
          currentOwner.device_id !== delivery.device_id) {
        await updateDelivery(admin, delivery.id, {
          status: "skipped",
          last_error: "Superseded native token registration; avoiding wrong-account or duplicate push",
        });
        continue;
      }

      sendable.push({
        delivery,
        token: tokenRow.push_token,
        message: {
          ...delivery.payload,
          ttl: Math.max(
            1,
            Math.floor((Date.parse(delivery.expires_at) - Date.now()) / 1000),
          ),
          to: tokenRow.push_token,
        },
      });
    }
    if (!sendable.length) continue;

    try {
      const expoResponse = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "Accept-Encoding": "gzip, deflate",
        },
        body: JSON.stringify(sendable.map((item) => item.message)),
      });
      if (!expoResponse.ok) {
        // A permanent 4xx rejects the entire batch. Do not repeatedly
        // resend invalid payloads (408 and 429 are retryable).
        if (expoResponse.status >= 400 && expoResponse.status < 500 &&
            expoResponse.status !== 408 && expoResponse.status !== 429) {
          for (const { delivery } of sendable) {
            await updateDelivery(admin, delivery.id, {
              status: "failed",
              last_error: `Expo rejected batch (HTTP ${expoResponse.status}); check payload and FCM credentials`,
            });
          }
          continue;
        }
        throw new Error(`Expo push service returned ${expoResponse.status}`);
      }
      const result = await expoResponse.json();
      for (let i = 0; i < sendable.length; i += 1) {
        const { delivery, token } = sendable[i];
        const ticket = result.data?.[i];
        if (ticket?.status === "ok" && ticket.id) {
          await updateDelivery(admin, delivery.id, {
            status: "awaiting_receipt",
            provider_ticket_id: ticket.id,
            last_error: null,
            next_attempt_at: new Date(Date.now() + 15 * 60_000).toISOString(),
          });
          submitted += 1;
        } else {
          const message = expoDeliveryError(ticket ?? {});
          if (ticket?.details?.error === "DeviceNotRegistered") {
            await admin
              .from("user_push_tokens")
              .delete()
              .eq("push_token", token);
            await updateDelivery(admin, delivery.id, {
              status: "failed",
              last_error: message,
            });
          } else if (isPermanentExpoError(ticket ?? {})) {
          await updateDelivery(admin, delivery.id, {
            status: "failed",
            last_error: message,
          });
        } else if (
          delivery.attempt_count < 5 &&
            Date.parse(delivery.expires_at) > Date.now()
          ) {
            await updateDelivery(admin, delivery.id, {
              status: "queued",
              last_error: message,
              next_attempt_at: new Date(
                Date.now() + backoffSeconds(delivery.attempt_count) * 1000,
              ).toISOString(),
            });
            retried += 1;
          } else {
            await updateDelivery(admin, delivery.id, {
              status: "failed",
              last_error: message,
            });
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const { delivery } of sendable) {
        if (
          delivery.attempt_count < 5 &&
          Date.parse(delivery.expires_at) > Date.now()
        ) {
          await updateDelivery(admin, delivery.id, {
            status: "queued",
            last_error: message,
            next_attempt_at: new Date(
              Date.now() + backoffSeconds(delivery.attempt_count) * 1000,
            ).toISOString(),
          });
          retried += 1;
        } else {
          await updateDelivery(admin, delivery.id, {
            status: "failed",
            last_error: message,
          });
        }
      }
    }
  }

  return new Response(
    JSON.stringify({ success: true, submitted, checkedReceipts, retried }),
    { status: 200, headers },
  );
});
