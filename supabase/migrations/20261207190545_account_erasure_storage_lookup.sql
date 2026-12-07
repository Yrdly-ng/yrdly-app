-- Service-role-only lookup for user-owned Storage objects eligible for erasure.
-- Dispute evidence, reports, bank logos and brand assets are deliberately retained.

create or replace function public.list_account_storage_objects(p_user_id uuid)
returns table(bucket_id text, name text)
language sql
security definer
set search_path to 'storage', 'public', 'pg_temp'
as $function$
  select o.bucket_id, o.name
  from storage.objects o
  where o.owner_id = p_user_id::text
    and o.bucket_id not in ('dispute-evidence', 'reports', 'bank-logos', 'brand-assets')
$function$;

revoke all on function public.list_account_storage_objects(uuid) from public, anon, authenticated;
grant execute on function public.list_account_storage_objects(uuid) to service_role;
