# YRDLY Phase 5 — Validation and production-readiness audit

**Date:** 3 December 2026  
**Status:** Database QA validation PASS; full web/mobile runtime validation PENDING  
**Implementation branches:** `feat/group-messaging-phase-3` in `yrdly-app` and `yrdly-mobile`

## Branch synchronization

Before any release PR is opened, the feature branches must be reconciled with the latest `main`:

- Web: 233 commits ahead and 4 behind `main`.
- Mobile: 108 commits ahead and 1 behind `main`.

The work remains unmerged. The branch history should be reviewed and synchronized before release review; this report does not authorize a merge.

## Validation environment

The production Supabase project was not modified. Phase 5 database validation used the existing isolated QA branch:

- Production project: `yoiyqxtpmxnrrbqqidcs`
- QA branch project: `dcqsgtxmfuojnasytlcq`
- QA branch was confirmed to be separate from production and configured without copied production data.

The following migrations were applied successfully to QA only:

- `20261203100000_group_chat_foundation.sql` (recorded by Supabase as migration version `20261203104620`)
- `20261203130000_group_notifications.sql` (recorded by Supabase as migration version `20261203104625`)

Supabase recorded both migrations in QA. The migration application validated the DDL and function definitions against the QA schema.

## Database and RLS checks

Verified on QA:

- `conversation_members`, `group_chat_invites`, and `group_chat_audit_log` were created.
- Group membership, invite, audit, and message/conversation RLS policies were created.
- Group event and group message delivery unique indexes were created.
- Authenticated users have SELECT access to group membership, invite and audit tables, subject to their RLS policies.
- Authenticated message UPDATE privileges are limited to `read_by` and `is_read`; message content and global/per-user deletion markers are not directly updateable by clients.
- The required pgcrypto extension is available in the `extensions` schema.

Production verification after QA application confirmed that the three group tables do not exist in the production schema. No production migration was applied.

## QA behavior test

A disposable transaction on the QA branch passed these checks:

1. Created two test accounts and active sessions.
2. Created a mutual connection between them.
3. Created a group through `create_group_conversation`.
4. Created a capped, expiring invite and stored only its token hash.
5. Sent a normal user message through the authenticated insert policy.
6. Deleted the message through the server-side delete-for-everyone RPC.
7. Removed the second member.
8. Confirmed that the removed member could not read group messages.
9. Confirmed that the removed member could not rejoin through the old invite link.

The test transaction was rolled back. A follow-up read-only check confirmed that no test users, conversations or messages remained in QA.

## Corrections made during Phase 5 review

- Corrected malformed SQL dollar-quote delimiters in the group foundation migration.
- Removed a duplicate `mutedIds` declaration that would have caused a TypeScript compilation error in the group-event notification endpoint.
- Synced the generated service-worker notification router with the TypeScript resolver so `group_invite`, `group_update` and `group_mention` navigate to Messages.
- Added a server-side guard preventing removed members from rejoining with an older invite link. Owners/admins can explicitly add them again.
- Expanded @mention parsing so mentions after punctuation are recognized.
- Added the focused group-chat architecture tests to the web pre-build test list and the mobile release test list.

## Vercel deployment and quota audit

The Vercel `yrdly-app` deployment history for 3 November–3 December 2026 contained **68 deployment records**:

- 25 ready
- 36 cancelled
- 7 errors

Feature-branch records attributable to this architecture work included:

- Phase 1 branch: 19 preview records
- Phase 2 branch: 9 preview records
- Phase 3/4 branch: 5 preview records; all five ended in ERROR

These previews were triggered automatically by Git-connected feature-branch commits. They were not intentionally requested. This was caused by the assistant's repeated branch updates, and the deployment restriction should have been enforced earlier.

The latest inspected Phase 3/4 preview ran 275 pre-build tests: 274 passed and one failed. The failure was `notification-worker.test.cjs`: the TypeScript resolver routed `group_invite` to `/messages/<conversationId>`, but the generated service-worker bundle fell back to `/notifications`. The source resolver, generated `public/notification-routing.js` bundle and mobile conversation-target preflight have since been aligned for `group_invite`, `group_update` and `group_mention`. The Node suite has not been rerun after this correction.

On 3 December 2026, automatic preview deployments were disabled on all three YRDLY Vercel projects: `yrdly-app`, `yrdly`, and `yrdly-app-qa`. This followed confirmation that Git-connected feature-branch commits from this work were triggering previews automatically. The assistant is responsible for the repeated branch updates that caused this avoidable deployment usage. After the setting change, the deployment history showed no new records from subsequent feature-branch commits. Existing production deployment records remained READY and the custom production domains remained configured. No production deployment was created as part of this architecture work. No preview or deployment will be initiated without the user's explicit approval.

## Latest source audit and cross-platform follow-up

After the group-event notification correlation hardening, a fresh source audit passed **33 of 33** targeted checks across the SQL migrations, RLS guards, server-side message edit/deletion RPCs, group-event and group-message notification endpoints, web/mobile group screens, invite acceptance, notification routing and focused architecture-test coverage.

This is not a substitute for executing the Node, TypeScript or client runtime suites. Those remain outstanding.

## Remaining Phase 5 gates

The following checks have not yet been executed after the latest source corrections:

- Web `npm run test:group-chat`
- Web full `prebuild` test suite and TypeScript typecheck
- Web browser/E2E verification of group creation, member management, invites, messages, deletion and notifications
- Mobile `npm run test:group-chat` and `npm run test:release`
- Actual Android runtime verification of group chat and push/deep-link flows

No mobile build was created, in accordance with the standing instruction not to create mobile builds unless explicitly requested. No Vercel preview was created for this validation pass.

## Phase 5 decision

**Database migration and core SQL behavior validation: PASS.**  
**Full production-readiness sign-off: PENDING.**

Phases 3 and 4 have passed their source-level audits. The Phase 3 and Phase 4 migrations have also applied successfully and passed the focused SQL behavior test on QA. Phase 5 cannot be marked fully complete until the web/mobile automated suites and client runtime checks are executed.

The remaining web runtime gate must use a validation path approved by the user. No Vercel preview, deployment, production migration, PR merge or mobile build is authorized by this report.
