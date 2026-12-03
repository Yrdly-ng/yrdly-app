# YRDLY Communities, People & Messaging — Phase 0 Verification Audit

**Audit date:** 3 December 2026  
**Scope:** Web, mobile, Supabase schema and live migration state  
**Status:** Phase 0 verification complete; implementation phases may proceed with the gates below  
**Branch:** `audit/community-people-messaging-phase-0`

## Executive result

The current foundation is reusable, but the combined experience is not ready to ship as one product surface. The correct approach is to preserve the existing community and relationship data models, consolidate the web/mobile experience around a shared product model, and reintroduce group chats only through new server-authorized operations.

No production data was changed. No migration was applied. No code was deployed. No Vercel preview or mobile build was created.

## Approved product model

- **People**: Discover and My Connections.
- **Communities**: Neighbourhood Communities and Clubs.
- **Messages**: Direct Messages and Group Chats.
- **Clubs** are the user-approved product name for interest-based communities. The database may continue to represent these as `communities.type = 'interest'`; no separate groups table is required.

## Verified architecture

### 1. Communities and Clubs

The existing community model is suitable for both geographical communities and Clubs. It already includes community membership, invitations, join requests, posts, comments, moderation, announcements and role-aware lifecycle operations.

The current hub still labels the interest section **Groups** in both web and mobile code. The mobile hub's section type is `people | businesses | groups`, and it renders `CommunitiesContent` with `communityType="interest"`. This is a terminology and navigation migration, not a database replacement.

Relevant code:
- Web: `src/components/communities/CommunityHub.tsx`
- Web: `src/components/communities/CommunityDirectory.tsx`
- Web: `src/components/communities/CommunityWorkspace.tsx`
- Web: `src/lib/communities/community-service.ts`
- Mobile: `src/components/communities/CommunityHub.tsx`
- Mobile: `src/components/communities/CommunitiesContent.tsx`

### 2. People, Nearby and connections

The web and mobile implementations have separate components and hooks. The web People directory uses `search_discoverable_people`; Nearby uses `nearby_people`. Mobile has its own `use-community-connections` hook and a three-mode experience for Nearby, Communities and My Circle.

The live SQL definitions accept `neighbors` as a valid filter value, but the filter predicate only adds special behavior for `mutuals` and `sellers`. Consequently, `neighbors` currently behaves like `all` in both `private.query_nearby_people` and `private.search_discoverable_people`. The radius constraint in Nearby still works; it is the additional Neighbors filter that is not implemented.

The current seller filter is also mixed into people discovery even though seller status is not a social relationship. Phase 1 should remove that coupling from the primary People experience and keep seller discovery in the appropriate marketplace/business context.

Nearby's core privacy design is worth preserving:
- Explicit `nearby_enabled` opt-in.
- Exact coordinates stored in `private.nearby_presence`.
- Presence expiry after 30 minutes and scheduled cleanup.
- Server-side discoverability/account-status checks.
- Bidirectional block checks.
- Results expose coarse distance bands rather than exact coordinates.

Relevant code:
- Web: `src/components/people/DiscoverPeopleSection.tsx`
- Web: `src/components/communities/PeopleDirectory.tsx`
- Web: `src/hooks/use-community-connections.ts`
- Mobile: `src/components/people/DiscoverPeopleSection.tsx`
- Mobile: `src/hooks/people/use-community-connections.ts`
- Privacy: `src/app/settings/privacy.tsx`
- Migration: `supabase/migrations/20261023202417_nearby_location_presence.sql`
- Search migration: `supabase/migrations/20261201162550_community_people_search_v1.sql`

### 3. Group messaging and message security

Group messaging is intentionally disabled in production. Migration `20261006174738_disable_group_messaging` dropped the earlier group creation and invite RPCs, replaced the write policies, and rejects group conversation writes. The Messages screen currently formats conversations as one-to-one/business/event conversations and does not support a group conversation model.

The old October 3 group-chat migration must not be reactivated. It used SECURITY DEFINER functions to create and join groups and did not implement the full owner/admin/member permission model approved in the product plan.

Important production security verification:
- The live migration history includes `20261013112403_launch_lockdown_a` and `20261013112416_repair_message_guard_schema`.
- The live database has `audit_guard_conversation`, which makes participant membership, conversation type, creator and admin IDs server-managed for client updates.
- The live `check_message_update_rules` trigger makes message identity immutable, limits content edits to the sender within 15 minutes, and protects each participant's read/deletion markers.
- Therefore, the older participant-array integrity vulnerability recorded in the historical audit has a matching production guard installed. Do not duplicate or weaken it.

