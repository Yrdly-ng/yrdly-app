# YRDLY Daily Challenges V1 — delivery plan and acceptance criteria

**Platforms:** Web/PWA and Expo mobile together. **Funding:** YRDLY-funded airtime and data only. No external sponsors, sponsor accounts, placements or integrations. **Editorial timezone:** Africa/Lagos.

## Outcome
A recurring community participation experience: discover a challenge, submit a response, react and comment, share it, and return for the next one. YRDLY may fund airtime/data giveaways on selected challenges.

## Preserve
Keep `daily_prompts`, its one-question-per-Nigeria-date rule, existing APIs, scheduler, notification campaigns and `posts.daily_prompt_id` unchanged. Reuse ordinary posts, media storage, moderation, likes and comments. No production data or notification configuration is changed by this feature branch.

## Phase 1 — Core challenge experience
- Categories: football, relationships, memes, campus, photography, neighbourhood, business, food, culture and general.
- Formats: discussion, photo, video, caption, story and competition. V1 uses existing General posts with text and existing image/video attachments; poll voting is deferred until a dedicated voting model is built.
- Scope: national, state, LGA and ward. Campus-themed content uses the campus category and an explicitly selected geographic scope; campus identity verification is deferred.
- Editorial lifecycle: draft, scheduled, active, closed, archived and paused. Only authorised admins publish.
- Web and mobile discovery, challenge details, eligibility/rules, closing time, participation count, submission feed, archive, and one submission per user per challenge.
- Challenge submissions are public General posts linked with `daily_challenge_id`; old Daily Prompt posts continue to use `daily_prompt_id`.

## Phase 2 — Engagement and retention
- Reuse post likes/comments; shareable challenge deep links; active/upcoming/closed/archive filters and pagination.
- Challenge notifications use existing infrastructure only after opt-in, preference checks, deduplication and an explicit enable/disable control. Do not turn on legacy Daily Prompt campaigns.
- Privacy-safe analytics: challenge_viewed, challenge_shared, challenge_submission_started, challenge_submission_created, challenge_liked, challenge_commented and challenge_notification_opened. No PII in event payloads.

## Phase 3 — YRDLY-funded airtime/data giveaway
- Reward: airtime value or data bundle size, Nigerian network, winner count, budget, terms and eligibility disclosed before entry.
- Enforce `funding_source='yrdly'`; no third-party sponsor model or sponsor treatment.
- Approval required before a reward can be attached to a published challenge. A locked budget is immutable; committed reward cost must not exceed approved budget.
- Eligibility: account in good standing, phone-verified, one approved public submission before close, and manual YRDLY verification of recipient/network compatibility before fulfilment.
- Auditable cryptographically random draw in V1. Record selection batch, method, selecting admin, eligible entry count and winner records. Admin-judged selection is deferred.
- V1 fulfilment is manual by authorised YRDLY staff in the telecom/provider portal. Store delivery reference/status, never expose recipient phone numbers. No automatic telecom API.
- Record failed/cancelled fulfilment with a required reason and provider reference for delivered rewards. Disputes and any replacement winner are handled manually by YRDLY operations in V1; no silent automated replacement.

## Phase 4 — Growth loops
- Local/campus-themed discovery based on selected home location; no precise location exposure.
- Weekly themes and recurring editorial series are editorial operations. V1 provides qualifying participation streaks, non-monetary streak badges, a privacy-safe per-challenge leaderboard and engagement-based trending.
- Trending based on time-decayed qualified engagement with moderation and anti-spam filters.
- Admin-controlled publication provides staged rollout; national challenges remain discoverable when local inventory is sparse.

## Definition of done
- Web and mobile parity for discovery, details, submissions, engagement, archive, sharing and reward display.
- Existing Daily Prompts, ordinary posts, media, comments, likes and notification preferences remain unaffected.
- Complete loading, empty, error, retry, offline, expired and moderation-pending states; responsive 320px/tablet/desktop; accessibility.
- Additive migrations; server-side admin authorization, challenge window/scope validation, eligibility checks, rate limits, idempotency, duplicate prevention, existing post moderation/reporting rules and reward audit fields.
- Typecheck, lint, unit/API/database tests, production web build, native tests/build, and Playwright/device QA pass.
- Isolated QA rehearsal: at least 3 challenges across formats plus one test giveaway with no real reward transfer. Use the dedicated QA branch; do not reset, rebase or apply challenge migrations to the legacy persistent Staging branch.
- Production release gate: owner approval of content, funding budget, eligibility and notification scope; web and mobile release candidates ship together.

## Success measurement
Track unique eligible viewers, unique participants, viewer-to-participant conversion, submissions/challenge, comments/submission, likes/submission, share rate, 7-day returning participants, streak retention, giveaway fulfilment rate, time-to-fulfilment, reward spend and cost/participant.

Initial 30-day targets (re-baseline after week one): 10% viewer-to-participant conversion; 5+ submissions per national challenge; 2+ comments per discussion submission; 20% 7-day participant return; 95% of verified rewards fulfilled within 48 hours; zero budget overruns; zero unresolved P0/P1 security defects.

## Release gates
1. Additive migration applied and verified on the isolated QA branch; no production or legacy Staging migration changes.
2. Admin workflow and content reviewed without production publication.
3. Shared web/native acceptance suite passes.
4. Test giveaway rehearsed with disposable QA accounts; no real transfer.
5. YRDLY explicitly approves production budget, content, eligibility and notification scope.
6. Web and mobile deployed together; errors and participation monitored for 72 hours.

## Exclusions
External sponsors/brand partnerships, paid placements, sponsor reporting, cash prizes, automatic telecom APIs, public phone-number exposure, and AI winner selection.
