---
id: db-migrations/node-postgres
title: Versioned schema migrations for a Node.js + Postgres app
topic: db-migrations
stack: [node, postgres, typescript]
summary: >-
  Commit versioned SQL migrations and apply them once per release from a
  pre-deploy step under an advisory lock, inside transactions with a short
  lock_timeout. Change schemas in expand, backfill and contract steps so the old
  and new code both keep working.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, data]
applies_when:
  app_types: [web-app, saas, api, worker]
  not_for: [app-without-a-relational-database, prototype-with-throwaway-data]
related:
  - connection-pooling/nextjs-postgres
  - multi-tenancy/express-postgres
  - scheduled-jobs/node-postgres
  - graceful-shutdown/express
  - background-jobs/nextjs-postgres

checklist:
  - id: committed-migrations
    lens: data
    level: must
    text: Commit every schema change as a versioned migration file, reviewed as SQL, and change production only through those files.
    why: Push commands keep no history, so each environment drifts to whatever ran last.
  - id: no-push-in-production
    lens: data
    level: must
    text: "Never run push or dev commands against production (`drizzle-kit push`, `prisma db push`, `prisma migrate dev`); production runs only the deploy or migrate command."
    why: "Prisma documents db push as a prototyping tool with no history, and migrate dev can prompt to reset the database."
  - id: once-per-release
    lens: data
    level: must
    text: Apply migrations once per release from a pre-deploy or release step, or a one-off job, that fails the deploy on error before new code starts; never from every container's start command.
    why: Heroku and Render run that step before the new release starts and keep the current release serving when it fails.
  - id: advisory-lock
    lens: data
    level: must
    text: Hold a Postgres advisory lock for the whole run, so a second runner waits or fails instead of applying the same files.
    why: Prisma Migrate and node-pg-migrate take one; drizzle-kit migrate and most hand-written runners don't.
  - id: direct-connection
    lens: security
    level: must
    text: Run migrations over a direct (unpooled) connection as a migration role that owns the schema; the app's runtime role gets no DDL rights.
    why: A session advisory lock doesn't survive a transaction pooler, and a leaked app connection then can't drop tables.
  - id: ordered-names
    lens: data
    level: must
    text: Name files with a zero-padded or timestamp prefix so text order equals apply order, and fail CI when a new file sorts before one that is already applied.
    why: Unpadded names sort 10 before 9, and drizzle-kit 0.x silently skips a file older than the last applied one.
  - id: immutable-applied
    lens: data
    level: must
    text: Never edit an applied migration; fix forward with a new file. Store a checksum per file and fail when an applied file changes.
    why: drizzle-kit stores hashes but never checks them, node-pg-migrate stores none, and Prisma only warns.
  - id: transactional-by-default
    lens: data
    level: must
    text: Run migrations inside transactions by default, with an explicit per-file opt-out for statements that can't run in one, such as CREATE INDEX CONCURRENTLY, each alone in its own file.
    why: Postgres rejects CONCURRENTLY in a transaction block, and a multi-statement query string runs as one implicit transaction.
  - id: lock-timeout
    lens: performance
    level: must
    text: "Set `lock_timeout` to a few seconds in every migration that locks a busy table, and retry the deploy later when it times out."
    why: lock_timeout defaults to 0 (wait forever), and a waiting ALTER TABLE blocks every later query on that table.
  - id: expand-contract
    lens: data
    level: must
    text: "Keep each release's schema compatible with the old and new code: expand (new tables, nullable columns), deploy, backfill, then contract (drop, rename, NOT NULL) in a later release."
    why: The old release keeps serving while the migration runs and during the rollout.
  - id: batched-backfill
    lens: performance
    level: must
    text: Backfill large tables in batches of a few thousand rows, each committed on its own, from a separate migration or job, never in the transaction that changed the schema.
    why: One long UPDATE holds its row locks until it commits, and inside the DDL's transaction it also holds the table lock.
  - id: avoid-rewrites
    lens: performance
    level: must
    text: "On large tables, avoid rewrites and locked scans: no volatile default on ADD COLUMN, add foreign keys and CHECKs as NOT VALID and VALIDATE them later, build indexes CONCURRENTLY."
  - id: seeds-separate
    lens: data
    level: should
    text: "Keep development and test seeds out of migrations; put rows production needs (lookup values) in idempotent migrations with `ON CONFLICT DO NOTHING`."
  - id: baseline-existing
    lens: data
    level: should
    text: Adopt a database created without migrations by generating a baseline migration from its current schema and marking it applied, never by re-running its CREATE statements.
  - id: pipeline-only
    lens: security
    level: should
    text: Give only the deploy pipeline the migration role's credentials; people get read-only production access, and emergency DDL goes through a reviewed migration file.

