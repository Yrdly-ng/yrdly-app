# Daily Challenges — operations and giveaway architecture

This is the V1 operating guide for YRDLY staff. Daily Challenges are separate from Daily Prompts, while participant entries reuse ordinary YRDLY posts, moderation, comments and likes.

## 1. Who operates it

- **Challenge editor/admin:** creates drafts, selects the audience and dates, writes the prompt and rules, and publishes or pauses a challenge.
- **Reward approver/admin:** reviews the proposed YRDLY-funded reward, per-winner value, winner count, total budget and terms, then approves it before publication. After the draw, an administrator must separately approve or reject each selected winner. Cash transfer confirmation must be completed by a different administrator from the person who submitted the transfer reference.
- **Giveaway operator:** after the challenge closes, draws winners, verifies the recipient and network, sends the reward through the chosen provider portal, and records the provider reference or failure reason.
- **Participants:** discover challenges, submit one public entry per challenge, engage with entries and see public winner announcements. Phone numbers and delivery references are never shown in public challenge responses.

## 2. Create and publish a challenge

1. Open **Admin → Daily Challenges**.
2. Create a draft with a clear title, prompt, category, format, geographic scope, start/end time (Nigeria time), and participation rules.
3. Choose national, state, LGA or ward scope. Local challenges are matched to the participant's saved home area; the server and database both validate this.
4. Review the draft. Publish it when the dates, wording and eligibility rules are correct. Scheduled challenges become active at their start time; expired challenges close.
5. Pause an active challenge if a moderation, safety or operational issue needs investigation. Resume it only while its end time is still in the future.

A challenge without a giveaway can be published directly. A giveaway is optional.

## 3. Configure a YRDLY-funded giveaway

Before approving any giveaway, an administrator must configure the YRDLY monthly giveaway cap in the admin dashboard. The cap is tracked in naira and applies to the month in which a challenge starts, using Africa/Lagos time. Reward budgets are reserved when the reward is approved; the system rejects approvals that would exceed the monthly cap. The cap cannot be reduced below already committed rewards.

For a giveaway, configure all of these before publication:

- Reward type: airtime, data or cash.
- Nigerian network for airtime/data: MTN, Airtel, Glo, 9mobile or any network. Cash has no network.
- Reward value per winner. For data, also specify bundle size and the estimated naira cost per winner. Cash value is the naira amount transferred to each winner.
- Number of winners.
- Total YRDLY budget.
- Plain-language terms and eligibility rules.

The total budget must cover the estimated cost for every configured winner. This is checked in the API and by a database constraint. Reward values and budgets are stored in kobo to avoid naira/decimal rounding errors.

The reward begins as a draft. An admin must approve it. Publishing the challenge then locks the approved reward budget and publishes the challenge in the same database transaction. If the reward is not approved or cannot be locked, publication fails; a live giveaway cannot be published with an unapproved budget.

Only YRDLY-funded rewards are supported. There is no sponsor account, sponsor placement or third-party funding path.

## 4. How entries become eligible

- An entry is an ordinary public **General** post linked to a daily_challenge_id.
- Existing content moderation applies. Only approved public entries are counted and displayed.
- One submission per user per challenge is enforced by a unique database index.
- Local challenge scope is validated against the account's saved home state/LGA/ward, not just location text supplied by the client.
- Giveaway eligibility additionally requires a phone-verified account in active good standing (not suspended or banned), and an entry created during the challenge window.
- Daily Prompts continue using their own daily_prompt_id and existing scheduler. They are not converted into challenges.

## 5. Select winners

After the end time, an admin selects **Draw winners** from the challenge management screen.

The database performs the draw as one atomic transaction:
1. Locks the challenge and reward rows to prevent simultaneous draws.
2. Counts the complete eligible population directly in Postgres (not a paginated API sample).
3. Refuses the draw if there are no eligible entries or winners have already been selected.
4. Locks an approved reward if it has not already been locked.
5. Randomly selects up to the configured winner count from eligible entries.
6. Writes winner rows with the selection method, selecting admin, selection batch, eligible-entry count, selected timestamp, and linked submission.

