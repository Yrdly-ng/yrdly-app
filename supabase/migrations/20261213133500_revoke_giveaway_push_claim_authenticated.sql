-- The push-delivery claim RPC is called only by the server-side admin
-- announcement route using the service-role client. Authenticated clients
-- must not be able to reserve or suppress another user's delivery slot.
REVOKE EXECUTE ON FUNCTION public.claim_avengers_giveaway_push_delivery(uuid,boolean)
  FROM authenticated;