decisions:
  - id: tool
    question: Which tool writes and applies the migrations?
    options:
      - { id: drizzle-kit, label: "drizzle-kit (generate, then migrate)" }
      - { id: prisma-migrate, label: "Prisma Migrate (migrate deploy)" }
      - { id: sql-runner, label: "Plain SQL files with node-pg-migrate, Knex or a small runner of your own" }
  - id: release-step
    question: Can a step run against the database after the build and before new code starts?
    options:
      - { id: platform-release, label: "Yes: a platform pre-deploy or release command", points_to: release-step }
      - { id: ci-job, label: "Yes: a CI job or Kubernetes Job that can reach the database", points_to: release-step }
      - { id: start-command-only, label: "No: only the app's start command", points_to: boot-with-lock }
  - id: replicas
    question: How many app instances start during a deploy?
    options:
      - { id: several, label: "Several replicas or a rolling deploy", points_to: release-step }
      - { id: single, label: "One instance, and brief downtime on deploy is acceptable", points_to: boot-with-lock }
  - id: big-tables
    question: Will migrations touch tables large or busy enough that a long lock or a rewrite would block traffic?
    options:
      - { id: big-or-busy, label: "Yes, or soon (millions of rows or constant writes): expand, backfill and contract" }
      - { id: small, label: "No: tables are small and a few seconds of locking is acceptable" }
    default: big-or-busy
  - id: existing-db
    question: Does a database already exist that was built without these migrations?
    options:
      - { id: adopt-existing, label: "Yes: create a baseline migration and mark it applied first" }
      - { id: fresh, label: "No: migrations will build it from empty" }
    default: fresh
  - id: prod-access
    question: Who may apply migrations to production?
    options:
      - { id: pipeline-only, label: "Only the deploy pipeline, with its own migration role" }
      - { id: named-people-too, label: "Named people as well, through the same command, logged and reviewed" }
    default: pipeline-only

options:
  - id: release-step
    name: Versioned migrations applied once per release by a pre-deploy step
    examples: [drizzle-kit migrate, prisma migrate deploy, node-pg-migrate, Knex migrations]
    best_fit_when:
      - Several replicas or rolling deploys
      - The platform has a release or pre-deploy command, or CI can reach the database
    avoid_when:
      - Nothing can run before the new code starts
    tradeoffs:
      - The old release keeps serving during and after the migration, so every change must be backward compatible
      - A failed migration blocks the deploy until you fix forward
  - id: boot-with-lock
    name: Migrate in the start command behind an advisory lock
    best_fit_when:
      - One instance, or a platform with no release step
    avoid_when:
      - Several replicas start together and migrations can take longer than health checks allow
      - Serverless functions, which start per request
    tradeoffs:
      - Waiting replicas may be killed by health checks, or crash when the tool's lock mode fails fast
      - Every instance holds a connection with DDL rights
  - id: schema-push
    name: Declarative schema push
    examples: [drizzle-kit push, prisma db push]
    best_fit_when:
      - Local development, prototypes and throwaway preview databases
    avoid_when:
      - Any database whose data you keep
    tradeoffs:
      - No history, review or repeatable path to production
      - Some changes need data loss to match the schema (Prisma asks for --accept-data-loss)
