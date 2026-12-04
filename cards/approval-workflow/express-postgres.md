---
id: approval-workflow/express-postgres
title: Approval workflows (submit, decide once, notify) for Express + Postgres
topic: approval-workflow
stack: [express, postgres, drizzle, typescript]
summary: >-
  Validate at submit; block overlaps with an exclusion constraint. Decide with
  one UPDATE … WHERE status = 'pending' RETURNING: the first reviewer wins, the
  next gets 409. No self-approval; log each transition append-only and notify
  in the same transaction.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [b2b-saas, internal-tool, hr-app, e-commerce, marketplace, web-app]
  not_for: [actions-that-need-no-review, cross-service-processes-run-by-a-workflow-engine]
related:
  - roles-permissions/express-postgres
  - multi-tenancy/express-postgres
  - in-app-notifications/express-postgres
  - scheduled-jobs/node-postgres
  - dates-and-timezones/express-postgres
  - transactional-email/nextjs-postgres

checklist:
  - id: status-constraint
    lens: data
    level: must
    text: "Store status in a column limited by a CHECK or enum (pending, approved, rejected, cancelled, plus any you add), never free text, and change it only in the transition functions."
    why: "A free string lets 'Approved' or 'aproved' slip past every `= 'approved'` filter."
  - id: validate-at-submit
    lens: data
    level: must
    text: "Validate on the server at submit: maximum span, backdate limit, at least one working day (or a positive amount) and per-period limits, with one clear message per rule."
  - id: overlap-constraint
    lens: data
    level: must
    text: "Refuse overlapping requests per requester with an exclusion constraint on (requester WITH =, period WITH &&) limited to pending and approved rows; never SELECT, then INSERT."
    why: "Two submits that both check first both insert; with the constraint the second fails with 23P01."
  - id: decide-once
    lens: data
    level: must
    text: "Approve, reject and cancel with one conditional `UPDATE … WHERE id = $1 AND status = 'pending' RETURNING`; zero rows means someone acted first, so return 409 with the current state."
    why: "Under Read Committed the second UPDATE waits, re-checks its WHERE on the new row and changes nothing."
  - id: no-self-approval
    lens: security
    level: must
    text: "On the server, refuse decisions by the requester and by anyone without the approve permission for the request's tenant and team; hiding buttons is only UX."
    why: "OWASP ASVS 5.0 (2.3.5) asks for multi-user approval of high-value flows; self-approval defeats it."
  - id: transition-log
    lens: data
    level: must
    text: "Append a history row (request, from, to, actor, reason, time) in the same transaction as every status change; the app role may insert and read it, never update or delete."
    why: "Overwriting decided_by on cancel loses who approved; a log keeps both."
  - id: cancel-window
    lens: data
    level: must
    text: "Let requesters cancel only pending requests, or approved ones before their start date, with that rule inside the UPDATE's WHERE and today taken in the business time zone."
  - id: derived-on-server
    lens: data
    level: should
    text: "Compute derived figures (working days, totals, remaining balance) on the server from stored dates, amounts and the holiday calendar; never trust a client-sent total."
    why: "Computing them on read keeps them right when the holiday calendar changes."
  - id: notify-in-transaction
    lens: ux
    level: must
    text: "Notify reviewers on submit and the requester on each decision by inserting notification or outbox rows in the same transaction; send email from a job after commit."
    why: "Sent before commit, a message can announce a decision that rolled back; written after, a crash loses it."
  - id: remind-escalate
    lens: ux
    level: should
    text: "From a scheduled job, remind reviewers about requests pending too long, escalate to a backup approver, and expire pending requests whose period has passed."
  - id: email-get-safe
    lens: security
    level: must
    text: "Make email action links open a page: GET only shows the request, and the decision needs a POST from that page that re-checks state and permission."
    why: "RFC 9110 lets automated clients follow safe (GET) links, so a GET that decides can fire without the reviewer."
  - id: link-tokens
    lens: security
    level: must
    text: "Make link tokens random, stored as a hash, bound to one request and reviewer, single-use and expiring; revoke them when the request is decided, cancelled or reassigned."
    why: "A signed URL with no stored row can't be revoked, and without an expiry it works forever."
  - id: step-rows
    lens: data
    level: should
    text: "For several levels, store one row per step (position, approver group, any-of or all-of, status) and advance each step with the same conditional update."
  - id: entitled-submitters
    lens: security
    level: should
    text: "For user submissions such as reviews, accept them only from entitled accounts (for example verified buyers) and enforce one per account and item with a unique constraint."
  - id: publish-from-rows
    lens: data
    level: should
    text: "Publish approved items from their own rows (a query, or a cache rebuilt from rows), never by read-modify-write of one shared document or file."
    why: "Two concurrent approvals that each rewrite the shared document drop one of them."