The database's unique constraints prevent duplicate winners for the same challenge. The selection is not AI-judged. V1 uses a database-side random draw; it does not promise that every eligible entry wins if there are fewer entries than configured winners.

## 6. Fulfil rewards manually

There is deliberately no automatic telecom API or payment transfer. YRDLY staff execute every reward manually, and the admin system records the decisions and evidence.

For every selected winner:
1. An administrator reviews eligibility and explicitly approves or rejects the individual winner. A rejection requires a reason and remains in the audit history.
2. Only an approved winner can proceed. An authorised admin may reveal the verified phone number for fulfilment; every reveal is written to the private contact-access audit table.
3. For airtime/data, the operator confirms the number and network, sends the reward using YRDLY's chosen provider portal/business account, and records the provider transaction reference. The system records the reward value and delivery channel.
4. For cash, the operator calls the winner using the phone number revealed from the verified YRDLY account. Confirm the winner's identity before discussing payment. Collect the account name, bank and full account number directly into YRDLY's authorised corporate banking channel (not chat, a personal device, email, spreadsheets or the challenge admin form); verify the beneficiary name in the bank portal before sending. In the YRDLY admin screen, confirm only that the beneficiary was independently verified in the corporate banking portal. The app records the confirming administrator and timestamp only; it does not store the bank name, account number or last four digits. Make the transfer and record the bank transaction reference. Do not retain account details in notes or screenshots. A different administrator must independently check the transaction in the bank portal and confirm it in YRDLY. The database rejects self-confirmation.
5. Failed or cancelled fulfilments require a reason. A reward is reconciled as fulfilled only when all selected winners have a delivered status.

Bank details (including bank name, full account number and last four digits) are intentionally not stored in YRDLY's challenge tables or returned by challenge APIs. Only the out-of-band verification attestation, administrator and timestamp are stored. Public screens show winner announcements only; they do not expose phone numbers, bank details, approval evidence or transaction references. Approval, rejection, recipient verification, fulfilment submission and cash confirmation are written to a private reward audit table. Winners also receive in-app notifications when a reward is approved/rejected, successfully fulfilled or marked failed. These are in-app notifications only; this change does not activate Daily Challenge push notifications or alter Daily Prompt notification settings.

## 7. Budget and operational controls

- Decide the budget in naira before creating the giveaway; enter per-winner estimate, winner count and total budget in the admin form.
- Do not promise a reward until the budget is approved and the challenge is published.
- Reconcile provider receipts/references against the winner records and the approved budget.
- Keep failed/cancelled delivery reasons and provider references for support and reconciliation.
- Pause the challenge if eligibility, moderation, account security or fulfilment is disputed.
- Use the analytics page to monitor views, unique participants, conversion, engagement, returning participation, reward spend and fulfilment.

Cash rewards are supported as manually executed bank transfers with independent second-person confirmation. The product does not automate bank transfers, telecom fulfilment or sponsor reporting. Rejected winners are retained as audited exceptions; replacements must not be silently drawn.

## 8. Technical architecture

- **Web and mobile clients:** same challenge lifecycle and participation experience; both use the shared authenticated web API.
- **Next.js API:** validates admin permissions, challenge windows, saved-home-area scope, entry format and event rate limits.
- **Supabase/Postgres:** stores challenges, the link from posts, rewards, winners, events and streaks. Constraints, RLS and triggers enforce one-entry, scope, reward budget and challenge lifecycle invariants.
- **Existing posts/moderation:** remains the source of truth for participant content and engagement.
- **Analytics:** private server-written events; aggregate admin metrics only.
- **Reward delivery:** manual provider operation recorded back into the winner ledger. No telecom provider credentials, bank names, bank account numbers, account digits or automatic payout logic are stored in the app. Cash payment references require a second administrator's confirmation.

## 9. Future upgrade path

Once YRDLY chooses a telecom aggregator/provider and has tested the manual workflow, V2 can add a server-side fulfilment adapter with provider credentials stored as secrets, idempotency keys, callback/webhook verification, retry/reconciliation queues, delivery limits and an auditable finance ledger. That should be a separate approved change; it must not be simulated by marking rewards delivered without provider confirmation.
