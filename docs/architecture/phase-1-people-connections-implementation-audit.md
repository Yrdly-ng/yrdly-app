# YRDLY Phase 1 — People & Connections implementation audit

**Date:** 3 December 2026  
**Status:** Source audit PASS; automated runtime suite deferred to Phase 5  
**Implementation branches:** `feat/people-connections-phase-1` in `yrdly-app` and `yrdly-mobile`

## What changed

### People discovery

- Added a **Recommended** feed to the web and mobile People directories.
- Recommended results are ranked using shared home area (ward/LGA/state fallback) and shared profile interests.
- Added consistent discovery filters: **Recommended**, **All People**, **My Area**, and **Mutual Connections**.
- Removed **Sellers** from primary People discovery filters. Seller discovery remains a marketplace/business concern.
- Added clear empty-state guidance when a user has not completed their home-area profile fields.

### My Area and Mutual Connections

- Added a server-side implementation of the existing `neighbors` RPC filter. It now matches home ward where available, falls back to LGA, then state.
- The filter uses normalized non-empty location fields and does not return the user's home state, LGA or ward in the RPC result.
- Updated Mutual Connections to mean people who share at least one reciprocal connection with the viewer, rather than simply returning the viewer's own friends.
- Preserved existing discoverability, active-account, and bidirectional block checks.
- Nearby still requires opt-in, uses the selected radius, stores exact coordinates privately, expires presence, and returns only coarse distance bands.

### My Connections

- Renamed the visible My Circle label to **My Connections** on web and mobile.
- Added a **Sent Requests** section on both platforms.
- Sent requests are derived from the existing `followers` relationship where the viewer follows someone who does not follow back.
- Added a cancel action that removes only the viewer's outgoing follow edge.
- Existing incoming request acceptance/decline and reciprocal-follower friend semantics remain intact. No new relationship table or data migration is required.

## Files changed

### Web — `Yrdly-ng/yrdly-app`

- `src/app/(app)/explore/page.tsx`
- `src/components/communities/CommunityScreen.tsx`
- `src/components/communities/PeopleDirectory.tsx`
- `supabase/migrations/20261203090000_implement_people_my_area_filter.sql`
- `tests/explore-community-flow.test.cjs`
- `tests/people-discovery-filter.test.cjs`
- `tests/people-connections.test.cjs`

### Mobile — `Yrdly-ng/yrdly-mobile`

- `src/components/people/DiscoverPeopleSection.tsx`
- `src/components/people/PeopleDirectory.tsx`
- `src/hooks/people/use-community-connections.ts`
- `tests/community-hub.test.cjs`
- `tests/people-connections.test.cjs`

## Independent Phase 1 audit

The implementation was re-read after the edits. The following source-level checks passed:
- Both platforms default the People directory to the Recommended feed.
- Both platforms call the same `recommended_people` RPC and use the same My Area and Mutual Connections filter values.
- Both platforms display Recommended, All People, My Area and Mutual Connections, without a Sellers chip.
- The web and mobile My Connections views derive outgoing requests separately from mutual friends and incoming requests.
- Cancel actions delete only the current user's outgoing `followers` row.
- The My Area SQL predicate exists in both search and Nearby RPCs.
- The Mutual Connections predicate uses shared reciprocal connections.
- The public RPC result shape contains only the existing safe profile fields and coarse distance band; it does not return home-area fields.
- Nearby's distance radius, opt-in, block checks and coarse distance output remain in place.

### Database validation

The migration was executed inside a single explicit `BEGIN ... ROLLBACK` transaction against the live PostgreSQL 17 database. PostgreSQL accepted all function definitions and grants without a SQL error. The transaction was rolled back.

The migration is **not applied** to production. The live migration history was rechecked and does not contain version `20261203090000`.

### Test execution limitation

New/updated focused tests were added in both repositories. They were not executed in this environment: the repository runtime could not be cloned because the execution environment could not resolve GitHub, and no PR/preview-triggered CI run was started. No claim of a passing Node test suite, TypeScript build, or mobile build is made. Full automated and cross-platform runtime validation remains a Phase 5 gate.

## Phase 1 audit decision

**PASS — implementation is internally consistent and ready for the next architecture phase.**

This is a source/database-definition pass, not a production release approval. The migration remains pending, the code remains on feature branches, and no production application deployment has occurred.

## Safety and compatibility

- No user records, friend relationships or location records were changed.
- No production migration was applied.
- Daily prompts were not touched.
- Feature-branch commits during this phase triggered **19 automatic Vercel preview deployment records** for `yrdly-app`. These were not intentionally requested; the cause was identified in the later deployment-quota audit. No production deployment was created for this phase.
- No mobile build was created.
- Existing route keys and the existing follower relationship model were preserved.