recommended: release-step

versions:
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "`CREATE INDEX CONCURRENTLY` can't run in a transaction block; a failed build leaves an INVALID index to drop before retrying."
      - "ADD COLUMN with a non-volatile default (a constant, `now()`) only changes metadata; a volatile default such as `clock_timestamp()` rewrites the table and its indexes."
      - "`lock_timeout` defaults to 0. A queued lock request blocks later conflicting requests on the table (a soft block in `pg_blocking_pids`)."
      - "18+: `ADD CONSTRAINT ... NOT NULL col NOT VALID`, then `VALIDATE CONSTRAINT`. Before 18, validate a `CHECK (col IS NOT NULL)` first so `SET NOT NULL` skips its scan."
    docs: https://www.postgresql.org/docs/current/sql-altertable.html
  - package: drizzle-kit
    range: ">=0.31.0 <1.0.0-0"
    notes:
      - "`migrate` (like drizzle-orm 0.x `migrate()`) applies all pending files in one transaction and takes no advisory lock, so CONCURRENTLY fails in it and replicas can race."
      - "A file is pending only if its timestamp is newer than the last applied one, so an older file merged from a branch is skipped silently; hashes are stored, never checked."
    docs: https://orm.drizzle.team/docs/drizzle-kit-migrate
  - package: drizzle-kit
    range: ">=1.0.0-0 <2.0.0"
    notes:
      - "Applied migrations are matched by folder name, so an older file merged later still runs; `drizzle-kit up` converts the 0.x folder layout."
      - "Still one transaction for all pending files and no advisory lock."
    docs: https://orm.drizzle.team/docs/upgrade-v1
  - package: prisma
    range: ">=7.0.0 <8.0.0"
    notes:
      - "Migrate takes an advisory lock with a fixed 10 s timeout, so a second runner fails when the first holds it longer; `migrate deploy` only warns about edited applied migrations."
      - "`CREATE INDEX CONCURRENTLY` in a migration needs 7.4.0+. Baseline an existing database with `migrate diff --from-empty` and `migrate resolve --applied`."
      - "npm `latest` for `prisma` is an 8.x release candidate that changes the migration workflow: pin `prisma@7`."
    docs: https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/development-and-production
  - package: node-pg-migrate
    range: ">=9.0.0 <10.0.0"
    notes:
      - "CLI defaults: advisory lock on with `advisory-lock-mode` `fail` (a second runner errors at once; `wait` blocks), `check-order` on, `single-transaction` on."
      - "`pgm.noTransaction()` runs one migration outside the transaction, for CONCURRENTLY. The `pgmigrations` table stores names, no checksums."
    docs: https://salsita.github.io/node-pg-migrate/cli

verify:
  - id: one-runner-wins
    lens: data
    type: integration
    check: Three migration runners started at once against one database apply each pending file exactly once; the others wait for or fail on the advisory lock, and nothing is half-applied.
  - id: fresh-and-upgrade
    lens: data
    type: integration
    check: In CI, all migrations apply to an empty database and to a copy of the previous release's schema, and the ORM then reports no drift between its schema and the database.
  - id: edited-file-fails
    lens: data
    type: integration
    check: Changing a migration file that is already applied fails the run or CI with a checksum or diff error instead of being skipped.
  - id: order-check
    lens: data
    type: unit
    check: A new migration that sorts before the last applied one fails the order check, and files numbered 9 and 10 sort in numeric order.
  - id: old-code-new-schema
    lens: data
    type: e2e
    check: The previous release's integration tests pass against the schema produced by this release's migrations.
  - id: failed-migration-keeps-old
    lens: data
    type: e2e
    check: A migration that fails part-way fails the deploy, records nothing as applied, leaves no partial schema change, and the previous release keeps serving.
  - id: lock-timeout-fails-fast
    lens: performance
    type: integration
    check: While another session holds a lock on the table, the migration fails within its lock_timeout, and reads on that table are never blocked longer than that.
  - id: concurrent-index-valid
    lens: performance
    type: integration
    check: A migration with CREATE INDEX CONCURRENTLY runs through the real runner and leaves a valid index (pg_index.indisvalid is true).
  - id: backfill-batched
    lens: performance
    type: integration
    check: Backfilling a one-million-row table commits in batches, no transaction runs longer than a few seconds, and concurrent writes to the table keep succeeding.
  - id: runtime-role-no-ddl
    lens: security
    type: integration
    check: The app's runtime role gets permission errors for CREATE, ALTER and DROP, while the migration role on the direct connection succeeds.

