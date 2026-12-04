---
id: plan-limits/express-postgres
title: Plan limits and usage caps for a SaaS on Express + Postgres
topic: plan-limits
stack: [express, postgres, drizzle, typescript]
summary: >-
  One entitlements module holds every plan limit, fed by subscription rows
  synced from payment webhooks: no row means Free, and a lapse drops to Free
  limits after a grace period, keeping all data. Check each cap inside the
  write's transaction, not before it.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [saas, b2b-saas, subscription-apps, public-api]
  not_for: [apps-without-paid-plans, pure-pay-per-use-billing-without-caps]
related:
  - payments-webhooks/nextjs-postgres
  - team-invites/express-postgres
  - multi-tenancy/express-postgres
  - roles-permissions/express-postgres
  - dates-and-timezones/express-postgres

checklist:
  - id: entitlements-module
    lens: data
    level: must
    text: Keep every plan's limits and features in one entitlements module that routes, the public API, imports, jobs and the UI all call; no limit numbers anywhere else.
  - id: plan-resolution
    lens: data
    level: must
    text: Resolve the plan in one pure function; no subscription row means Free, a NULL period end means no expiry, and a cancelled plan keeps its limits until the paid period ends.
  - id: lapse-policy
    lens: data
    level: must
    text: When payment lapses, keep paid limits through a grace period (7 days by default), then apply the lapse policy you chose; never delete a customer's data because payment lapsed.
  - id: cap-in-transaction
    lens: data
    level: must
    text: Check each cap inside the write's transaction, by locking the account row (`SELECT ... FOR UPDATE`) and counting, or by a conditional counter increment; never in a check before the transaction.
    why: A check outside the transaction lets concurrent requests all see room and exceed seat or record caps.
  - id: counters-in-same-tx
    lens: data
    level: must
    text: If you keep usage counters, increment them in the same transaction as the write they count, keyed by period, so a rolled-back write uses no quota and no reset job is needed.
  - id: sync-status
    lens: data
    level: must
    text: Write plan, status and period end from verified payment webhooks, mapped to your own small status set, and reconcile daily against the provider's API.
    why: Status computed only on read drifts from the provider, and webhooks can be missed or arrive out of order.
  - id: usage-period
    lens: data
    level: must
    text: Compute the usage period's start in one helper from the configured business time zone (or the billing period), never from the server's or database session's zone.
  - id: limit-problem-response
    lens: ux
    level: must
    text: At a cap, answer 403 with an RFC 9457 problem body (a plan-limit `type`, the limit, current usage and an upgrade link), so clients tell "not on your plan" from "not allowed".
    why: RFC 9110 reserves 402 for future use; if you choose 402 anyway, send the same problem type.
  - id: grace-allowance
    lens: ux
    level: should
    text: Allow a small allowance over the cap on the most common write, and show usage against the limit before users reach it.
  - id: partial-batches
    lens: ux
    level: should
    text: Let batch imports accept the rows that fit and report the rest, and clamp report ranges longer than the plan allows instead of failing.
  - id: downgrade-keeps-data
    lens: ux
    level: must
    text: When a downgrade leaves usage above the new caps, keep existing records and members, block only new additions, and show what to remove or upgrade.
  - id: seats-include-pending
    lens: data
    level: should
    text: Count active members plus pending invites against the seat cap, and check it again when an invite is accepted.
  - id: server-side-only
    lens: security
    level: must
    text: Enforce limits on the server at every entry point, and take plan and status only from webhooks or provider API calls, never from the client or a checkout redirect.
  - id: cheap-entitlements
    lens: performance
    level: must
    text: Load the subscription once per request (or cache it per account for seconds, cleared by webhooks) and read usage from counters, not several count(*) subqueries per write.

