---
id: in-app-notifications/express-postgres
title: In-app notifications (the bell) for an Express + Postgres app
topic: in-app-notifications
stack: [express, postgres, drizzle, typescript]
summary: >-
  Insert one row per recipient (kind plus ids, not rendered text) in the
  change's transaction, skipping the actor and duplicates. Serve a keyset page
  and a capped unread count from indexes, poll every 30-60 s, render at read
  time, and fan out broadcasts on read.
status: verified
card_version: 1.0.0
last_verified: 2026-12-05
review_level: seed
authors: [RIDAM7]
reviewers: [RIDAM7]
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [saas, b2b-saas, web-app, marketplace, internal-tool, community-app]
  not_for: [chat-or-messaging-products, marketing-campaign-email]
related:
  - approval-workflow/express-postgres
  - transactional-email/nextjs-postgres
  - background-jobs/nextjs-postgres
  - scheduled-jobs/node-postgres
  - multi-tenancy/express-postgres
  - roles-permissions/express-postgres

checklist:
  - id: write-with-change
    lens: data
    level: must
    text: "Insert notification rows in the same transaction as the change that causes them (or one outbox row for a large fan-out), never as a separate write after commit."
    why: "A crash between the commit and a later write loses the notification with nothing left to retry."
  - id: never-fail-action
    lens: ux
    level: must
    text: "Keep that insert to plain rows (no rendering, email or push calls) and send email or push from a job after commit, so a notification problem never fails the user's action."
  - id: recipient-set
    lens: data
    level: must
    text: "Build recipients as a set: dedupe users reached through several roles, drop the actor and anyone without access to the target, and notify only when something really changed."
  - id: kind-and-params
    lens: data
    level: must
    text: "Store a `kind` from a catalogue in code (enforced by a CHECK) and `params` jsonb holding ids; render title and body at read time in the reader's language with current names."
    why: "Rendered English can't be translated and goes stale after a rename."
  - id: scope-by-user
    lens: security
    level: must
    text: "Filter every list, mark-read and delete by the session's user_id (and tenant) in the same statement; ids that aren't the user's return 404."
    why: "A lookup by notification id alone lets anyone read or clear other users' notifications (IDOR)."
  - id: render-checks-access
    lens: security
    level: must
    text: "When rendering, re-check that the reader can still see the target, show a generic line when not, and build links from target type and id with your own routes."
    why: "Old notifications otherwise leak titles after access is removed, and stored URLs can carry javascript: or off-site links."
  - id: list-indexes
    lens: performance
    level: must
    text: "Index (user_id, created_at DESC, id DESC) for the list and add a partial index on (user_id) WHERE read_at IS NULL for the unread count."
  - id: keyset-paging
    lens: performance
    level: must
    text: "Return the newest 20-50 with keyset paging on (created_at, id) instead of OFFSET, and count unread rows only up to a cap (such as 99+)."
    why: "Postgres computes every row an OFFSET skips, and an uncapped count reads every unread row."
  - id: mark-read
    lens: ux
    level: must
    text: "Mark read with `SET read_at = COALESCE(read_at, now())` scoped by user and ids; mark all read only up to the newest notification the user was shown."
    why: "COALESCE keeps the first read time and lets the row count tell 404 from already read; the cut-off keeps later arrivals unread."
  - id: set-based-fan-out
    lens: performance
    level: must
    text: "Fan out with one INSERT … SELECT from memberships or subscriptions, never a loop of inserts or a VALUES list with a bind parameter per value."
    why: "A statement takes at most 65,535 bind parameters, and loading every user id into Node grows with the user count."
  - id: idempotent-fan-out
    lens: data
    level: should
    text: "Give each event an id, make (event_id, user_id) unique and insert with ON CONFLICT DO NOTHING, so a retried job or outbox relay never notifies twice."
  - id: broadcast-on-read
    lens: cost
    level: should
    text: "Store app-wide or tenant-wide announcements once and merge them into each user's list on read, with a per-user read row, instead of one row per user."
  - id: polite-polling
    lens: cost
    level: should
    text: "Poll the count every 30-60 s (a common default) with jitter and only while the tab is visible, refetch on focus, and answer unchanged polls with 304 through an ETag."
  - id: retention
    lens: data
    level: must
    text: "Delete notifications past the retention period in batches from a scheduled job, or drop monthly partitions at high volume, and document the period."
  - id: preferences
    lens: ux
    level: should
    text: "Let users mute kinds or threads per channel, apply preferences when building recipients, and always deliver security notices."