sources:
  - { title: "PostgreSQL: ALTER TABLE (lock levels, NOT VALID, rewrites)", url: "https://www.postgresql.org/docs/current/sql-altertable.html" }
  - { title: "PostgreSQL: CREATE INDEX (building indexes concurrently)", url: "https://www.postgresql.org/docs/current/sql-createindex.html" }
  - { title: "PostgreSQL: Explicit locking (table-level and advisory locks)", url: "https://www.postgresql.org/docs/current/explicit-locking.html" }
  - { title: "PostgreSQL: Advisory lock functions", url: "https://www.postgresql.org/docs/current/functions-admin.html" }
  - { title: "PostgreSQL: Client connection defaults (lock_timeout, statement_timeout)", url: "https://www.postgresql.org/docs/current/runtime-config-client.html" }
  - { title: "PostgreSQL: pg_blocking_pids (lock wait queue)", url: "https://www.postgresql.org/docs/current/functions-info.html" }
  - { title: "PostgreSQL: Multiple statements in a simple query", url: "https://www.postgresql.org/docs/current/protocol-flow.html" }
  - { title: "PostgreSQL: Function volatility categories", url: "https://www.postgresql.org/docs/current/xfunc-volatility.html" }
  - { title: "PostgreSQL: Versioning policy (supported versions)", url: "https://www.postgresql.org/support/versioning/" }
  - { title: "Drizzle: drizzle-kit migrate", url: "https://orm.drizzle.team/docs/drizzle-kit-migrate" }
  - { title: "Drizzle: Custom migrations", url: "https://orm.drizzle.team/docs/kit-custom-migrations" }
  - { title: "Drizzle: Upgrade to v1 (migration folders and history)", url: "https://orm.drizzle.team/docs/upgrade-v1" }
  - { title: "drizzle-orm 0.x Postgres migrator source", url: "https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-orm/src/pg-core/dialect.ts" }
  - { title: "Prisma ORM v7: Development and production (migrate deploy, advisory locking)", url: "https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/development-and-production" }
  - { title: "Prisma ORM v7: Baselining a database", url: "https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/baselining" }
  - { title: "Prisma ORM v7: Customizing migrations (renames, expand and contract)", url: "https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/customizing-migrations" }
  - { title: "Prisma ORM v7: Prototyping with db push", url: "https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/prototyping-your-schema" }
  - { title: "Prisma 7.4.0 release notes (CREATE INDEX CONCURRENTLY)", url: "https://github.com/prisma/prisma/releases/tag/7.4.0" }
  - { title: "node-pg-migrate: CLI options (lock, order check, transactions)", url: "https://salsita.github.io/node-pg-migrate/cli" }
  - { title: "node-pg-migrate: Defining migrations (noTransaction)", url: "https://salsita.github.io/node-pg-migrate/migrations/" }
  - { title: "node-postgres: Pool (release and destroy a client)", url: "https://node-postgres.com/apis/pool" }
  - { title: "Heroku: Release phase", url: "https://devcenter.heroku.com/articles/release-phase" }
  - { title: "Render: Deploys (pre-deploy command)", url: "https://render.com/docs/deploys" }
---

## Why this approach

