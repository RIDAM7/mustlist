---
id: scheduled-jobs/node-postgres
title: Scheduled jobs (cron) for a Node.js + Postgres app
topic: scheduled-jobs
stack: [node, express, postgres, typescript]
summary: >-
  Fire each schedule from one place (the queue's scheduler or a platform cron),
  claim each slot with a unique (job, slot) row so repeated or overlapping
  triggers do nothing, update records conditionally, compute slots in an IANA
  zone, and alert when a slot has no successful run.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [web-app, saas, api, marketplace, internal-tool]
  not_for: [sub-minute-timers, static-site-without-backend]
related:
  - background-jobs/nextjs-postgres
  - dates-and-timezones/express-postgres
  - graceful-shutdown/express
  - idempotency-keys/nextjs-postgres
  - transactional-email/nextjs-postgres
  - connection-pooling/nextjs-postgres

checklist:
  - id: single-trigger
    lens: data
    level: must
    text: "Fire each schedule from one source: the queue's scheduler, a platform cron or a locked in-app timer. Never run a bare `setInterval` or `setTimeout` chain in every web instance."
    why: Each instance runs its own unlocked timer, so N instances run the job N times, and every restart resets the timer.
  - id: claim-slot
    lens: data
    level: must
    text: "Claim each occurrence with an insert of (job name, slot) on a unique key (`ON CONFLICT … RETURNING`) and run only if a row comes back; never check-then-insert."
    why: Two runs that both 'find no row for today' both insert. Vercel and Kubernetes document that a scheduled run can be delivered twice.
  - id: conditional-updates
    lens: data
    level: must
    text: "Change each record with `UPDATE … WHERE id = $1 AND status = 'pending' RETURNING id` and act only on returned rows; never read a done flag early and write it at the end."
    why: Postgres re-checks the WHERE clause after a concurrent update, so overlapping runs can't both refund, and a record that changed meanwhile is left alone.
  - id: idempotent-side-effects
    lens: data
    level: must
    text: Pass an idempotency key built from the record id and slot to every external side effect (refunds, emails, webhooks).
    why: A run that crashes after the side effect but before saving repeats it on retry.
  - id: iana-zone
    lens: data
    level: must
    text: "Store an IANA zone (`Europe/Berlin`, never `+01:00`) with each schedule, compute slots with a zone-aware library, and store slots as `timestamptz`."
    why: Fixed offsets and server-local 'today' move by an hour at DST changes and change meaning when the host's TZ differs.
  - id: dst-days
    lens: data
    level: should
    text: Keep local slots out of the DST change window (often 01:00-03:00), or decide and test what runs on the day a time is skipped and the day it repeats.
    why: Croner 11 runs a skipped fixed time right after the gap and a repeated one once; node-cron also runs a repeated hour once.
  - id: overlap-policy
    lens: performance
    level: must
    text: Decide what happens when a run is still going at the next slot (skip and record it, or wait) and enforce it with a lease row or Postgres lock, not an in-memory flag.
    why: Vercel and Kubernetes CronJobs (concurrencyPolicy Allow by default) can start a second run during the first; memory flags don't span instances.
  - id: advisory-lock-client
    lens: performance
    level: must
    text: "Hold a session `pg_try_advisory_lock` on one client from `pool.connect()` for the whole run and unlock in `finally`; through a transaction pooler use a lease row instead."
    why: pool.query can send the lock and the unlock over different connections, and a transaction pooler reassigns sessions.
  - id: catch-up-policy
    lens: data
    level: must
    text: "Choose catch-up for slots missed while nothing ran (latest once, every slot, or skip) and implement it: pg-boss `missed`, a Graphile `fill` window, or a check of the run log on boot."
    why: pg-boss skips missed slots by default, Graphile Worker backfills only with fill, and Vercel neither retries nor replays a missed run.
  - id: run-log
    lens: performance
    level: must
    text: Record every run with slot, started_at, finished_at, status, attempt and error, and let a failed slot be retried under the same key.
  - id: missed-run-alert
    lens: performance
    level: must
    text: Alert when a slot has no successful run by its deadline (a dead-man's switch), not only when a run throws.
    why: A scheduler that never starts throws nothing, and console logs don't show a slot that never ran.
  - id: trigger-auth
    lens: security
    level: must
    text: "Authenticate trigger endpoints with a bearer secret compared in constant time (hash both values, then `timingSafeEqual`), and let the handler only enqueue."
    why: "`timingSafeEqual` throws when lengths differ; work done inside the request is cut off by HTTP and platform timeouts."
  - id: deterministic-job-id
    lens: data
    level: should
    text: "Enqueue with an id built from job name and slot (BullMQ `jobId`, Graphile `job_key`, pg-boss `singletonKey` with a matching policy), so a repeated trigger or a manual 'send now' adds nothing."
    why: Queue ids dedupe only while the earlier job is kept, so the slot claim stays the real guard.
  - id: bounded-batches
    lens: performance
    level: should
    text: Process large sweeps in committed pages with a time budget and resume from the last processed id, so one run never outlives its slot or the platform limit.

decisions:
  - id: trigger-source
    question: What can fire the schedule?
    options:
      - { id: queue-worker, label: "A long-running queue worker we already run or can add", points_to: queue-scheduler }
      - { id: platform-cron, label: "A platform cron (Render, Railway, Vercel, Kubernetes CronJob) calling an endpoint or command", points_to: platform-cron-enqueue }
      - { id: app-process-only, label: "Only the app's own long-running process, with no queue", points_to: in-app-locked }
  - id: slot-zone
    question: Which time zone defines a slot?
    options:
      - { id: utc, label: "UTC (cleanups, expiries, system jobs)" }
      - { id: business-zone, label: "One business time zone, stored as an IANA name" }
      - { id: per-user-zone, label: "Each user's or tenant's own zone, for example a digest at 08:00 local" }
    default: utc
  - id: catch-up
    question: If nothing ran at a slot (outage or deploy), what should happen when the app is back?
    options:
      - { id: latest-once, label: "Run once for the most recent missed slot" }
      - { id: every-slot, label: "Run every missed slot (per-day reports, billing periods)" }
      - { id: skip-missed, label: "Skip; the next slot covers it (cleanups, cache refresh)" }
    default: latest-once
  - id: overlap
    question: What if a run is still going when the next slot comes?
    options:
      - { id: skip-new, label: "Skip the new slot and record it as skipped" }
      - { id: wait-for-previous, label: "Start it as soon as the previous run finishes" }
      - { id: run-parallel, label: "Run both; the work is partitioned and every step is idempotent" }
    default: skip-new
  - id: alerting
    question: How will you learn that a slot was missed or failed?
    options:
      - { id: heartbeat-monitor, label: "An external heartbeat monitor that alerts when a run's ping doesn't arrive" }
      - { id: run-log-query, label: "A monitor that queries the run log for slots without a successful run" }
    default: heartbeat-monitor

options:
  - id: queue-scheduler
    name: Scheduler built into your job queue
    examples: [pg-boss schedule(), Graphile Worker crontab, BullMQ job schedulers]
    best_fit_when:
      - You already run a queue worker next to the app
      - You want one job per slot across instances, retries and a failed state without extra code
      - Slots follow an IANA time zone (pg-boss and BullMQ take a `tz`)
    avoid_when:
      - Nothing long-running can be hosted
    tradeoffs:
      - Graphile Worker crontab is UTC only
      - Catch-up differs by library; pg-boss skips missed slots by default
      - Schedules live in queue tables, so upsert them from code on boot
  - id: platform-cron-enqueue
    name: Platform cron that only enqueues
    examples: [Render Cron Jobs, Railway cron, Vercel Cron Jobs, Kubernetes CronJob]
    best_fit_when:
      - The host offers cron and you want schedules outside app code
      - A worker already consumes a queue
    avoid_when:
      - Schedules change at runtime or differ per user
      - You need runs more often than the plan allows (Railway every 5 minutes, Vercel Hobby daily)
    tradeoffs:
      - Render, Railway and Vercel Cron Jobs use UTC, so local-time slots need conversion
      - Delivery can be missed or doubled (Vercel, Kubernetes), so the slot claim is still needed
      - Render delays and Railway skips a run while the last is active; Vercel and Kubernetes allow overlap
  - id: in-app-locked
    name: In-process timer guarded by a Postgres claim
    examples: [croner, node-cron]
    best_fit_when:
      - One long-running service with a few system jobs and no queue
    avoid_when:
      - Hosts that sleep or scale to zero, so no process is up at the slot
      - Work that needs retries and a failed state
    tradeoffs:
      - Every instance wakes at each slot and all but one find it claimed
      - You build catch-up, retries and alerting yourself
recommended: queue-scheduler

versions:
  - package: pg-boss
    range: ">=12.0.0 <13.0.0"
    notes:
      - "`schedule(name, cron, data, { tz, key })` throws until `createQueue(name)` has run; `tz` defaults to UTC, and a schedule sends at most one job per minute across instances."
      - "Missed slots are skipped by default; since 12.31, `missed: 'once'` sends one job for the latest missed slot."
    docs: https://pgboss.io/api/scheduling
    context7: https://context7.com/timgit/pg-boss
  - package: graphile-worker
    range: ">=0.18.0 <0.19.0"
    notes:
      - "Crontab times are UTC only. Without `?fill=`, missed slots are dropped; with it, every missed slot in the window runs."
      - "Give each crontab entry a stable `id`; changing it can run a slot twice."
    docs: https://worker.graphile.org/docs/cron
    context7: https://context7.com/graphile/worker
  - package: bullmq
    range: ">=6.0.0 <7.0.0"
    notes:
      - "Repeatable jobs (`add(…, { repeat })`, `removeRepeatable`) and `repeat.utc` are removed; call `upsertJobScheduler(id, { pattern, tz }, template)` on boot."
      - "Scheduler jobs get generated ids, so a custom `jobId` can't dedupe them; claim the slot in the handler."
    docs: https://docs.bullmq.io/guide/job-schedulers
  - package: croner
    range: ">=11.0.0 <12.0.0"
    notes:
      - "With `timezone`, a fixed time in a DST gap runs right after the gap (10.x ran it as late as the gap was long); `utcOffset` ignores DST."
      - "`protect: true` skips overlapping triggers in one process only; it is not a lock across instances."
    docs: https://croner.56k.guru/
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "Take and release a session advisory lock on one client from `pool.connect()`; `pool.query` may use a different connection for each call."
    docs: https://node-postgres.com/apis/pool

verify:
  - id: three-instances-once
    lens: data
    type: integration
    check: With three instances running the scheduler, one slot produces one run-log row and one side effect per record.
  - id: duplicate-trigger
    lens: data
    type: integration
    check: Firing the trigger twice for the same slot, both concurrently and one after the other, enqueues one job and sends one email per user.
  - id: overlap-policy-holds
    lens: performance
    type: integration
    check: A run still going at the next slot leads to the chosen overlap behaviour (skipped and recorded, or started after it), never two concurrent runs.
  - id: concurrent-record-change
    lens: data
    type: integration
    check: Two runs processing the same expired record make one refund call and one status change, and a record that becomes paid mid-run is not cancelled.
  - id: dst-transitions
    lens: data
    type: unit
    check: A daily 02:30 Europe/Berlin schedule yields exactly one slot on each local date across the spring-forward and fall-back days, at the documented times.
  - id: host-tz-independent
    lens: data
    type: unit
    check: Slot computation returns the same UTC instants with the process TZ set to UTC and to Asia/Kolkata.
  - id: catch-up-after-outage
    lens: data
    type: integration
    check: After all workers are stopped across two slots and restarted, the catch-up policy runs exactly what it promises (latest once, every slot, or none).
  - id: failed-slot-retry
    lens: performance
    type: integration
    check: A run that throws is logged as failed with its error, is retried for the same slot, and repeats no side effect that completed before the failure.
  - id: trigger-rejects-bad-secret
    lens: security
    type: integration
    check: A trigger request with no secret, a wrong secret or a secret of a different length gets 401, enqueues nothing and raises no exception.
  - id: missed-slot-alert
    lens: performance
    type: manual
    check: Disabling the scheduler raises the missed-run alert within the slot's deadline.

sources:
  - { title: "pg-boss: Scheduling (tz, key, missed, cron monitor)", url: "https://pgboss.io/api/scheduling" }
  - { title: "Graphile Worker: Recurring tasks (crontab, fill, identifiers)", url: "https://worker.graphile.org/docs/cron" }
  - { title: "BullMQ: Job Schedulers", url: "https://docs.bullmq.io/guide/job-schedulers" }
  - { title: "BullMQ: Migrate from v5 to v6 (repeatable jobs removed)", url: "https://docs.bullmq.io/guide/migrations/migrate-from-v5-to-v6" }
  - { title: "BullMQ: Job ids (custom ids and duplicates)", url: "https://docs.bullmq.io/guide/jobs/job-ids" }
  - { title: "Croner README (timezone, protect, DST handling)", url: "https://github.com/Hexagon/croner" }
  - { title: "Croner changelog (11.0.0 DST changes)", url: "https://github.com/Hexagon/croner/blob/master/CHANGELOG.md" }
  - { title: "node-cron README (noOverlap, timezones and DST)", url: "https://github.com/node-cron/node-cron" }
  - { title: "Vercel: Managing Cron Jobs (delivery, duplicates, concurrency)", url: "https://vercel.com/docs/cron-jobs/manage-cron-jobs" }
  - { title: "Render: Cron jobs", url: "https://render.com/docs/cronjobs" }
  - { title: "Railway: Cron jobs", url: "https://docs.railway.com/reference/cron-jobs" }
  - { title: "Kubernetes: CronJob (concurrency, missed schedules, time zones)", url: "https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/" }
  - { title: "PostgreSQL: INSERT (ON CONFLICT, RETURNING)", url: "https://www.postgresql.org/docs/current/sql-insert.html" }
  - { title: "PostgreSQL: Transaction isolation (Read Committed re-check)", url: "https://www.postgresql.org/docs/current/transaction-iso.html" }
  - { title: "PostgreSQL: Explicit locking (advisory locks)", url: "https://www.postgresql.org/docs/current/explicit-locking.html" }
  - { title: "PostgreSQL: Advisory lock functions", url: "https://www.postgresql.org/docs/current/functions-admin.html" }
  - { title: "PostgreSQL: Date/time types (time zones)", url: "https://www.postgresql.org/docs/current/datatype-datetime.html" }
  - { title: "node-postgres: Pool", url: "https://node-postgres.com/apis/pool" }
  - { title: "Node.js: crypto.timingSafeEqual", url: "https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b" }
---

## Why this approach

A schedule must produce one run per slot however many instances are up, however often the trigger fires, and whether or not the host was down at that moment. The queue you already run dedupes slots across instances, retries failures and keeps a failed state: pg-boss or Graphile Worker on the same Postgres, or BullMQ, as in the background-jobs card. No scheduler is a correctness boundary on its own, so also claim each slot in a run log with a unique key and make every record change conditional. Use a platform cron that only enqueues when the host offers one and schedules are fixed, and an in-process timer with a Postgres claim only for a single long-running service without a queue.

## Lenses

### Security

A trigger endpoint is a public URL that starts work. Require `Authorization: Bearer` with a long random secret, hash the header and the expected value with SHA-256, and compare the digests with `timingSafeEqual`, which throws on inputs of different lengths. Return 401 with no detail and never log the header. Derive the slot from the server clock (the latest scheduled time at or before now), not from the request, and only enqueue. Put manual "run now" actions behind admin authorization and record who ran them. Jobs carry ids, not personal data or tokens; reload each record and re-check its state before acting.

### Performance & latency

Sweep in pages of a few hundred rows that commit as they go, and stop at a time budget below the platform limit (Render stops a cron run after 12 hours; Vercel at the function's max duration). Claim per record with a conditional update, so the next run resumes where a failed one stopped. Index what the sweep selects, such as a partial index on `next_run_at` for pending rows. Spread per-user slots, such as 08:00 in every zone, over workers instead of one giant run.

### UX flows

Users read "08:00" as their own wall clock: store their IANA zone, show the next run in it, and recompute `next_run_at` after each run and whenever the zone changes. A duplicate digest or reminder is the most visible failure, so key each send by user and local date. Give admins a "run now" that goes through the same claim with a manual slot key, and a page of recent runs with status and errors. Retry a failed run for its own slot instead of waiting for tomorrow.

### Data model

```sql
CREATE TABLE job_runs (
  job_name text NOT NULL,
  slot timestamptz NOT NULL,           -- scheduled instant, UTC
  status text NOT NULL DEFAULT 'running',
  attempt int NOT NULL DEFAULT 1,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz, error text,
  PRIMARY KEY (job_name, slot)
);
-- A row comes back for exactly one caller: new, failed, or crashed past its lease.
INSERT INTO job_runs (job_name, slot) VALUES ($1, $2)
ON CONFLICT (job_name, slot) DO UPDATE
  SET status = 'running', attempt = job_runs.attempt + 1, started_at = now()
  WHERE job_runs.status = 'failed' OR (job_runs.status = 'running' AND job_runs.started_at < now() - interval '1 hour')
RETURNING attempt;
```

Keep the lease interval above your longest run, and set `status` to `done` or `failed` with the error when the run ends. Per-user schedules keep an IANA `timezone` and `next_run_at timestamptz`; a frequent UTC tick claims due rows with a conditional update that also sets the next `next_run_at`.

### Cost

A queue's scheduler reuses the worker you already pay for. A platform cron that starts a container bills each run, so keep runs short and let workers do the heavy part. A per-minute tick for per-user schedules costs one indexed query when nothing is due. Prune the run log and completed queue jobs on their own schedule. Vercel Hobby runs Cron Jobs at most once a day.

## Common mistakes

- Saving the whole record at the end of a run (an ORM `save()` without a status condition), which overwrites a cancellation or payment that landed while the run was going.
- Parsing `toLocaleString()` output to do time-zone math, or hard-coding an offset such as `+05:30` that holds only until users in other zones arrive.
- Mixing `new Date('2026-03-29')` (UTC midnight) with `new Date(2026, 2, 29)` (host-local midnight) when building "today".
- Treating a platform's no-overlap rule as dedupe: Render and Railway prevent overlap, but a manual run, a retry or a doubled trigger still repeats a slot.
- Baking a system crontab into the app image, so every replica runs it.
- Wrapping a whole sweep in one transaction, so a crash at the end rolls back every record and blocks other writers meanwhile.

## Notes for reviewers

- pg-boss `missed` first appears in the 12.31.0 type definitions; no release note was found to confirm the version.
- BullMQ docs don't say which zone a pattern without `tz` uses; the card only says to always pass `tz`.
- Graphile Worker `fill` applies only to tasks the worker already knew about; not stated in the card.
- "01:00-03:00" is a rule of thumb: some zones change at midnight or at other hours.
- Render's docs don't say whether a cron run missed during an outage is replayed.