decisions:
  - id: at-limit
    question: What happens when an account reaches a cap?
    options:
      - { id: hard-block, label: "Block the write at the cap" }
      - { id: small-allowance, label: "Allow a small allowance on the most common write, then block" }
      - { id: warn-only, label: "Warn only, and enforce by contacting the customer" }
    default: small-allowance
  - id: lapse-behaviour
    question: What happens when payment lapses and the grace period ends?
    options:
      - { id: downgrade-free, label: "Drop to Free limits; all data stays readable and editable" }
      - { id: read-only, label: "Read-only until payment resumes" }
      - { id: lockout, label: "Lock the account until payment resumes; data kept" }
    default: downgrade-free
  - id: grace-length
    question: How long does a past-due account keep paid limits?
    options:
      - { id: seven-days, label: "7 days from the first failed payment" }
      - { id: provider-retries, label: "Until the provider's retries end (Stripe's default for new accounts: up to 8 tries in 2 weeks)" }
      - { id: no-grace, label: "No grace: Free limits from the first failure" }
    default: seven-days
  - id: usage-counting
    question: How is usage counted?
    options:
      - { id: locked-count, label: "Count live rows inside the write's transaction under an account-row lock" }
      - { id: period-counters, label: "Keep per-period counter rows, incremented conditionally (high write volume)" }
    default: locked-count
  - id: null-period-end
    question: What does a NULL period end on a subscription mean?
    options:
      - { id: no-expiry, label: "No expiry: comped or manual plans that run until changed" }
      - { id: never-null, label: "Never allowed: comped plans get an explicit end date" }
    default: no-expiry
  - id: usage-period
    question: Which period resets monthly usage?
    options:
      - { id: calendar-month, label: "Calendar month in the business time zone" }
      - { id: billing-cycle, label: "Each customer's billing period" }
      - { id: rolling-30-days, label: "A rolling 30-day window" }
    default: calendar-month

options:
  - id: entitlements-module
    name: Entitlements module, webhook-synced plans, caps checked in the write transaction
    best_fit_when:
      - A few plans with numeric caps (seats, records per month) and on/off features
      - You use Stripe, Razorpay or another provider's subscriptions
    avoid_when:
      - You bill per unit of usage instead of capping it
    tradeoffs:
      - Changing what a plan includes needs a deploy
      - You map each provider's statuses to your own and run a reconciliation job
  - id: provider-entitlements
    name: Payment provider's feature entitlements mirrored to Postgres
    examples: [Stripe Entitlements]
    best_fit_when:
      - Marketing changes which features each plan includes without code changes
    avoid_when:
      - You use several payment providers
    tradeoffs:
      - Models on/off features only; numeric caps and usage stay in your code
      - Another webhook to verify, store and reconcile
  - id: usage-billing-platform
    name: Usage-based billing platform
    examples: [Stripe billing meters, Orb, Lago, Metronome]
    best_fit_when:
      - You charge for overage or per unit instead of blocking at a cap
    avoid_when:
      - Plans are flat tiers with hard caps
    tradeoffs:
      - Usage events must be delivered reliably, for example through an outbox
      - Its counts lag, so hard caps still need a local transactional check
recommended: entitlements-module

versions:
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "Locking clauses can't be combined with aggregates: lock the account row with `SELECT ... FOR UPDATE`, then run `count(*)` as a separate statement in the same transaction."
      - "In `ON CONFLICT DO UPDATE ... WHERE used < cap ... RETURNING`, a conflicting row that fails the WHERE is locked but not returned: no row back means the cap is reached."
      - "`date_trunc('month', now(), zone)` truncates in that zone; without the third argument it uses the session TimeZone, often UTC on hosted databases."
    docs: https://www.postgresql.org/docs/current/sql-insert.html
  - package: drizzle-orm
    range: ">=0.45.0 <1.0.0"
    notes:
      - "Inside `db.transaction()`, lock with `.for('update')` on a `tx.select()` of the account row, and send the count and the insert through `tx`."
      - "`onConflictDoUpdate({ target, set, setWhere })` emits the conditional `DO UPDATE ... WHERE`; check that `.returning()` gave a row."
    docs: https://orm.drizzle.team/docs/insert
  - package: stripe
    range: ">=23.0.0 <24.0.0"
    notes:
      - "Since API version 2025-03-31.basil the billing period is on subscription items (`items.data[].current_period_end`), not on the subscription."
      - "After retries end, your settings make a `past_due` subscription `canceled`, `unpaid` or `paused`, or leave it `past_due`, so run your own grace clock."
      - "`cancel_at_period_end: true` keeps the subscription running until the period ends, then sends `customer.subscription.deleted`."
      - "Events can arrive out of order: on any subscription event, retrieve the subscription and store its current state."
    docs: https://docs.stripe.com/billing/subscriptions/overview
  - package: razorpay
    range: ">=2.0.0 <3.0.0"
    notes:
      - "`pending` means a charge failed and retries continue; `halted` means retries are exhausted; `cancelled`, `completed` and `expired` are final."
      - "`subscription.pending` fires again on each failed retry: keep the first failure time instead of restarting grace."
      - "With `cancel_at_cycle_end: true` the status changes to `cancelled` only when the current cycle ends."
    docs: https://razorpay.com/docs/payments/subscriptions/states/

