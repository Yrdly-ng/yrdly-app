# YRDLY Phase 5 — Runtime validation and production-readiness audit

**Date:** 3 December 2026  
**Status:** IN PROGRESS — source checks pass; runtime validation is blocked pending a disposable YRDLY test database and an authorized test runner  
**Branches:** `feat/group-messaging-phase-3` in `yrdly-app` and `yrdly-mobile`

## Scope

Phase 5 is the final validation gate for the People, Communities/Clubs and Group Messaging architecture work. It must validate the complete web/mobile source integration, database migration behavior, RLS, notification delivery and regression coverage without changing production.

## Checks completed

### Cross-platform source assertions

- Web group-chat foundation and notification source checks: **16/16 passed**.
- Mobile group-chat integration source checks: **10/10 passed**.
- The web and mobile `test:group-chat` scripts are present.
- Every file path referenced by the two focused architecture test files exists on its respective feature branch.
- The web architecture test file contains 14 focused test cases; the mobile architecture test file contains 8 focused group-chat and notification test cases.
- The message editor on both platforms now calls the server-authorized `edit_message` RPC. The migration enforces author ownership, active conversation access, non-deleted user-message status and a 15-minute edit window.
- Direct authenticated UPDATE grants on messages are limited to read receipts. Per-user message deletion is handled by the protected RPC, not by a client-controlled `deleted_by` update.
- Group event notifications are derived from a recent persisted audit event on the server. The route honours per-group mute settings and does not expose the audit table to ordinary members.
- Group message/mention notification retries are protected by partial unique indexes, with duplicate-key conflicts treated as already delivered.

These were source-level assertions executed against the current feature-branch files. They are **not** the same as executing the Node test files or running a TypeScript build.

### Read-only production preflight

The live YRDLY Supabase project was queried read-only:

- Neither `20261203100000` nor `20261203130000` appears in `supabase_migrations.schema_migrations`.
- The new `conversation_members`, `group_chat_invites` and `group_chat_audit_log` tables are not present in the live schema.
- The live `messages` table does not yet contain the new group-message metadata columns.
- The two legacy group conversations and their participant arrays were inspected. All four participant references resolve to active, non-banned and non-suspended users; both creators are present, so the migration's owner backfill has a valid creator reference for each legacy group.
- No duplicate existing notification rows conflict with the proposed per-user message/mention or group-event unique indexes.

No production schema, data, notifications or membership records were changed.

### Environment availability

The connected Supabase account currently exposes the YRDLY production project and a separate Farrah Tutors project; no dedicated YRDLY staging/test database is available. The connected GitHub workflow interface provides read-only workflow-run inspection but no workflow-dispatch action. No matching workflow runs exist for the latest source commits.

## Runtime checks still required

The following checks have **not** been executed:

1. `npm run test:group-chat` in the web repository.
2. `npm run test:group-chat` in the mobile repository.
3. Web and mobile TypeScript checks.
4. SQL migration application and rollback/forward validation against a disposable YRDLY test database.
5. RLS tests using separate owner, admin, member, removed-member and non-member sessions.
6. Live message send/edit/delete, invite acceptance, ownership transfer, group mute, mention and notification delivery tests.
7. Browser regression tests and a mobile runtime smoke test.

The production database must not be used as a substitute for the missing disposable test environment. No EAS build, Vercel preview or deployment has been created.

## Production-readiness decision

**NOT PASSED YET.** Source implementation and the read-only production preflight are in good shape, but Phase 5 cannot be signed off until the focused Node tests, type checks and database/RLS runtime tests have actually run in a safe test environment.

## Safety state

- Phase 3 and Phase 4 SQL migrations remain on the feature branch and are not applied to production.
- No PR has been opened or merged.
- No Vercel preview or deployment has been created.
- No mobile build has been created.
- Daily prompts remain untouched.

## Next gate

Provide or authorize a disposable YRDLY Supabase test project and a test runner capable of executing the existing Node/TypeScript commands. Then run the focused tests once, address only verified failures, and repeat the affected checks. Production migration application and any deployment remain separate approval gates.
