# YRDLY Phase 3 — Group Messaging implementation audit

**Date:** 3 December 2026  
**Status:** Source implementation and independent source audit PASS; runtime verification deferred to Phase 5  
**Implementation branches:** `feat/group-messaging-phase-3` in `yrdly-app` and `yrdly-mobile`

## What changed

### Group Chats are a separate messaging feature

- Restored user-created group conversations inside **Messages**, separate from neighbourhood Communities and interest-based Clubs.
- Reused `conversations.type = 'group'`; no duplicate community or messaging table was introduced.
- Added `conversation_members` as the authoritative source for active group membership and the owner/admin/member roles.
- Web and mobile now expose group creation, group conversation lists, group conversation screens, group details, membership management, mute controls, and invite sharing.
- Existing direct messages remain supported.

### Legacy group data is preserved

Read-only checks against the active YRDLY database found:
- 2 existing group conversations.
- 4 participant references across those conversations; all 4 currently resolve to active user records.
- 3 existing group messages.

The migration backfills the existing group participants into `conversation_members`, preserving the original creator as owner and legacy `admin_ids` as admins. Existing messages remain in place and receive the default user-message type. Legacy short invite codes are disabled and cleared; the restored flow uses hashed, expiring, usage-capped invite tokens.

### Roles and membership lifecycle

- Group roles are owner, admin and member.
- Owners can manage the group, appoint/remove admins, transfer ownership and leave only after transferring ownership.
- Admins can manage ordinary members and group details, but cannot remove the owner or transfer ownership.
- Members can message, mute, leave and invite mutual connections when the owner enables member invitations.
- Membership mutations and ownership changes lock the conversation row to serialize concurrent operations.
- Participant and legacy admin arrays are rebuilt from active membership rows after membership/role changes.
- Block relationships are checked between the inviter and existing members, and pairwise among all members added in the same operation.
- Inactive, banned or suspended accounts cannot be added, promoted to admin or made owner.

### Secure invitations

- Invite tokens are generated from cryptographically random bytes; only their SHA-256 hashes are stored.
- Every new invite must expire within 30 days and have a use limit between 1 and 100.
- Invite creation and revocation are server-authorized.
- Owners/admins can view and revoke all group invites. A member with invitation permission can view and revoke only links they created.
- Invites become invalid when their creator leaves, is removed, or loses invitation permission. The join function also revalidates the creator's current membership and permission.
- Both web and mobile invite links use the same `app.yrdly.ng/group-invite/<token>` route pattern.

### Message integrity and deletion

- Group reads and writes are guarded by active membership through restrictive RLS policies.
- Authenticated clients cannot insert system messages.
- The message insert trigger sets server timestamps and clears client-supplied read, delivery and deletion markers.
- Direct client updates are limited to the caller's read receipts. Message edits use a SECURITY DEFINER RPC that verifies the sender, active conversation access, non-deleted user-message status and the 15-minute edit window. Per-user delete-for-me uses its own RPC; clients cannot directly change deletion markers. Identity fields, system-event fields, timestamps and global-deletion fields are not directly writable.
- System messages are immutable and cannot be deleted for everyone.
- The database enforces message edit and delete-for-everyone windows: the author has 15 minutes to edit or delete their own message; a group owner/admin can delete another member's message within 30 minutes.
- Group moderation deletions are written to the audit log.
- Legacy timestamps are handled conservatively so a future or missing client timestamp cannot extend the deletion window.

### Notifications and invite acceptance

- Group message notifications are sent through a server-validated endpoint, only for a recent user-authored message from an active group member.
- Per-conversation mute settings are respected.
- Notification retries check for an existing notification for the same message to avoid routine duplicate delivery.
- Adding members through the member-management flow creates group-invite notifications.
- A web invite acceptance page was added because the web UI previously generated invite links without a matching web route. Signed-out users are sent through the existing sign-in flow and returned to the invite URL.
- Membership/admin system events are visible in the group conversation. Dedicated notification-list/push handling for membership/admin changes and group-message mentions remains part of Phase 4 cross-platform integration.

## Main implementation files

### Web — `Yrdly-ng/yrdly-app`

