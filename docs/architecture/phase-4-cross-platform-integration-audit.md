# YRDLY Phase 4 — Cross-platform integration audit

**Date:** 3 December 2026  
**Status:** Source implementation and independent source audit PASS; runtime verification deferred to Phase 5  
**Implementation branches:** `feat/group-messaging-phase-3` in `yrdly-app` and `yrdly-mobile`

## What changed

### Group membership and administration notifications

- Added a server-side group-event notification endpoint at `/api/notifications/group-event`.
- The endpoint does not trust a client-supplied action or recipient list. It verifies the persisted `group_chat_audit_log` row, checks that the authenticated user is its actor, enforces a short event age, and derives recipients from current group membership and the audit metadata.
- New members receive `group_invite` notifications. Existing members receive `group_update` notifications.
- Notifications cover group creation/member additions, removals, role changes, ownership transfers, members leaving, invite-link joins, and group detail changes.
- A removed member is notified, but the notification does not deep-link them into a conversation they are no longer authorized to read.
- Web and mobile trigger the same endpoint after the relevant successful group actions and after invite acceptance.

### Group-message mentions

- Group messages now recognize manually typed `@username` mentions.
- Mention matching is restricted to active, unmuted members of that group. Non-members, the sender and muted members do not receive mention notifications.
- Mentioned members receive one `group_mention` notification instead of a duplicate generic message notification for the same message.
- The message text is not copied into the lock-screen push body; the push says that the user was mentioned in a group chat.
- Both web and mobile composers now hint that `@username` can be used to mention a member.

### Notification preferences, navigation and reliability

- Added `group_update` and `group_mention` notification types. Existing `group_invite` remains in use.
- All three group notification types follow the user's global Messages notification preference.
- Per-conversation mute suppresses all notifications associated with that group, including messages, mentions, membership/admin updates and invitations. Muting one group does not affect other groups or unrelated notification categories.
- Web and mobile notification routing opens the relevant group conversation for group invites, updates and mentions. Removed-member notices return to the Messages list instead.
- Added a dedicated **Messages** filter to both notification screens.
- Push payload allow-lists now retain the group identifiers and event metadata needed for routing. Group mention pushes use a short expiry and a privacy-safe body.
- Added database uniqueness constraints for per-user group message/mention delivery and per-user group event/invite delivery. API retry handling treats unique-key conflicts as already delivered.

## Main implementation files

### Web — `Yrdly-ng/yrdly-app`

- `supabase/migrations/20261203130000_group_notifications.sql`
- `src/app/api/notifications/group-event/route.ts`
- `src/app/api/notifications/group-message/route.ts`
- `src/lib/notifications/notification-service.ts`
- `src/lib/notifications/notification-triggers.ts`
- `src/lib/notifications/notification-routing.ts`
- `src/lib/notifications/server-notification-service.ts`
- `src/components/notifications/NotificationsScreen.tsx`
- `src/components/messages/CreateGroupChatDialog.tsx`
- `src/components/messages/GroupChatDetailsDialog.tsx`
- `src/components/messages/ConversationScreen.tsx`
- `supabase/functions/send-push-notification/index.ts`
- `tests/group-chat-architecture.test.cjs`

### Mobile — `Yrdly-ng/yrdly-mobile`

- `src/lib/notifications/notification-service.ts`
- `src/lib/notifications/notification-triggers.ts`
- `src/lib/notifications/notification-routing.ts`
- `src/app/notifications.tsx`
- `src/app/(tabs)/messages.tsx`
- `src/app/chat/[id].tsx`
- `src/app/group-invite/[token].tsx`
- `src/components/messages/GroupChatDetailsSheet.tsx`
- `tests/group-chat-architecture.test.cjs`

## Independent Phase 4 source audit

A post-edit source audit checked 62 implementation conditions across the new migration, event and message notification endpoints, web/mobile triggers, notification routing and filters, push preference handling, and group UI call sites. **62 of 62 checks passed.**

Read-only database verification before adding the migration found no existing notification rows using the new `messageId` or `auditId` deduplication keys, so the proposed partial unique indexes do not conflict with existing rows.

## Test execution limitation

The focused Node architecture tests and `test:group-chat` scripts are present in both repositories. They have not been executed, and no TypeScript, browser, Expo or push-delivery runtime test has been run in this environment. Phase 5 did apply both group migrations to the isolated Supabase QA branch and pass a focused SQL behavior transaction; see `phase-5-validation-audit.md`. Client runtime and automated test execution remain outstanding.

## Phase 4 audit decision

**PASS — Group notifications and mention handling are implemented at source level across web and mobile, and the independent source audit passed.**

This is not a production release approval:
- The Phase 3 and Phase 4 SQL migrations remain committed to the feature branch and have **not** been applied to the live database.
- No production data or schema was changed.
- No PR was opened or merged.
- Feature-branch commits during Phase 4 contributed to the five automatic Vercel preview deployment records identified in the quota audit (two of the five were from Phase 4 commits); all five ended in `ERROR`. These were not intentionally requested. No production deployment was created for this phase.
- No mobile build was created.
- Daily prompts were not touched.

Phase 5 will focus on executing the focused architecture tests, validating SQL and RLS behavior against a disposable/test database, checking web/mobile integration, and recording any remaining production-readiness blockers.


## Follow-up notification hardening (3 December 2026)

- Group event notification clients now send only the conversation ID. The server resolves the caller's recent persisted audit event and verifies the authenticated actor; clients no longer query the audit table directly.
- Audit history remains restricted to group admins; the notification integration does not broaden member access to audit records.
- Per-conversation mute now suppresses membership/admin event notifications and invitations for that muted group as well as message/mention notifications. Other groups and unrelated notification categories remain unaffected.
- A targeted post-hardening source check passed **16 of 16** conditions across the event endpoint, message mentions, mute enforcement, notification routing, and web/mobile integration.

This remains a source-level audit only. No Node, TypeScript, browser, Expo, push-delivery, or test-database runtime checks have been run.


## Follow-up event-correlation hardening (3 December 2026)

- The group-event endpoint now requires an allowlisted expected audit action in addition to the conversation ID.
- It resolves the persisted event using the authenticated actor, conversation, exact action and freshness window. This prevents a notification request for one kind of change from being attributed to a different, more recent group action.
- Web and mobile group creation, detail updates, member additions/removals, role changes, ownership transfers, leaving and invite acceptance now pass the expected action.
- Added focused web and mobile architecture assertions for this contract.
- A fresh cross-platform source audit passed **33 of 33** targeted checks across the Phase 3/4 migration, RLS, message RPCs, notification endpoints, web/mobile UI integration and routing.

This is still source-level verification. Node tests, TypeScript checks, browser/E2E, Expo runtime and push-delivery checks remain outstanding.


## Follow-up service-worker notification parity (3 December 2026)

The last inspected automatic preview build exposed a notification-worker regression: the TypeScript resolver routed group_invite to /messages/<conversationId>, while the generated service-worker bundle fell back to /notifications. The generated bundle had not kept pace with the group notification types.

- Added group_invite, group_update and group_mention to the web conversation-target preflight.
- Updated the generated public/notification-routing.js bundle to match the TypeScript resolver.
- Added the same conversation-target preflight handling to mobile routing.
- Added web and mobile architecture assertions for the group notification targets.

A fresh source audit now passes **33 of 33** targeted checks. The failed preview's Node suite has not been rerun; no new preview was created to rerun it.