A separate deletion issue remains:
- The current UI issues a direct DELETE for “delete for everyone”.
- The live DELETE policy permits the sender to delete their own message in non-group conversations, but it does not check message age.
- The 15-minute rule in `check_message_update_rules` is a BEFORE UPDATE trigger; it does not govern DELETE.
- Before group chat launch, implement a server/database-authorized deletion operation that enforces age and role permissions, preserves a deleted-message placeholder, and records moderation/audit details. Do not rely on a UI-only time check.

Relevant code and migrations:
- `src/components/messages/MessagesScreen.tsx`
- `src/components/messages/ConversationScreen.tsx`
- `supabase/migrations/20261003020000_extend_conversations_for_groups.sql` (historical design; do not restore as-is)
- `supabase/migrations/20261006174738_disable_group_messaging.sql`
- `supabase/migrations/20261009120100_launch_lockdown_a.sql`
- `supabase/migrations/20261013112416_repair_message_guard_schema.sql`

## Live Supabase verification

Project: `YRDLY BACKEND` (`yoiyqxtpmxnrrbqqidcs`)  
Status: `ACTIVE_HEALTHY`  
Database: PostgreSQL 17.6

The live migration history includes the relevant community lifecycle, group-disable, account-session, message-integrity, Nearby, People search and community safety migrations through 2 December 2026. In particular, it includes:
- `20261006174738 disable_group_messaging`
- `20261013112403 launch_lockdown_a`
- `20261013112416 repair_message_guard_schema`
- `20261014164602 master_session_and_community_access`
- `20261018143334 complete_community_lifecycle`
- `20261023202417 nearby_location_presence`
- `20261201162550 community_people_search_v1`
- `20261202002712 community_membership_safety_guards`
- `20261202004645 community_policy_consolidation`

Read-only SQL confirmed the live conversation/message policies and triggers described above. Read-only SQL also confirmed the two People RPC filter predicates have the unimplemented `neighbors` branch.

## Phase 0 findings and implementation priority

| ID | Priority | Finding | Planned phase |
|---|---|---|---|
| P0-01 | High | Neighbors filter is a no-op in both People RPCs | Phase 1 |
| P0-02 | High | Web/mobile People, Nearby and My Circle flows are fragmented | Phase 1 |
| P0-03 | Medium | Seller discovery is mixed into People filters | Phase 1 |
| P0-04 | Medium | Interest communities are still labelled Groups in UI | Phase 2 |
| P0-05 | High | Group chats are disabled and old RPCs are unsafe to restore | Phase 3 |
| P0-06 | High | Message DELETE lacks a database-enforced 15-minute window | Phase 3 |
| P0-07 | High | Group role, invite, leave, ownership-transfer and moderation operations need new server-side authorization | Phase 3 |
| P0-08 | Medium | Web/mobile implementations need shared behavior contracts and parity tests | Phases 1–5 |
| P0-09 | Medium | Group/community notification preferences must remain independent | Phases 2–4 |

## Phase 0 audit of the audit

The following checks were completed against source and the live database:
- Re-read the web and mobile entry points and hooks for People, Nearby and community discovery.
- Re-read the group-disable migration and historical group-chat migration.
- Re-read current message UI deletion handlers.
- Queried the live Supabase migration history.
- Queried live RLS policies and triggers for `conversations` and `messages`.
- Queried live definitions of the People search and Nearby RPCs.
- Confirmed the account-session and conversation-integrity guards exist in the live database.
- Confirmed Nearby privacy and expiry checks in the live function definitions.

### Exit decision

**Phase 0: PASS — verification baseline established.**

This pass means the architecture and implementation worklist are sufficiently verified to proceed. It does not mean every feature is already correct or production-ready. The identified issues are explicit implementation gates for their respective phases. No unresolved Phase 0 ambiguity requires stopping Phase 1.

## Execution controls

- Work in isolated feature branches and use focused commits/PRs.
- Preserve existing records and IDs; do not rebuild communities, memberships or friendships from scratch.
- Keep daily prompts enabled and unchanged.
- No production migration is applied until its code, tests, compatibility and rollback implications have been reviewed.
- No Vercel preview or deployment without the founder's explicit approval.
- No mobile build unless separately requested.
- Run focused tests first; avoid broad/repeated CI runs where a targeted suite gives adequate evidence.
- At the end of every phase, perform an independent audit and record PASS/FAIL with evidence before proceeding.