decisions:
  - id: fan-out
    question: Do some events go to everyone in a tenant or the whole app, such as announcements or maintenance notices?
    options:
      - { id: targeted-only, label: "No: every event names its recipients (fan out on write)" }
      - { id: broadcasts-too, label: "Yes: store broadcasts once and fan them out on read" }
    default: targeted-only
  - id: freshness
    question: How soon must a new notification appear?
    options:
      - { id: within-a-minute, label: "Within about a minute (poll every 30-60 s)", points_to: rows-polling }
      - { id: within-seconds, label: "Within seconds (Server-Sent Events or WebSocket)", points_to: rows-realtime }
    default: within-a-minute
  - id: recipients
    question: Which events notify whom?
    options:
      - { id: direct-only, label: "Only people the event is about: assignee, owner, requester, mentioned users" }
      - { id: watchers, label: "Also users who follow or watch the record (store subscriptions)" }
      - { id: team-wide, label: "Whole teams for some kinds (treat them as broadcasts)" }
    default: direct-only
  - id: retention
    question: How long are notifications kept?
    options:
      - { id: read-90-days, label: "Delete read ones after 90 days and unread ones after a year" }
      - { id: activity-history, label: "Keep them as a long activity history (partition by month)" }
    default: read-90-days
  - id: channels
    question: Besides the bell, which channels can a notification use, and can users choose per kind?
    options:
      - { id: bell-only, label: "Bell only" }
      - { id: bell-and-email, label: "Bell, plus email for chosen kinds still unread after a delay" }
      - { id: many-channels, label: "Push, SMS or chat apps too, with a preference centre", points_to: hosted-service }
    default: bell-only

options:
  - id: rows-polling
    name: Per-recipient rows in Postgres, polled by the client
    best_fit_when:
      - Notifications follow changes the app already writes to Postgres
      - A delay of up to a minute is fine
    avoid_when:
      - Users expect updates within seconds, as in chat or live collaboration
    tradeoffs:
      - One count query per open tab per interval
      - You build preferences, email fallback and retention yourself
  - id: rows-realtime
    name: Same rows, pushed over Server-Sent Events or WebSocket
    examples: [Server-Sent Events, Socket.IO, ws]
    best_fit_when:
      - Updates must appear within seconds
      - Long-running Node processes can hold open connections
    avoid_when:
      - Serverless hosting that caps request duration
      - Only a transaction-mode pooler reaches the database, so LISTEN is unavailable
    tradeoffs:
      - One open connection per tab; over HTTP/1.1 browsers allow 6 per domain
      - Instances need a wake-up signal (LISTEN/NOTIFY or Redis) and a refetch on reconnect
  - id: hosted-service
    name: Hosted notification service
    examples: [Knock, Novu, Courier, MagicBell]
    best_fit_when:
      - Many channels (push, SMS, chat apps) with digests and a preference centre
    avoid_when:
      - Notification content must stay in your database for privacy or residency
    tradeoffs:
      - Priced per notification or per active user
      - Still needs an outbox so events reach it only after your commit
recommended: rows-polling

versions:
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "NOTIFY inside a transaction is delivered only after commit, and payloads must be under 8000 bytes: send a user id and let the stream refetch."
      - "LISTEN needs a session-mode connection; PgBouncer's transaction pooling never supports it."
      - "The Bind message counts parameters in 16 bits, so a multi-row VALUES fan-out fails past 65,535 values; use INSERT … SELECT."
    docs: https://www.postgresql.org/docs/current/sql-notify.html
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "LISTEN on a dedicated `new Client()`, not `pool.query('LISTEN …')`: the pool releases that client after the query and drops idle ones after 10 s by default."
      - "Handle the listener's `error` and `end` events: reconnect, LISTEN again, and tell open streams to refetch, since NOTIFYs sent meanwhile are missed."
    docs: https://node-postgres.com/apis/client
  - package: drizzle-orm
    range: ">=0.45.0 <1.0.0"
    notes:
      - "Insert notifications through `tx` inside `db.transaction()`; a call on `db` takes another pooled connection outside the transaction."
      - "A nested `tx.transaction()` is a savepoint: catch its error to drop an optional insert without aborting the action's transaction."
      - "`db.insert(t).select(qb)` builds INSERT … SELECT, and `.onConflictDoNothing({ target: [t.eventId, t.userId] })` skips duplicates."
    docs: https://orm.drizzle.team/docs/transactions
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "`res.json` adds a weak ETag (setting `etag`) and answers a matching If-None-Match with 304; add `Cache-Control: private, no-cache`."
      - "For SSE, write `text/event-stream` with `res.write`, stop on `req.on('close')`, and call `res.flush()` after each event when the compression middleware runs."
    docs: https://expressjs.com/en/5x/api/application