decisions:
  - id: approvers
    question: Who may approve a request? (Never the requester.)
    options:
      - { id: manager, label: "The requester's manager or team lead" }
      - { id: permission-holders, label: "Anyone with the approve permission for the request's team or tenant" }
      - { id: item-owner, label: "The owner of the item, for example a store owner moderating reviews" }
    default: permission-holders
  - id: levels
    question: How many approvals does a request need?
    options:
      - { id: single-level, label: "One approval" }
      - { id: sequential, label: "Several levels in order, for example manager then finance" }
      - { id: any-of-group, label: "Any one member of an approver group" }
      - { id: all-of-group, label: "Every member of a group" }
      - { id: cross-service, label: "Steps run across several services over weeks", points_to: workflow-engine }
    default: single-level
  - id: after-approval
    question: What can change after a request is approved?
    options:
      - { id: locked, label: "Nothing; changes need cancel and resubmit" }
      - { id: edit-reapproves, label: "Edits send it back to pending for re-approval", points_to: version-column }
      - { id: notes-only, label: "Only fields that don't affect the decision, such as notes or attachments" }
    default: locked
  - id: reversibility
    question: Is a decision final?
    options:
      - { id: final, label: "Yes; only the requester can cancel within the cancel window" }
      - { id: revocable, label: "Approvers can revoke before the start date, recorded as a new transition" }
      - { id: appealable, label: "The requester can appeal a rejection, which adds a new review step" }
    default: final
  - id: email-actions
    question: Can reviewers decide from an email?
    options:
      - { id: in-app-only, label: "No; the email links to the request in the app" }
      - { id: signed-in-page, label: "The link opens a decision page that needs the reviewer's session" }
      - { id: token-page, label: "A single-use, expiring link opens a decision page without sign-in" }
    default: in-app-only
  - id: reminders
    question: Who gets notified, and do stale requests escalate?
    options:
      - { id: notify-only, label: "Reviewers on submit, the requester on each decision; no reminders" }
      - { id: remind-and-escalate, label: "Also remind after an agreed time and escalate to a backup approver" }
    default: remind-and-escalate

options:
  - id: conditional-update
    name: Status column with conditional updates, constraints and a transition log
    best_fit_when:
      - People decide requests in this app, with one or a few levels
      - Only the status changes after submit
    avoid_when:
      - Several people edit a request's fields after submit
      - Steps span several services or wait weeks on timers
    tradeoffs:
      - You build reminders, escalation and history views yourself
      - The exclusion constraint needs btree_gist and a hand-written migration
  - id: version-column
    name: Optimistic locking with a version column
    best_fit_when:
      - Requests such as purchase orders are edited after submit and re-approved
    avoid_when:
      - Only the status changes; a status condition is simpler
    tradeoffs:
      - Every write sends the version it read, and the UI reloads on 409
      - Still needs the overlap constraint and the transition log
  - id: workflow-engine
    name: Workflow engine
    examples: [Temporal, Camunda, AWS Step Functions]
    best_fit_when:
      - Approvals span several services or run for weeks with timers
    avoid_when:
      - One app owns the request and its approvers
    tradeoffs:
      - Another system to run or pay for, with state outside Postgres
      - Reports and history need data synced back to Postgres
recommended: conditional-update

versions:
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "`EXCLUDE USING gist (requester_id WITH =, period WITH &&) WHERE (…)` needs the btree_gist extension for `=` on uuid or integer columns; it is trusted, so a user with CREATE on the database can add it."
      - "A conflicting insert raises 23P01 exclusion_violation, not 23505 unique_violation; map both to 409."
      - "18+ adds `UNIQUE (requester_id, period WITHOUT OVERLAPS)`, but UNIQUE takes no WHERE clause, so overlap limited to pending and approved rows still needs EXCLUDE."
    docs: https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-EXCLUSION
  - package: drizzle-orm
    range: ">=0.45.0 <1.0.0"
    notes:
      - "The schema API documents CHECK, unique and partial indexes but no exclusion constraints: add btree_gist and EXCLUDE in a custom migration (`drizzle-kit generate --custom`)."
      - "`.update(…).set(…).where(and(eq(t.id, id), eq(t.status, 'pending'))).returning()` returns an empty array when another reviewer decided first."
    docs: https://orm.drizzle.team/docs/kit-custom-migrations
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Rejected promises from async handlers reach the error handler; map 23P01 and 23505 to 409 there instead of a 500."
      - "`req.body` is undefined until a body parser runs: mount `express.urlencoded()` on the email-link decision POST."
    docs: https://expressjs.com/en/guide/error-handling.html

