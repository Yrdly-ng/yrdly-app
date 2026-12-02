# YRDLY Daily Prompts → Daily Challenges: Existing-System Audit

**Audit date:** 1 December 2026  
**Repositories:** `Yrdly-ng/yrdly-app`, `Yrdly-ng/yrdly-mobile`  
**Scope:** Read-only inspection before implementation. No production rows, notification campaigns or existing Daily Prompt records were changed.

## Executive finding
YRDLY already has a substantial Daily Prompts feature. Daily Challenges should extend that system rather than replace it or create a second feed/engagement stack. The safest design is additive: preserve the existing Daily Prompts model and post relationship, introduce a distinct challenge model, and reuse ordinary posts, likes, comments, media, moderation and notifications infrastructure where appropriate.

## Existing capabilities found
- Supabase `daily_prompts` table and its historical prompt records.
- Admin prompt creation and scheduling interface.
- One prompt per Nigerian calendar date enforced by the existing schema.
- Home feed Daily Prompt card and response entry point.
- Question response APIs and historical prompt navigation.
- Prompt-linked posts through `posts.daily_prompt_id`.
- Existing post media, likes, comments, moderation and reporting.
- Neighbourhood response filtering.
- Existing push notification infrastructure and Daily Prompt scheduling/dispatch guardrails.
- Native Daily Prompt card/context and notification deep-link work in the mobile repository (PR #24).

## Existing limitations for the new concept
- The existing one-question-per-day model is intentionally narrow; it cannot represent several concurrent challenges or local/campus competitions.
- Existing prompts are oriented around neighbourhood questions rather than broad categories such as football, relationships, memes, photography, campus, business, food and culture.
- There is no dedicated challenge lifecycle, format, geographic scope, reward budget, winner selection or fulfilment record.
- There is no challenge-specific archive, trending ranking, leaderboard, streak model or performance dashboard.
- Existing prompt posts are ordinary posts with prompt context; preserve this pattern and add challenge context rather than duplicating post storage.

## Compatibility decisions
1. Do not rename, drop or repurpose `daily_prompts`.
2. Do not change `posts.daily_prompt_id` or existing prompt API contracts.
3. Add `posts.daily_challenge_id` as a separate optional relation.
4. Reuse the existing post pipeline for challenge submissions and reuse likes/comments; do not introduce duplicate engagement tables.
5. Keep all challenge reads and writes behind server APIs with explicit authorization and scope checks.
6. Keep reward, winner, fulfilment and analytics records private to server/admin roles.
7. All rewards are funded by YRDLY. No external sponsor entity, partnership or sponsor-funded placement is part of the design.
8. Keep the existing Daily Prompt push campaign settings untouched. Challenge push notifications are off in V1.

## First-release scope established from the audit
- National, state, LGA and ward challenge scopes.
- Discussion, photo, video, caption, story and competition formats.
- Ten editorial categories: football, relationships, memes, campus, photography, neighbourhood, business, food, culture and general.
- One public approved submission per user per challenge.
- Existing likes/comments, archive, sharing, trending, leaderboard and personal streaks.
- Optional YRDLY-funded airtime/data giveaway with budget approval, verified-account random draw and manual fulfilment.
- Admin performance metrics for views, participants, submissions, engagement, retention and reward cost/fulfilment.

## Deliberate V1 exclusions
- Poll voting until a dedicated vote model is implemented.
- Automatic telecom-provider integration; YRDLY fulfils rewards manually and records provider references.
- External sponsors, sponsor accounts, sponsored placements or cash prizes.
- Challenge push notifications until preference controls, deduplication, kill switch and device QA are separately completed.
- Campus identity verification and precise-location-based discovery.
