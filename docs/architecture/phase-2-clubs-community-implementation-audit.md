# YRDLY Phase 2 — Communities and Clubs implementation audit

**Date:** 3 December 2026  
**Status:** Source and live-policy audit PASS; automated runtime suite deferred to Phase 5  
**Implementation branches:** `feat/clubs-community-phase-2` in `yrdly-app` and `yrdly-mobile`

## What changed

### Canonical product language

- Replaced the user-facing interest-community name **Groups** with **Clubs** across the web and mobile Community hubs.
- The canonical hub section key is now `clubs`.
- Existing deep links and saved route parameters using `section=groups` are still accepted and mapped to `clubs`; old links are not broken.
- Neighbourhood entities remain **Communities**. The underlying `communities.type` values remain `ward`, `lga`, and `interest`; no duplicate Clubs table was created.

### Clubs discovery

- The interest directory now uses **My Clubs** and **Discover Clubs**.
- Popular, Active and Newest remain discovery sort controls, shown under Discover Clubs rather than competing with the main directory tabs.
- Search, empty states, create actions, accessibility labels and load-more copy now refer to Clubs.
- Web and mobile use the same existing community discovery service and the same interest type filter.

### Club lifecycle and permissions

- The existing creation flow remains a **submission for moderator review**, not immediate public creation.
- Club submissions remain `type = 'interest'`, `is_official = false`, and `approval_status = 'pending'`.
- Phone verification is required. The live RLS policy also enforces the authenticated creator, 3–60 character name, 1–500 character description, and pending/non-official status.
- The staff review queue is now explicitly scoped to interest-type Club submissions. Official ward/LGA communities are not placed in this user-submission queue.
- Existing membership roles, join requests, invitations, bans, ownership transfer, posts, comments, moderation and reporting are reused.
- Club-specific labels now appear in the detail screen, management panel, settings, post composer and moderation experience on both platforms.

## Files changed

### Web — `Yrdly-ng/yrdly-app`

- `src/components/communities/CommunityHub.tsx`
- `src/components/communities/CommunityDirectory.tsx`
- `src/components/communities/CommunityWorkspace.tsx`
- `src/components/communities/CommunityManagement.tsx`
- `src/components/communities/CommunityComposer.tsx`
- `src/app/(app)/community-review/page.tsx`
- `src/lib/communities/community-service.ts`
- `tests/clubs-architecture.test.cjs`
- `tests/community-member-status.test.cjs`
- `tests/explore-community-flow.test.cjs`
- `tests/browser/mobile-web-visual.spec.ts`

### Mobile — `Yrdly-ng/yrdly-mobile`

- `src/components/communities/CommunityHub.tsx`
- `src/components/communities/CommunitiesContent.tsx`
- `src/app/communities/[id].tsx`
- `src/components/communities/CommunityManagement.tsx`
- `src/components/communities/CommunityComposer.tsx`
- `src/app/(tabs)/community.tsx`
- `src/app/communities/index.tsx`
- `src/app/settings/guidelines.tsx`
- `src/lib/communities/community-service.ts`
- `tests/clubs-architecture.test.cjs`
- `tests/community-hub.test.cjs`
- `tests/nearby-location.test.cjs`

## Independent Phase 2 audit

The implementation was re-read after the edits. The following source-level checks passed:
- Both platforms use `clubs` as the canonical section and preserve the legacy `groups` route alias.
- Both directories display My Clubs and Discover Clubs.
- Popular, Active and Newest remain under the discovery view.
- No user-facing “Groups” or “Create a group” terminology remains in the audited Club directory, detail, management and composer components.
- Club detail, settings, management, share/leave actions, and composer copy are conditional on `community.type = 'interest'`; ward/LGA community copy remains unchanged.
- The Club creation service still creates pending interest submissions, not approved/public communities.
- The web review queue now queries only pending interest submissions.
- The Club management and post lifecycle continue to use the existing community service and authorization model.

## Live Supabase verification

Read-only checks against the active YRDLY database confirmed:
- The live `communities_insert_authenticated` RLS policy allows a normal authenticated user to submit only a non-official, pending `interest` record that they created, with a verified phone and valid name/description lengths.
- Admins retain their privileged insert path.
- The live `communities_select` and `communities_staff_update` policies preserve approval visibility and staff review boundaries.
- Aggregated current data contained approved interest Clubs and rejected interest submissions; no pending non-interest community records were present when checked. Ward and LGA communities remained approved.

No production records or schema were changed.

## Test execution limitation

Focused architecture tests were added or updated in both repositories. They were not executed in this environment: the repository runtime could not be cloned because the execution environment could not resolve GitHub, and no PR/preview-triggered CI run was started. No claim of a passing Node test suite, TypeScript build, browser test or mobile build is made. Full automated and cross-platform runtime validation remains a Phase 5 gate.

## Phase 2 audit decision

**PASS — Clubs and neighbourhood Communities are now clearly distinguished in the audited web/mobile experience.**

This is a source and live-policy pass, not a production release approval. The implementation remains on feature branches. No database migration was applied, no preview or deployment was created, and no mobile build was created.

## Safety and compatibility

- Existing community, membership and post records are preserved.
- Existing `interest` data remains the source of Clubs.
- Legacy `groups` route parameters continue to resolve.
- Official ward/LGA community creation remains separate from user-submitted Clubs.
- Daily prompts were not touched.
- Feature-branch commits during this phase triggered **9 automatic Vercel preview deployment records** for `yrdly-app`. These were not intentionally requested; the cause was identified in the later deployment-quota audit. No production deployment was created for this phase.
- No mobile build was created.