verify:
  - id: concurrent-decisions
    lens: data
    type: integration
    check: Two reviewers approving and rejecting the same pending request in parallel - exactly one succeeds, the other gets 409, and the history has one decision row.
  - id: double-submit
    lens: data
    type: integration
    check: Submitting the same overlapping request twice in parallel creates one request; the other gets 409 from the exclusion constraint.
  - id: overlap-by-status
    lens: data
    type: integration
    check: A request overlapping a rejected or cancelled one is accepted; one overlapping a pending or approved request of the same requester is refused.
  - id: self-approval-refused
    lens: security
    type: integration
    check: The requester, and a user without the approve permission for that team, get 403 when calling the decision endpoint directly, and no row changes.
  - id: cancel-window
    lens: data
    type: integration
    check: Cancelling an approved request on or after its start date (in the business time zone) fails; a cancel racing an approval ends in one consistent state with both attempts accounted for.
  - id: history-kept
    lens: data
    type: integration
    check: After approve then cancel, the history shows who approved and who cancelled, and the app role cannot update or delete history rows.
  - id: status-check
    lens: data
    type: integration
    check: Writing a status outside the allowed set fails with a check violation.
  - id: email-get-safe
    lens: security
    type: e2e
    check: Fetching an email action link with GET, as a link scanner would, changes nothing; the decision happens only after the POST from the page.
  - id: link-token-rules
    lens: security
    type: integration
    check: An expired, used, revoked or altered token, or one issued to another reviewer, is refused and changes nothing.
  - id: notify-with-decision
    lens: ux
    type: integration
    check: Each decision creates one notification for the requester in its transaction; a decision that rolls back creates none.
  - id: stale-reminder
    lens: ux
    type: integration
    check: A request pending past the reminder threshold triggers one reminder, and past the escalation threshold one escalation, however often the job runs.
  - id: submit-rules
    lens: data
    type: unit
    check: Requests that exceed the maximum span, backdate past the limit or contain no working day are refused with that rule's message.

