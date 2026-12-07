import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ERASABLE_BUCKETS = new Set([
  "user-avatars",
  "post-images",
  "post-videos",
  "chat-images",
  "chat-videos",
  "community-images",
  "community-media",
  "pending-moderation",
  "quarantine",
  "catalog-items",
]);

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return response({ error: "Account erasure service is not configured" }, 500);
  }

  const authorization = req.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token) return response({ error: "Authentication required" }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return response({ error: "Invalid session" }, 401);
  const operatorId = authData.user.id;

  const { data: operator, error: operatorError } = await admin
    .from("users")
    .select("is_admin")
    .eq("id", operatorId)
    .maybeSingle();
  if (operatorError || operator?.is_admin !== true) {
    return response({ error: "Administrator access required" }, 403);
  }

  let body: { userId?: string };
  try {
    body = await req.json();
  } catch {
    return response({ error: "A valid JSON body is required" }, 400);
  }

  const targetId = body.userId;
  if (!targetId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetId)) {
    return response({ error: "A valid user ID is required" }, 400);
  }
  if (targetId === operatorId) return response({ error: "You cannot erase your own administrator account" }, 400);

  const { data: target, error: targetError } = await admin
    .from("users")
    .select("id,is_admin,delete_requested,delete_requested_at,account_erased_at")
    .eq("id", targetId)
    .maybeSingle();

  if (targetError) return response({ error: "Could not verify the deletion request" }, 500);
  if (!target) return response({ error: "The requested account could not be found" }, 404);
  if (target.is_admin) return response({ error: "Administrator accounts require a separate privileged offboarding process" }, 409);
  if (target.account_erased_at) return response({ success: true, alreadyCompleted: true });
  if (target.delete_requested !== true) {
    return response({ error: "This user has no pending account deletion request" }, 409);
  }

  // Remove user-owned uploads first. Evidence and report uploads are deliberately
  // retained because they may be required for disputes, fraud prevention or moderation.
  const { data: ownedObjects, error: objectsError } = await admin.rpc(
    "list_account_storage_objects",
    { p_user_id: targetId },
  );
  if (objectsError) return response({ error: "Could not inspect user-owned uploads; nothing was marked complete" }, 500);

  const byBucket = new Map<string, string[]>();
  for (const object of ownedObjects || []) {
    if (!ERASABLE_BUCKETS.has(object.bucket_id)) continue;
    const paths = byBucket.get(object.bucket_id) || [];
    paths.push(object.name);
    byBucket.set(object.bucket_id, paths);
  }

  let storageDeleted = 0;
  for (const [bucket, paths] of byBucket.entries()) {
    for (let offset = 0; offset < paths.length; offset += 100) {
      const batch = paths.slice(offset, offset + 100);
      const { data, error } = await admin.storage.from(bucket).remove(batch);
      if (error) {
        return response({
          error: "Some uploads could not be erased. The request remains pending; retry after resolving storage access.",
          bucket,
          erasedBeforeFailure: storageDeleted,
        }, 500);
      }
      storageDeleted += data?.length ?? batch.length;
    }
  }

  const { data: result, error: eraseError } = await admin.rpc("complete_account_erasure", {
    p_user_id: targetId,
    p_operator_user_id: operatorId,
    p_storage_objects_deleted: storageDeleted,
  });

  if (eraseError) {
    return response({
      error: "Uploads were removed, but account erasure did not complete. The request remains pending for safe retry.",
      storage_objects_deleted: storageDeleted,
    }, 500);
  }

  return response({ ...result, completed: true });
});
