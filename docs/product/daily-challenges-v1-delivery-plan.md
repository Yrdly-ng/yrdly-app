# YRDLY Daily Challenges — End-to-end delivery plan

**Product owner:** YRDLY  
**Platforms:** Web/PWA and Expo mobile, released together  
**Funding:** YRDLY-funded airtime and data only. No external sponsors, sponsor placements, sponsor analytics, or sponsor accounts.  
**Timezone:** Africa/Lagos for editorial schedules and daily streak boundaries.

## Product outcome
Turn the existing Daily Prompts foundation into a repeatable community participation product: people discover a challenge, contribute a text/photo/video response, react and comment, share it, and return for new challenges. Selected challenges can carry a clearly stated YRDLY-funded airtime/data giveaway.

## Existing system to preserve
- Keep `daily_prompts`, its one-question-per-Nigeria-date rule, legacy APIs, push scheduler and `posts.daily_prompt_id` intact.
- Keep ordinary posts, existing likes/comments, moderation, blocks, reporting and notification preferences intact.
- Challenge submissions reuse posts and their engagement model; they are not a second post/comment/like system.
- Existing daily-prompt reminders and campaigns are not reconfigured by this work.

## Phase 1 — Core challenge experience (first release)
- Categories: football, relationships, memes, campus, photography, neighbourhood, business, food, culture and general.
- Formats: discussion, photo, video, poll, caption, story and competition.
- Geographic scope: national, state, LGA, ward and campus. National is default; location-scoped challenges must enforce eligibility server-side.
- Editorial workflow: draft → scheduled → active → closed → archived; pause is an emergency moderation state.
- Challenge discovery cards on web and native Home/Community; detail view with title, prompt, rules, category, format, dates, scope and participant count.
- Authenticated submissions reuse post moderation and media storage. One submission per user per challenge in V1; editing the content remains possible without changing challenge identity, audience or location.
- Public/archive read endpoints respect moderation, user blocks, account status and scope.
- No challenge is published automatically by migrations. Admin approval is mandatory.

## Phase 2 — Engagement and retention
- Reuse existing post likes/comments; expose response feed and engagement counts on challenge detail.
- Shareable deep links route to the exact challenge in web and Expo.
- Challenge archive, upcoming/active/closed filters, pagination and empty states.
- Opt-in challenge notifications through the existing notification infrastructure. Respect per-user preferences, device permission, deduplication and global kill switch. Never infer device delivery from provider acceptance.
- Basic product analytics events: challenge_viewed, challenge_shared, challenge_submission_started, challenge_submission_created, challenge_liked, challenge_commented and challenge_notification_opened. No PII in event payloads.

## Phase 3 — YRDLY-funded airtime/data giveaways
- Reward types: airtime amount or data bundle size; supported Nigerian networks and eligibility stated before entry.
- Every reward row must have funding_source='yrdly'. No sponsor objects, sponsor fields or sponsored card treatment.
- Budget guardrails: fixed total budget, winner count, per-winner value, reward terms, approval and audit trail. A giveaway cannot be published without approved reward budget and terms.
- Eligibility checks: account in good standing, one eligible submission per user, submission before closing, minimum content/moderation requirements, and network/phone verification where required.
- Selection: auditable random draw or admin-judged selection. Persist selection batch, method, selected admin, entry snapshot/count and winners.
- Fulfilment: manual airtime/data fulfilment by authorised YRDLY staff in the provider portal, with reference and delivered status recorded. Do not store full phone numbers in public tables or logs. No automatic telecom API integration in V1.
- Dispute/review window and clear winner announcement; admin can cancel/replace only with reason and audit history.

## Phase 4 — Growth loops
- Local/campus challenge feeds based on user-selected home location; never silently expose precise user location.
- Weekly themed competitions and recurring editorial series.
- Participation streaks and non-monetary badges; streaks are based on qualifying participation, not app opens.
- Trending ranking based on time-decayed qualified engagement with anti-spam and moderation filters.
- Lightweight leaderboards scoped by challenge/period and privacy-safe public display.
- Feature flags and gradual rollout; keep national challenges available even when local inventory is sparse.

## Definition of done
### Product and UX
- Web and mobile have feature parity for discovery, details, submissions, archive, sharing, engagement and reward information.
- No challenge flow breaks ordinary posts or existing Daily Prompts.
- All loading, empty, error, offline/retry, expired and moderation-pending states are handled.
- 320px mobile, tablet and desktop layouts; light/dark themes; accessibility labels and keyboard/screen-reader support.

### Engineering and security
- Additive migrations only; no production schema mutation outside reviewed migrations.
- Server-side authorization for admin actions, submission windows, location scope, eligibility and winner selection.
- RLS, rate limits, idempotency, duplicate prevention, moderation, blocking, reporting and audit trails covered by tests.
- API contract tests, database rollback fixtures, web component/API tests, native tests, typecheck, lint, production builds and Playwright/device QA pass.
- Notification campaigns remain off until a separate explicit release approval and physical device checks pass.
- Reward disbursement is manual and auditable; total committed rewards cannot exceed approved budget.

### Launch and measurement
- Web and mobile release candidates are tested against the same staging challenge fixtures.
- At least 3 internal challenges across 3 formats, plus 1 controlled YRDLY-funded giveaway, complete end-to-end in staging.
- Success dashboard tracks: eligible viewers, unique participants, participation rate, submissions/challenge, comments/submission, likes/submission, share rate, 7-day returning participants, streak retention, notification open rate, reward fulfilment rate and cost per participant.
- Initial 30-day targets (baseline-adjust after first week): 10% viewer-to-participant conversion, 5+ submissions per national challenge, 2+ comments per submission on discussion challenges, 20% 7-day participant return, 95% giveaway fulfilment within 48 hours of winner verification, zero budget overruns and zero unresolved P0/P1 security defects.

## Release gates
1. Migrations applied and verified in staging only.
2. Admin/editorial workflow and seed content tested without publishing to production.
3. Web and mobile RCs pass shared acceptance suite.
4. One internal giveaway is rehearsed end-to-end with test accounts and no real payout.
5. Production reward budget, challenge content and notification scope explicitly approved by YRDLY owner.
6. Web and mobile deployed/released together; observe metrics and errors for 72 hours.

## Explicit exclusions
External sponsors/brand partnerships, paid challenge placements, sponsor reporting, cash prizes, automatic airtime APIs, public exposure of personal phone numbers, and automated AI winner selection.