verify:
  - id: concurrent-seat-cap
    lens: data
    type: integration
    check: With 4 of 5 seats used, 10 parallel add-member or invite requests let exactly one through; the rest get the plan-limit problem, and members plus pending invites stay at 5.
  - id: concurrent-record-cap
    lens: data
    type: integration
    check: Parallel creates at the monthly cap never push usage above the cap plus the allowance.
  - id: plan-resolution-cases
    lens: data
    type: unit
    check: The plan function returns Free with no subscription row, keeps the plan when period end is NULL, and keeps a cancelled plan until its period end, then returns Free.
  - id: lapse-after-grace
    lens: data
    type: unit
    check: Past due for 6 days keeps paid limits; at 8 days Free limits apply, with no rows deleted and existing records still readable and editable.
  - id: month-boundary-zone
    lens: data
    type: integration
    check: With the database session in UTC, a record created at 23:30 business time on a month's last day counts toward that month, and one at 00:30 on the 1st starts the new month.
  - id: problem-body
    lens: ux
    type: integration
    check: Hitting a cap returns 403 with `application/problem+json`, the plan-limit type, the limit and usage; a missing permission returns a different type.
  - id: rollback-frees-quota
    lens: data
    type: integration
    check: A create that fails after the counter increment leaves the counter unchanged.
  - id: out-of-order-events
    lens: data
    type: integration
    check: Delivering an older past-due subscription event after a newer active one leaves the account on its paid plan.
  - id: reconcile-fixes-drift
    lens: data
    type: integration
    check: After a subscription row is set to the wrong status, the reconciliation job restores the provider's status and plan.
  - id: batch-takes-what-fits
    lens: ux
    type: integration
    check: Importing 120 rows with 100 remaining creates 100, reports 20 skipped, and leaves usage at the cap.
  - id: client-plan-ignored
    lens: security
    type: integration
    check: A request body or header claiming a higher plan, and a checkout redirect with no webhook, change no limits.
  - id: one-lookup-per-write
    lens: performance
    type: integration
    check: A create request runs one subscription lookup and at most one counter statement, however many limits it checks.