sources:
  - { title: "OWASP ASVS 5.0, V2 Validation and Business Logic (2.3.3-2.3.5)", url: "https://github.com/OWASP/ASVS/blob/master/5.0/en/0x11-V2-Validation-and-Business-Logic.md" }
  - { title: OWASP Authorization Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html" }
  - { title: "OWASP Forgot Password Cheat Sheet (single-use, expiring URL tokens)", url: "https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html" }
  - { title: "RFC 9110, Section 9.2.1: Safe Methods", url: "https://www.rfc-editor.org/rfc/rfc9110#section-9.2.1" }
  - { title: "RFC 9110, Section 15.5.10: 409 Conflict", url: "https://www.rfc-editor.org/rfc/rfc9110#section-15.5.10" }
  - { title: PostgreSQL Constraints (exclusion constraints), url: "https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-EXCLUSION" }
  - { title: PostgreSQL Range Types (constraints on ranges), url: "https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT" }
  - { title: "PostgreSQL CREATE TABLE (EXCLUDE … WHERE, WITHOUT OVERLAPS)", url: "https://www.postgresql.org/docs/current/sql-createtable.html" }
  - { title: PostgreSQL btree_gist, url: "https://www.postgresql.org/docs/current/btree-gist.html" }
  - { title: PostgreSQL Transaction Isolation (Read Committed re-check), url: "https://www.postgresql.org/docs/current/transaction-iso.html" }
  - { title: PostgreSQL Error Codes, url: "https://www.postgresql.org/docs/current/errcodes-appendix.html" }
  - { title: PostgreSQL 18 release notes (temporal constraints), url: "https://www.postgresql.org/docs/release/18.0/" }
  - { title: Drizzle ORM Indexes and Constraints, url: "https://orm.drizzle.team/docs/indexes-constraints" }
  - { title: Drizzle Kit custom migrations, url: "https://orm.drizzle.team/docs/kit-custom-migrations" }
  - { title: Drizzle ORM Update (returning), url: "https://orm.drizzle.team/docs/update" }
  - { title: Drizzle ORM Transactions, url: "https://orm.drizzle.team/docs/transactions" }
  - { title: Express error handling, url: "https://expressjs.com/en/guide/error-handling.html" }
  - { title: "Express 5 API: Request (req.body)", url: "https://expressjs.com/en/5x/api/request" }
---

## Why this approach

An approval is a small state machine whose failures come from concurrency: two reviewers acting at once, a double submit, a cancel racing an approval. Postgres settles each race in one statement: a conditional UPDATE moves a request out of `pending` exactly once, an exclusion constraint refuses overlapping periods, and a CHECK keeps the status to known values. An append-only history keeps every transition, and notifications commit with the decision, so nothing is lost or announced early. Use a version column when requests are edited after submission, and a workflow engine only when approvals span services or wait weeks on timers.

## Lenses

### Security

Authorize each decision on the server: load the request by tenant and id (404 on a miss), require the approve permission for its team, and refuse the requester (403). ASVS 5.0 (2.3.5) asks for multi-user approval of high-value flows, so route a sole approver's own requests to a backup or the owner. Email links are a second way in. RFC 9110 lets automated clients follow any GET link, so the link only opens a page, and the decision is a POST from it. Store link tokens as hashes with request, reviewer, expires_at, used_at and revoked_at, so each works once and can be withdrawn, and send `Referrer-Policy: no-referrer` on that page. Never take `status`, `decided_by` or the approver from the request body. Record the real actor on every transition, including support staff acting for someone else.

### Performance & latency

A decision is one indexed UPDATE plus two inserts in one short transaction; keep email, PDFs and payment calls out of it.

```ts
await db.transaction(async (tx) => {
  const [row] = await tx.update(requests)
    .set({ status: 'approved', decidedBy: actor.id, decidedAt: new Date() })
    .where(and(eq(requests.tenantId, actor.tenantId), eq(requests.id, id),
      eq(requests.status, 'pending'), ne(requests.requesterId, actor.id)))
    .returning();
  if (!row) throw new HttpError(409, 'This request was already decided'); // rolls back
  await tx.insert(requestEvents).values({ requestId: id, fromStatus: 'pending',
    toStatus: 'approved', actorId: actor.id, reason });
  await tx.insert(notifications).values({ userId: row.requesterId,
    kind: 'request.approved', params: { requestId: id } });
});
```

Serve reviewer queues from a partial index on pending rows. The exclusion constraint checks overlap inside the insert, so no extra query is needed.

### UX flows

At submit, show the rule that failed ("ends more than 30 days after it starts") and the working days the request will use. Give reviewers a queue sorted by age, with the requester's overlapping requests beside each one. When a decision loses a race, say who decided and when instead of showing a generic error. Requesters see each step and its approver, can cancel while the rules allow, and read the reason for a rejection. Remind reviewers after an agreed time and escalate to a backup, so nothing waits silently. A moderation email opens a page with the item and Approve and Reject buttons, never an instant action.

### Data model

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE requests (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, requester_id uuid NOT NULL,
  start_date date NOT NULL, end_date date NOT NULL CHECK (end_date >= start_date),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid, decided_at timestamptz,
  EXCLUDE USING gist (tenant_id WITH =, requester_id WITH =,
    daterange(start_date, end_date, '[]') WITH &&) WHERE (status IN ('pending', 'approved'))
);
CREATE TABLE request_events (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES requests, from_status text, to_status text NOT NULL,
  actor_id uuid NOT NULL, reason text, at timestamptz NOT NULL DEFAULT now());
```

Store days as `date` and compute working days from them and a holidays table on read. A cancel changes only the status; `decided_by` stays, and the event row names the canceller. Several levels add `request_steps (request_id, position, approver_group, rule, status)`. Drizzle can't declare the exclusion constraint, so it lives in a custom migration.

### Cost

Costs are mostly storage: one small history row per transition, plus notification rows. Archive old history by year instead of deleting it, because disputes need it. Reminders and escalation are one scheduled query over the partial pending index. A workflow engine adds hosting or per-execution fees. A disputed approval that nobody can trace costs more support time than every history row.

## Common mistakes

- Mapping only 23505 to 409, so an exclusion violation (23P01) on a double submit surfaces as a 500.
- Keeping an approved status after the request is edited, so what was approved is not what happens.
- Treating the end date as inclusive in one check and exclusive in another (a bare `daterange(a, b)` is `[)`), so a one-day request overlaps nothing or blocks the next day.
- Notifying everyone who holds the approve permission instead of the assigned approvers, so reviewers learn to ignore the alerts.
- Deleting rejected or cancelled requests, which erases the record the next dispute needs.

## Notes for reviewers

- "Drizzle can't declare exclusion constraints" rests on the indexes-and-constraints docs listing none; not confirmed in drizzle-orm source.
- The EXCLUDE expression relies on `daterange(date, date, text)` being immutable, as index expressions must be; not run against a live database here.
- That mail link scanners fetch links comes from field experience; RFC 9110 only says automated clients may follow safe links.
- The PostgreSQL 18 note infers from the UNIQUE syntax (no WHERE) that a status-filtered overlap rule still needs EXCLUDE; the docs don't say so directly.
- `Referrer-Policy: no-referrer` is the OWASP Forgot Password Cheat Sheet's advice for reset pages, applied here by analogy.