verify:
  - id: rollback-no-row
    lens: data
    type: integration
    check: When the change that triggers a notification rolls back, no notification exists; when it commits, the notification exists even if the process is killed right after commit.
  - id: email-failure-isolated
    lens: ux
    type: integration
    check: With the email provider failing, the action still succeeds, the bell shows the notification, and the job retries the email.
  - id: recipient-dedupe
    lens: data
    type: unit
    check: An event reaching one user as assignee and as watcher creates one notification; the actor gets none; saving a record without changes creates none.
  - id: other-user-404
    lens: security
    type: integration
    check: Reading, marking read or deleting another user's notification id returns 404 and changes no row.
  - id: lost-access-hidden
    lens: security
    type: integration
    check: After a user is removed from a project, their older notifications about it render without the project's titles or links.
  - id: index-plans
    lens: performance
    type: integration
    check: With 100,000 notifications for one user, EXPLAIN shows index scans and no sequential scan for the first page, the next page and the capped unread count.
  - id: keyset-stable
    lens: performance
    type: integration
    check: Loading page two while new notifications arrive returns no duplicates and skips none.
  - id: mark-all-cutoff
    lens: ux
    type: integration
    check: A notification created after the list was loaded stays unread after "mark all read"; marking an already read id succeeds and keeps its first read time.
  - id: fan-out-once
    lens: data
    type: integration
    check: Running the fan-out job twice for the same event leaves exactly one row per recipient.
  - id: broadcast-one-row
    lens: cost
    type: integration
    check: A tenant-wide announcement to 10,000 members writes one announcement row, and each member sees it once and can mark it read.
  - id: render-current
    lens: data
    type: unit
    check: Renaming a project changes the text of its existing notifications, and rendering in another locale uses that locale's strings.
  - id: poll-304
    lens: cost
    type: integration
    check: A repeated poll with the returned ETag and no new notifications gets 304 with no body.

