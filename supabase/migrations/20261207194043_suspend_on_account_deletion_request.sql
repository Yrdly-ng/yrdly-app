-- Legacy web/mobile clients still submit delete_requested directly. Enforce the
-- same immediate lockout and audit trail regardless of client version.
create or replace function private.on_account_deletion_requested()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_requested_at timestamptz := coalesce(new.delete_requested_at, now());
begin
  if new.delete_requested is true and coalesce(old.delete_requested, false) is false then
    if coalesce(new.is_admin, false) then
      raise exception 'Administrator accounts require a separate privileged offboarding procedure';
    end if;
    update public.users
    set delete_requested_at = v_requested_at,
        is_suspended = true,
        suspension_reason = 'Account deletion requested',
        suspended_at = coalesce(suspended_at, now()),
        updated_at = now()
    where id = new.id;

    insert into public.account_deletion_audit (user_id, status, requested_at)
    values (new.id, 'pending', v_requested_at)
    on conflict (user_id) where status in ('pending', 'blocked', 'processing') do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.on_account_deletion_requested() from public, anon, authenticated;
grant execute on function private.on_account_deletion_requested() to service_role;

drop trigger if exists trg_suspend_on_account_deletion_request on public.users;
create trigger trg_suspend_on_account_deletion_request
after update of delete_requested on public.users
for each row
when (new.delete_requested is true and coalesce(old.delete_requested, false) is false)
execute function private.on_account_deletion_requested();