A migration runner applies each committed file once, in order, and records it, so every environment reaches the same schema through the same reviewed steps. Running it once per release, in a pre-deploy step that fails the deploy, stops replicas from racing and keeps the old release serving if a migration breaks; the advisory lock covers runs that overlap anyway. Because old code keeps running during and after the migration, each release adds only what the new code needs and removes things a release later. Migrate in the start command behind a lock only with one instance and no release step, and keep push commands for local prototypes.

## Lenses

### Security

Migrations run with the most powerful role in the database, so keep that role away from the app. The runtime role gets only the data rights it needs (SELECT, INSERT, UPDATE, DELETE and sequence USAGE), granted in the same migration that creates each table or through `ALTER DEFAULT PRIVILEGES`, so a new table never fails the deploy with permission errors. Keep the migration connection string only in the deploy pipeline's secrets. Review generated SQL like code: Prisma, for example, turns a renamed field into a new column plus a dropped one, losing its data. Keep personal data out of seed files committed to the repository.

### Performance & latency

Most migration outages are lock waits, not slow DDL. ALTER TABLE takes an ACCESS EXCLUSIVE lock by default; while it waits behind a long query, every later query on that table queues behind it. Split risky changes so no step holds a strong lock for long:

```sql
-- 0042_orders_expand.sql (one transaction)
SET LOCAL lock_timeout = '5s';
ALTER TABLE orders ADD COLUMN customer_ref uuid;                  -- nullable: metadata only
ALTER TABLE orders ADD CONSTRAINT orders_customer_ref_fk
  FOREIGN KEY (customer_ref) REFERENCES customers (id) NOT VALID; -- no table scan
-- 0043_orders_validate.sql (after the backfill)
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_ref_fk;    -- writes continue
-- 0044_orders_index.sql (no transaction, one statement)
CREATE INDEX CONCURRENTLY orders_customer_ref_idx ON orders (customer_ref);
```

Run backfills between expand and validate, in batches, with a pause between batches on busy tables.

### Data model

If you write your own runner, keep it this small and keep these properties:

```ts
const client = await pool.connect(); // direct URL: a session advisory lock fails through a transaction pooler
try {
  await client.query('SELECT pg_advisory_lock(72707)'); // a second runner waits here
  const { rows } = await client.query('SELECT name, checksum FROM schema_migrations');
  const applied = new Map(rows.map((r) => [r.name, r.checksum]));
  for (const file of files) { // sorted by a zero-padded prefix: 0009_ before 0010_
    const checksum = sha256(file.sql);
    if (applied.has(file.name)) { if (applied.get(file.name) !== checksum) throw new Error(`${file.name} changed after it ran`); continue; }
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(file.sql); // the whole file without parameters: never split on ';'
    await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file.name, checksum]);
    await client.query('COMMIT');
  }
} finally { client.release(true); } // destroying the session rolls back and frees the lock
```

A file marked as non-transactional holds one statement and skips BEGIN. A rename takes three releases: add the new column and write both; backfill and switch reads; drop the old column.

## Common mistakes

- Changing the schema from app code at every boot by reading information_schema and swallowing errors.
- Splitting SQL files on `;` in a hand-written runner, which breaks functions, DO blocks and strings.
- Renaming or dropping a column in the same release that stops using it, while old instances still read it.
- Adding a NOT NULL column without a default to a table that has rows, which fails the migration.
- Planning rollbacks as down migrations in production; a down migration can't restore dropped data, so fix forward.

## Notes for reviewers

- Prisma 7 transaction behaviour per migration on Postgres is not stated in its docs; the 7.4.0 notes only say CONCURRENTLY now works. The card makes no claim about it.
- drizzle-kit 1.0 is still a pre-release (npm `beta` 1.0.0-beta.22, repository at 1.0.0-rc.6); its migrator notes come from the `beta` branch source and the v1 upgrade guide.
- That node-postgres sends a parameterless `query(text)` with the simple protocol (so a multi-statement file runs) comes from its source, not its docs.
- The "soft block" wording is from the `pg_blocking_pids` docs; the ALTER TABLE page itself doesn't describe the lock queue.