sources:
  - { title: "RFC 9110, Section 15.5.3: 402 Payment Required (reserved)", url: "https://www.rfc-editor.org/rfc/rfc9110#section-15.5.3" }
  - { title: "RFC 9110, Section 15.5.4: 403 Forbidden", url: "https://www.rfc-editor.org/rfc/rfc9110#section-15.5.4" }
  - { title: "RFC 9457: Problem Details for HTTP APIs", url: "https://www.rfc-editor.org/rfc/rfc9457" }
  - { title: "MDN: 402 Payment Required (nonstandard, no convention)", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/402" }
  - { title: "OWASP API Security Top 10 2023, API4 Unrestricted Resource Consumption", url: "https://api-security.owasp.org/editions/2023/en/0xa4-unrestricted-resource-consumption" }
  - { title: OWASP Authorization Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html" }
  - { title: PostgreSQL Data Consistency Checks at the Application Level, url: "https://www.postgresql.org/docs/current/applevel-consistency.html" }
  - { title: PostgreSQL SELECT (the locking clause), url: "https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE" }
  - { title: PostgreSQL INSERT (ON CONFLICT DO UPDATE ... WHERE), url: "https://www.postgresql.org/docs/current/sql-insert.html" }
  - { title: PostgreSQL Constraints (CHECK sees only its own row), url: "https://www.postgresql.org/docs/current/ddl-constraints.html" }
  - { title: PostgreSQL Date/Time Functions (date_trunc with a time zone), url: "https://www.postgresql.org/docs/current/functions-datetime.html" }
  - { title: Drizzle ORM Insert (onConflictDoUpdate), url: "https://orm.drizzle.team/docs/insert" }
  - { title: Drizzle ORM Transactions, url: "https://orm.drizzle.team/docs/transactions" }
  - { title: Stripe - How subscriptions work (statuses), url: "https://docs.stripe.com/billing/subscriptions/overview" }
  - { title: Stripe - Using webhooks with subscriptions, url: "https://docs.stripe.com/billing/subscriptions/webhooks" }
  - { title: Stripe - Webhooks (event ordering and duplicates), url: "https://docs.stripe.com/webhooks" }
  - { title: Stripe changelog - subscription billing periods moved to items (2025-03-31.basil), url: "https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end" }
  - { title: Stripe - Automate payment retries (Smart Retries defaults), url: "https://docs.stripe.com/billing/revenue-recovery/smart-retries" }
  - { title: Stripe - Cancel subscriptions, url: "https://docs.stripe.com/billing/subscriptions/cancel" }
  - { title: Stripe Entitlements, url: "https://docs.stripe.com/billing/entitlements" }
  - { title: Razorpay Subscription states, url: "https://razorpay.com/docs/payments/subscriptions/states/" }
  - { title: Razorpay Subscriptions webhook events, url: "https://razorpay.com/docs/webhooks/subscriptions/" }
  - { title: Razorpay Cancel a subscription (cancel_at_cycle_end), url: "https://razorpay.com/docs/api/payments/subscriptions/cancel-subscription/" }
---

## Why this approach

Limits that live in one module and are checked inside the write's transaction hold under concurrency and stay the same across routes, imports and jobs. Plan state comes from the payment provider through verified webhooks plus a daily reconciliation, and one pure function turns it into limits, so "no subscription", "comped", "cancelled but paid up" and "past due in grace" each have one answer. A lapse lowers limits instead of deleting data. Mirror the provider's entitlements when on/off features change often, and use a usage-billing platform when you charge per unit instead of capping.

## Lenses

### Security

Plan limits are authorization by another name: enforce them on the server at every entry point, and derive the plan only from your subscription row, which only verified webhooks and the reconciliation job write. A checkout success redirect is a reason to refetch, never proof of payment. Grant comped or manual plans through an audited admin action, not by editing rows. Limit responses may name the plan and usage, but never internal price ids or other accounts' data.

### Performance & latency

The account-row lock serializes writes per account, so keep those transactions short and make no provider calls inside them. For high write volume, replace counting with a counter row per period:

```sql
-- One row per account, metric and period; a new month starts a new row
INSERT INTO usage_counters (account_id, metric, period_start, used)
VALUES ($1, 'records', date_trunc('month', now(), $2), 1)  -- $2: business zone
ON CONFLICT (account_id, metric, period_start)
DO UPDATE SET used = usage_counters.used + 1
  WHERE usage_counters.used < $3  -- cap plus allowance; refuse caps of 0 in code
RETURNING used;                   -- no row: at the cap, roll back and answer 403
```

Cache resolved entitlements for seconds at most, cleared by webhooks; the transactional check still decides.

### UX flows

Show usage against limits ("82 of 100 invoices this month") in settings and near the action, and warn before the cap. At the cap, the problem body drives an upgrade prompt that names the limit and the next plan. During grace, show a banner with the days left and a link to update payment; afterwards, explain which Free limits apply and that nothing was deleted. Imports report skipped rows, and clamped reports say so.

### Data model

```ts
// Provider statuses are mapped to these at the webhook
type Status = 'active' | 'trialing' | 'past_due' | 'canceled' | 'inactive';

export function effectivePlan(sub: Subscription | undefined, now: Date): PlanId {
  if (!sub || sub.status === 'inactive') return 'free';     // no row = Free
  if (sub.periodEnd && sub.periodEnd <= now) return 'free'; // NULL = no expiry
  if (sub.status === 'past_due' && sub.pastDueSince &&
      now.getTime() - sub.pastDueSince.getTime() > GRACE_MS) return 'free';
  return sub.plan; // active, trialing, past due in grace, or cancelled but paid up
}
```

Keep one `subscriptions` row per account: unique provider ids, plan, status, `period_end` (NULL only for manual plans, enforced by a CHECK), `past_due_since` (set on the first failure) and the time of the last applied event. On an immediate cancellation or refund, set `period_end` to that moment.

### Cost

Caps protect margins on what each account costs you: storage, email, file processing and third-party API calls. OWASP lists unrestricted resource consumption among the top API risks. Counters cost one small row per account, metric and month, and reconciliation one paginated list call a day. Downgrading instead of locking out costs little next to the churn of blocking a customer mid-task.

## Common mistakes

- Testing `status === 'active'` only, so trialing customers get Free limits and past-due ones lose access the hour a card fails.
- Applying a downgrade the moment it is scheduled for the period's end, taking away limits the customer already paid for.
- Counting current rows for a per-month cap, so deleting and recreating records resets usage.
- Answering caps with 429, which clients and SDKs retry automatically.
- Caching entitlements in the session, so an upgrade or downgrade applies only after the next sign-in.
- Matching webhook events to accounts by the customer's email instead of the stored provider customer or subscription id.

## Notes for reviewers

- The field apps answer caps with 402. The card defaults to 403 with a problem type because RFC 9110 reserves 402 for future use and MDN calls it nonstandard; either works if clients branch on the problem `type`.
- The 7-day grace, the small allowance and "drop to Free, never read-only" come from the maintainer's apps, not from a standard.
- `.for('update')` on drizzle's select builder is not in the drizzle docs; the roles-permissions card confirmed it in drizzle-orm 0.45.2 source.
- Mapping Stripe's `incomplete`, `incomplete_expired`, `unpaid` and `paused`, and Razorpay's `halted`, to Free is a judgment from the providers' status descriptions (Stripe says to revoke access when `unpaid`).
- Razorpay's states page does not say how many retries run before `halted`.