sources:
  - { title: OWASP Insecure Direct Object Reference Prevention Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html" }
  - { title: PostgreSQL NOTIFY, url: "https://www.postgresql.org/docs/current/sql-notify.html" }
  - { title: "PostgreSQL LISTEN (only sessions currently listening are notified; registrations end with the session)", url: "https://www.postgresql.org/docs/current/sql-listen.html" }
  - { title: PostgreSQL LIMIT and OFFSET, url: "https://www.postgresql.org/docs/current/queries-limit.html" }
  - { title: PostgreSQL Row Constructor Comparison, url: "https://www.postgresql.org/docs/current/functions-comparisons.html" }
  - { title: PostgreSQL Partial Indexes, url: "https://www.postgresql.org/docs/current/indexes-partial.html" }
  - { title: PostgreSQL Table Partitioning (dropping partitions vs bulk DELETE), url: "https://www.postgresql.org/docs/current/ddl-partitioning.html" }
  - { title: PostgreSQL Enumerated Types (values can't be removed), url: "https://www.postgresql.org/docs/current/datatype-enum.html" }
  - { title: PostgreSQL Message Formats (Bind parameter count), url: "https://www.postgresql.org/docs/current/protocol-message-formats.html" }
  - { title: "PostgreSQL 18.7 source: pq_getmsgint reads Int16 fields as unsigned (65,535 max)", url: "https://github.com/postgres/postgres/blob/REL_18_7/src/backend/libpq/pqformat.c" }
  - { title: PostgreSQL Transactions tutorial (ROLLBACK TO after an error), url: "https://www.postgresql.org/docs/current/tutorial-transactions.html" }
  - { title: PgBouncer features (LISTEN in transaction pooling), url: "https://www.pgbouncer.org/features.html" }
  - { title: "node-postgres: Client (notification, error and end events)", url: "https://node-postgres.com/apis/client" }
  - { title: "node-postgres: Pool", url: "https://node-postgres.com/apis/pool" }
  - { title: Drizzle ORM Transactions (nested savepoints), url: "https://orm.drizzle.team/docs/transactions" }
  - { title: "drizzle-orm 0.45.4 source: node-postgres transactions run on one client from pool.connect()", url: "https://github.com/drizzle-team/drizzle-orm/blob/0.45.4/drizzle-orm/src/node-postgres/session.ts" }
  - { title: "Drizzle ORM Insert (onConflictDoNothing, insert … select)", url: "https://orm.drizzle.team/docs/insert" }
  - { title: "Express 5 API: Application settings (etag)", url: "https://expressjs.com/en/5x/api/application" }
  - { title: "Express 5 API: Response (res.send freshness)", url: "https://expressjs.com/en/5x/api/response" }
  - { title: "Express 5.3.0 source: res.send sets the ETag and answers fresh requests with 304", url: "https://github.com/expressjs/express/blob/v5.3.0/lib/response.js" }
  - { title: Express compression middleware (Server-Sent Events), url: "https://expressjs.com/en/resources/middleware/compression.html" }
  - { title: "RFC 9111, Section 5.2.2: Cache-Control response directives", url: "https://www.rfc-editor.org/rfc/rfc9111#section-5.2.2" }
  - { title: MDN EventSource (connection limit), url: "https://developer.mozilla.org/en-US/docs/Web/API/EventSource" }
  - { title: MDN Using server-sent events, url: "https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events" }
  - { title: MDN Page Visibility API, url: "https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API" }
  - { title: MDN aria-live, url: "https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-live" }
---

## Why this approach

A notification is a side effect of a change, so it commits with it: one row per recipient, inserted in the change's transaction, is never lost by a crash and never announces a change that rolled back. Rows hold a kind and ids, not text, so they render in the reader's language with current names and current access. Two indexes keep the bell's queries cheap, and polling, by default every 30 to 60 seconds, suits apps where a minute's delay is fine. Push over Server-Sent Events when seconds matter, fan out broadcasts on read, and use a hosted service when you need many channels and a preference centre.

## Lenses

### Security

Every query filters by the session's user (and tenant) in the same statement, so a guessed id gets 404. Render at read time and re-check access to the target: a user removed from a project should no longer see its titles in old notifications. Params hold ids, never personal data or tokens, and render as text, never HTML. Build links from target type and id with your own routes; a stored URL could carry `javascript:` or an off-site redirect. Send `Cache-Control: private, no-cache`, so no shared cache stores one user's list while the browser can still revalidate with the ETag. Email and push copies leave your app and show on lock screens, so give them less detail than the bell.

### Performance & latency

The bell needs two queries, both served by indexes:

```sql
-- Next page: pass the last row's (created_at, id); omit that filter for page one
SELECT id, kind, params, read_at, created_at FROM notifications
WHERE user_id = $1 AND (created_at, id) < ($2, $3)
ORDER BY created_at DESC, id DESC LIMIT 30;

-- Unread badge, capped so it never reads more than 100 rows
SELECT count(*) FROM (SELECT 1 FROM notifications
  WHERE user_id = $1 AND read_at IS NULL LIMIT 100) AS capped;
```

Fan-out is one INSERT … SELECT from memberships or subscriptions, so a team of 5,000 costs one statement. Render a page with one query per target type, not one per notification. With SSE, NOTIFY the user id after commit and let the stream refetch.

### UX flows

Show the unread count on the bell (99+ above the cap), give it an accessible name such as "Notifications, 3 unread", and announce new arrivals through a polite live region instead of moving focus. Opening the panel shows the newest page; clicking an item marks it read and opens its target, or says the target is gone. Offer "mark all as read" for what was shown, an empty state and "load more". Poll only while the tab is visible and refetch on focus, so a returning user sees a fresh count at once. Group bursts on one target ("5 new comments on Invoice 1042"). Let users mute a kind or a thread from the item's menu, and email only kinds they chose, when still unread after a delay.

### Data model

```sql
CREATE TABLE notifications (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id  uuid NOT NULL,
  user_id    uuid NOT NULL,
  event_id   uuid NOT NULL,   -- one per change; dedupes a retried fan-out
  kind       text NOT NULL CHECK (kind IN ('comment.created', 'request.approved')),
  params     jsonb NOT NULL,  -- ids only, such as {"requestId": "..."}
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, user_id)
);
CREATE INDEX ON notifications (user_id, created_at DESC, id DESC);
CREATE INDEX ON notifications (user_id) WHERE read_at IS NULL;
```

Keep the kind list in code and regenerate the CHECK in a migration when it changes; Postgres enum values can't be removed. Broadcasts live in `announcements` plus `announcement_reads (announcement_id, user_id)`, merged into the list on read. Preferences are rows of (user_id, kind, channel, enabled). Retention deletes in batches by `created_at`; at high volume, partition by month and drop old partitions, which Postgres documents as far faster than a bulk DELETE.

### Cost

Each open tab polls once per interval: 10,000 tabs polling every 60 seconds is about 170 count queries a second, each an index lookup. Pausing hidden tabs and answering 304 cut database work and bandwidth. Storage is one row per recipient per event, so fan-out on read keeps a broadcast from multiplying rows by the user count, and retention keeps the hot indexes in memory. SSE trades polls for one open connection per tab, which matters on hosts that bill connection time or cap connections.

## Common mistakes

- Catching a failed notification insert without a savepoint: the transaction is already aborted, so the main write fails anyway.
- Counting unread rows on the client from the loaded page, so the badge never shows more than the page size.
- Polling on a fixed timer with no backoff, so an outage turns every open tab into a retry storm.
- One notification per comment in a busy thread, so users mute the whole kind.
- Treating notifications as the audit log; retention and users delete them.