- `supabase/migrations/20261203100000_group_chat_foundation.sql`
- `src/components/messages/MessagesScreen.tsx`
- `src/components/messages/ConversationScreen.tsx`
- `src/components/messages/CreateGroupChatDialog.tsx`
- `src/components/messages/GroupChatDetailsDialog.tsx`
- `src/app/group-invite/[token]/page.tsx`
- `src/app/api/notifications/group-message/route.ts`
- `src/lib/notifications/notification-service.ts`
- `src/lib/notifications/notification-triggers.ts`
- `tests/group-chat-architecture.test.cjs`

### Mobile — `Yrdly-ng/yrdly-mobile`

- `src/app/(tabs)/messages.tsx`
- `src/app/chat/[id].tsx`
- `src/app/group-invite/[token].tsx`
- `src/components/messages/GroupChatDetailsSheet.tsx`
- `src/lib/notifications/notification-service.ts`
- `src/lib/notifications/notification-triggers.ts`
- `tests/group-chat-architecture.test.cjs`

Both repositories now expose a focused `test:group-chat` script.

## Independent Phase 3 source audit

A post-edit source audit checked 63 implementation conditions across the migration, web UI, mobile UI, invite routes and notification endpoint. **63 of 63 checks passed.** The audit covered:
- Legacy group membership backfill and retirement of old invite codes.
- Active-membership RLS guards and restricted table/column privileges.
- Server-generated timestamps, receipt/deletion marker resets and immutable system messages.
- 15-minute author and 30-minute admin deletion limits.
- Hashed invite tokens, mandatory expiry/use caps, current-creator authorization and revocation.
- Pairwise block checks, active-member limits, role permissions and serialized membership changes.
- Web/mobile group creation, details, member controls, invites, deletion and notification integration.

## Test execution limitation

Focused Node test files and `test:group-chat` commands were added in both repositories. The Node test commands, TypeScript checks, browser tests and mobile builds were **not run** in this environment. Phase 5 did apply the group-chat migrations to the isolated Supabase QA branch and passed a focused SQL behavior transaction; see `phase-5-validation-audit.md`. Web/mobile client runtime verification and automated Node/TypeScript execution remain outstanding.

## Phase 3 audit decision

**PASS — Group Messaging is implemented at source level on both platforms, and the independent source audit passed.**

This is not a production release approval:
- The SQL migration is committed to the feature branch but has **not** been applied to the live database.
- No production data or schema was changed.
- No PR was opened or merged.
- Feature-branch commits across Phases 3 and 4 triggered **5 automatic Vercel preview deployment records** for `yrdly-app`; all five ended in `ERROR`. These were not intentionally requested. The preview-deployment cause was identified in the later deployment-quota audit. No production deployment was created for this phase.
- No mobile build was created.
- Daily prompts were not touched.

Phase 4 will continue with cross-platform notification parity, including group membership/admin changes and group-message mentions, followed by the broader integration audit.


## Follow-up security hardening (3 December 2026)

A subsequent review identified and corrected an RLS visibility edge case in the restrictive group-message policy. The policy now calls a SECURITY DEFINER helper to determine whether a conversation is a group, rather than relying on a conversation-row subquery that could itself be hidden by RLS. This ensures stale participant_ids cannot turn an inaccessible group row into a permissive “not a group” result.

A targeted post-hardening source check passed **16 of 16** conditions across the group membership policy, server-authorized notification flow, message mentions, per-group mute enforcement, and web/mobile message integration. This targeted check supplements, but does not replace, Phase 5 runtime validation.


## Follow-up message-integrity hardening (3 December 2026)

- Removed direct authenticated-client UPDATE grants for message content and per-user deletion markers.
- Added `edit_message`, a server-authorized RPC that verifies message ownership, active access, message type and the 15-minute edit window.
- Updated both web and mobile message editors to use the RPC.
- The `deleted_by` array is now changed only by the server-side delete-for-me RPC, preventing a participant from hiding messages on behalf of another user.
- Updated the focused architecture tests to assert the restricted column grants and the edit RPC.

These are source-level changes only; the migration has not been applied and the Node/TypeScript runtime tests remain deferred to Phase 5.
