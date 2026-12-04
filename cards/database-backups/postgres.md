---
id: database-backups/postgres
title: Postgres backups that restore, plus per-tenant data export
topic: database-backups
stack: [postgres, node, typescript]
summary: >-
  Keep host point-in-time recovery and add a nightly, encrypted pg_dump in
  another account that a scheduled drill restores. Export a tenant with COPY CSV
  from one REPEATABLE READ snapshot, driven by a table registry that fails on
  unlisted tables.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, data, cost]
applies_when:
  app_types: [saas, b2b-saas, web-app, api]
  not_for: [throwaway-prototype-data, analytics-replication-or-etl]
related:
  - multi-tenancy/express-postgres
  - scheduled-jobs/node-postgres
  - db-migrations/node-postgres
  - connection-pooling/nextjs-postgres
  - inventory-stock/express-postgres

checklist:
  - id: offsite-logical-copy
    lens: data
    level: must
    text: Besides the host's point-in-time recovery, keep a nightly pg_dump (custom format) in a different cloud account or provider, so losing the database account doesn't take the backups with it.
    why: Host backups sit in the same account, and their window is set by plan (6 hours to 30 days on Neon, up to 35 days on RDS).
  - id: restore-drill
    lens: data
    level: must
    text: Restore the latest backup automatically (for example weekly) into a scratch database with errors fatal, compare row counts and checksums with the manifest, and alert on any mismatch.
    why: Only a restore proves a backup, and pg_restore continues past errors unless told to stop.
  - id: one-snapshot
    lens: data
    level: must
    text: "Read every table of an export on one client inside `BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY`; pg_dump already reads one consistent snapshot."
    why: Under the default Read Committed level each statement sees a new snapshot, so a ledger and its balances can disagree.
  - id: table-registry
    lens: data
    level: must
    text: Keep a registry with every table's tenant filter or the reason it is platform-wide, and fail the export when the catalog has a table the registry lacks.
    why: A new table then fails the export in CI instead of being silently missing from every backup.
  - id: copy-csv
    lens: data
    level: must
    text: "Write CSV only with `COPY ... TO STDOUT (FORMAT csv, HEADER)` over listed columns: NULL becomes an empty unquoted cell, empty text `\"\"`, bytea `\\x` hex. Never format values by hand."
    why: Writing NULL and empty text the same way makes COPY FROM reject or change rows on restore.
  - id: load-order
    lens: data
    level: must
    text: Write tables parents first in foreign-key order and record that order; after loading, set every sequence and identity to its column's maximum.
    why: COPY FROM writes the identity values it is given without advancing the sequence, so the next insert collides.
  - id: manifest
    lens: data
    level: must
    text: Add a manifest.json with format version, snapshot time, last applied migration, tables in load order, row counts and a SHA-256 per file; refuse to restore into a schema at another migration.
  - id: monitored-runs
    lens: data
    level: must
    text: Run the nightly job from one scheduler; keep going when one tenant fails, email the owner and exit non-zero on any failure, and alert when no backup has succeeded for 26 hours.
  - id: encrypt-and-lock
    lens: security
    level: must
    text: Encrypt archives before upload with a key kept outside the backup account; let the backup job write new objects but not delete or overwrite old ones (versioning plus Object Lock or equivalent).
    why: A dump holds every customer's data; a leaked job credential must not expose or erase it.
  - id: exclude-secrets
    lens: security
    level: must
    text: Leave password hashes, reset and verification tokens, sessions and API key hashes out of tenant exports; full restore dumps keep them only inside the encrypted archive.
  - id: restricted-download
    lens: security
    level: must
    text: Allow on-demand downloads only to platform super-admins, or to tenant owners for their own tenant; log every download and stream it without leaving an unencrypted copy on disk.
  - id: human-vs-restore
    lens: security
    level: must
    text: "Keep human exports apart from restore dumps: neutralise cells starting with = + - @, tab, CR or LF and add a UTF-8 BOM only in files meant for spreadsheets."
    why: OWASP warns spreadsheets run such cells as formulas, while a restore dump must load back unchanged.
  - id: stream-copy
    lens: performance
    level: must
    text: Stream each table from COPY TO STDOUT (pg-copy-streams) through a ZIP64-capable streaming writer to storage; never hold a table or the archive in memory.
    why: Classic ZIP stops at 4 GB and 65,535 entries, and in-memory buffers grow with your largest tenant.
  - id: direct-readonly
    lens: performance
    level: should
    text: Run dumps off-peak as a read-only role over a direct (unpooled) connection, with a pg_dump whose major version is at least the server's.
    why: pg_dump refuses newer servers, and a long-running snapshot delays VACUUM cleanup on busy tables.
  - id: retention-lifecycle
    lens: cost
    level: should
    text: Expire copies with storage lifecycle rules (for example 7 daily, 4 weekly, 12 monthly) and compress dumps; run restore drills on a throwaway branch or the smallest instance.

decisions:
  - id: host-recovery
    question: Does your Postgres host offer point-in-time recovery, and do you know its window?
    options:
      - { id: managed-pitr, label: "Yes: a managed host with PITR (check the plan's window)", points_to: pitr-plus-dumps }
      - { id: self-hosted, label: "We run Postgres ourselves", points_to: wal-archiving }
      - { id: unknown, label: "Not sure, or backups are off", points_to: pitr-plus-dumps }
  - id: restore-format
    question: What must the off-site copy be able to restore?
    options:
      - { id: whole-db, label: "The whole database, schema included (pg_dump custom format)" }
      - { id: per-tenant, label: "Single tenants (one CSV per table, registry-driven)" }
      - { id: both-formats, label: "Both" }
    default: both-formats
  - id: tenant-export
    question: Do tenants need a copy of their own data (offboarding, data access requests)?
    options:
      - { id: needed, label: "Yes: owners can request or download their tenant's export" }
      - { id: not-needed, label: "No: single-tenant app or no such requests" }
    default: needed
  - id: retention
    question: How far back must you be able to restore?
    options:
      - { id: one-week, label: "7 days" }
      - { id: months, label: "30 days to a year" }
      - { id: years, label: "Years, for legal or contract reasons (plan cold storage)" }
    default: one-week
  - id: recovery-targets
    question: How much data may you lose (RPO), and how fast must you be back (RTO)?
    options:
      - { id: minutes, label: "Minutes of data, back within hours: PITR first, dumps as the fallback", points_to: pitr-plus-dumps }
      - { id: a-day, label: "Up to a day of data: nightly dumps alone are acceptable" }
      - { id: near-zero, label: "Seconds: needs replicas and failover, beyond this card" }
  - id: drill-frequency
    question: How often will a full restore drill run?
    options:
      - { id: weekly-automated, label: "Weekly or more, automated with an alert" }
      - { id: monthly-manual, label: "Monthly, by a person following a written runbook" }
    default: weekly-automated

options:
  - id: pitr-plus-dumps
    name: Host point-in-time recovery plus nightly off-site logical dumps
    examples: [Neon instant restore, Amazon RDS automated backups]
    best_fit_when:
      - Managed Postgres of up to tens of GB
      - You need a copy that survives losing the host account
      - Tenants need their own exports
    avoid_when:
      - A nightly dump takes longer than its window or visibly slows production
    tradeoffs:
      - Two systems to monitor
      - The off-site copy is up to a day old; PITR covers the gap
      - Logical restores of large databases take hours
  - id: host-backups-only
    name: Host backups and point-in-time recovery only
    best_fit_when:
      - Prototypes and data you can recreate
    avoid_when:
      - Losing the account, a billing lapse or an error found after the window would lose data you need
    tradeoffs:
      - Retention is fixed by plan, and restores stay inside that provider
      - No per-tenant restore or export
  - id: wal-archiving
    name: Continuous WAL archiving with base backups (self-hosted)
    examples: [pgBackRest, WAL-G, Barman]
    best_fit_when:
      - You run Postgres yourself
      - Large databases, or an RPO of minutes
    avoid_when:
      - Managed hosts that don't expose WAL archiving
    tradeoffs:
      - You own archiving, retention, monitoring and restore tooling
      - Restores the whole cluster; tenant exports still need the CSV path
recommended: pitr-plus-dumps

versions:
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "COPY CSV writes NULL as an unquoted empty field and empty text as `\"\"`, and reads them back the same way; `HEADER MATCH` (15+) checks the header against the columns."
      - "`COPY table TO` skips generated columns but `COPY (SELECT *) TO` includes them; COPY FROM writes given identity values like OVERRIDING SYSTEM VALUE."
      - "pg_dump refuses servers newer than its major version and leaves optimizer statistics out by default; pg_restore continues past errors unless `--exit-on-error` or `--single-transaction`."
    docs: https://www.postgresql.org/docs/current/sql-copy.html
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "Run BEGIN, every COPY and COMMIT on one client from `pool.connect()`; `pool.query` may use another connection, and so another snapshot."
      - "COPY takes no `$1` parameters: quote a validated tenant id with `escapeLiteral` and names with `escapeIdentifier`, both exported by pg."
    docs: https://node-postgres.com/apis/utilities
  - package: pg-copy-streams
    range: ">=7.0.0 <8.0.0"
    notes:
      - "`client.query(copyTo(sql))` returns a readable stream; consume it with `pipeline` from `node:stream/promises` so errors reject. Not with `pool.query` or the native bindings."
      - "Chunks don't line up with rows; parse with a streaming CSV parser before counting or transforming rows."
    docs: https://github.com/brianc/node-pg-copy-streams

verify:
  - id: restore-round-trip
    lens: data
    type: integration
    check: The latest full dump and the latest tenant export each restore into an empty scratch database with errors fatal, and every table's row count and checksum match the manifest.
  - id: null-vs-empty
    lens: data
    type: unit
    check: A row holding NULL, empty text, text with commas, quotes and newlines, Devanagari text and a bytea value exports and re-imports to identical values.
  - id: registry-blocks-new-table
    lens: data
    type: integration
    check: A migration that adds a table without a registry entry makes the export fail in CI with that table's name.
  - id: snapshot-consistent
    lens: data
    type: integration
    check: A write committed to two tables while an export runs appears in both exported files or in neither.
  - id: sequences-reset
    lens: data
    type: integration
    check: After a CSV restore, inserting a new row into every table with an identity or serial key succeeds without a duplicate-key error.
  - id: failure-alerts
    lens: data
    type: integration
    check: When one tenant's export fails, the other tenants still complete, the job exits non-zero, and the owner receives the failure email.
  - id: tenant-rows-only
    lens: security
    type: integration
    check: A tenant export holds only that tenant's rows in every tenant table and no password hashes, tokens or sessions.
  - id: offsite-and-locked
    lens: security
    type: manual
    check: Backups live in another account or provider, the job's credentials cannot delete or overwrite earlier copies, and an archive is unreadable without the separate key.
  - id: download-restricted
    lens: security
    type: integration
    check: A non-super-admin, or a tenant owner asking for another tenant, gets the same 403 or 404 from the download endpoint, and every download writes an audit row.
  - id: formulas-neutralised
    lens: security
    type: unit
    check: In the human export a cell starting with =, +, -, @, tab or CR opens as text, while the restore dump keeps it byte for byte.
  - id: memory-flat
    lens: performance
    type: integration
    check: Exporting a 1 GB table keeps the process's memory roughly flat instead of growing with the table.

sources:
  - { title: "PostgreSQL: Backup and Restore", url: "https://www.postgresql.org/docs/current/backup.html" }
  - { title: "PostgreSQL: COPY (CSV format, NULL and quoting, HEADER MATCH)", url: "https://www.postgresql.org/docs/current/sql-copy.html" }
  - { title: "PostgreSQL: pg_dump (consistency, formats, version compatibility)", url: "https://www.postgresql.org/docs/current/app-pgdump.html" }
  - { title: "PostgreSQL: pg_restore (exit-on-error, single-transaction, jobs)", url: "https://www.postgresql.org/docs/current/app-pgrestore.html" }
  - { title: "PostgreSQL: Transaction isolation (Read Committed, Repeatable Read)", url: "https://www.postgresql.org/docs/current/transaction-iso.html" }
  - { title: "PostgreSQL: Continuous archiving and point-in-time recovery", url: "https://www.postgresql.org/docs/current/continuous-archiving.html" }
  - { title: "PostgreSQL: Sequence manipulation functions (setval)", url: "https://www.postgresql.org/docs/current/functions-sequence.html" }
  - { title: "PostgreSQL: Binary data types (bytea hex format)", url: "https://www.postgresql.org/docs/current/datatype-binary.html" }
  - { title: "node-postgres: Utilities (escapeLiteral, escapeIdentifier)", url: "https://node-postgres.com/apis/utilities" }
  - { title: "node-postgres: Transactions", url: "https://node-postgres.com/features/transactions" }
  - { title: "pg-copy-streams README", url: "https://github.com/brianc/node-pg-copy-streams" }
  - { title: "yazl README (automatic ZIP64)", url: "https://github.com/thejoshwolfe/yazl" }
  - { title: "OWASP: CSV Injection", url: "https://community.owasp.org/attacks/CSV_Injection" }
  - { title: "Neon: History window (restore window per plan)", url: "https://neon.com/docs/postgres/backup-restore/history-window" }
  - { title: "Amazon RDS: Backup retention period", url: "https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.BackupRetention.html" }
  - { title: "Amazon S3: Locking objects with Object Lock", url: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html" }
  - { title: "Node.js: stream.pipeline", url: "https://nodejs.org/api/stream.html#streampipelinesource-transforms-destination-options" }
---

## Why this approach

Host point-in-time recovery is the fastest way back from a bad deploy or a deleted row, but it lives in the same account as the database and its window is fixed by plan. A nightly pg_dump stored in another account covers account loss, billing lapses and mistakes found after that window; its custom format restores schema, data and sequences with pg_restore. Per-tenant CSV exports answer offboarding and data requests, and let you restore one tenant without rewinding everyone. None of it counts until a scheduled drill restores it. If you run Postgres yourself, add WAL archiving rather than relying on dumps alone.

## Lenses

### Security

Treat every archive as production data with weaker guards around it. Encrypt it before upload with a key the backup storage never holds, keep it in another account or provider, and give the nightly job credentials that can add objects but not delete or overwrite them; versioning plus Object Lock keeps copies safe from a compromised job. Tenant exports leave the platform, so filter every tenant table by the registry's tenant column, run the two-tenant isolation tests from the multi-tenancy card against the export, and drop credentials and session data. Whole-database downloads are for platform super-admins only; tenant owners get their own tenant's export; log both. Spreadsheet exports need formula neutralising (OWASP CSV injection), but never apply it to a restore dump, which must load back exactly.

### Performance & latency

Stream end to end: COPY TO STDOUT through pg-copy-streams, into a streaming ZIP writer that switches to ZIP64 when needed (yazl does this automatically), and on to object storage as a multipart upload, so memory stays flat whatever the table size. Run dumps off-peak over a direct connection, as the connection-pooling card advises for pg_dump. A snapshot held for an hour delays VACUUM cleanup on busy tables, so dump large databases from a branch or replica when the host offers one. For big databases, pg_dump's directory format dumps in parallel, and custom or directory archives restore in parallel.

### Data model

The registry is code, reviewed with every migration:

```ts
await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY'); // one snapshot for every file
const { rows } = await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
const unlisted = rows.map((r) => r.tablename).filter((t) => !registry.has(t));
if (unlisted.length) throw new Error(`Add to the export registry: ${unlisted.join(', ')}`);
for (const t of registry.loadOrder()) { // parents first; t.columns excludes generated columns
  if (tenantId && !t.tenantColumn) continue; // platform-wide tables stay out of tenant exports
  const where = tenantId ? `WHERE ${escapeIdentifier(t.tenantColumn)} = ${escapeLiteral(tenantId)}` : '';
  const sql = `COPY (SELECT ${t.columns} FROM ${escapeIdentifier(t.name)} ${where}) TO STDOUT WITH (FORMAT csv, HEADER)`;
  await pipeline(client.query(copyTo(sql)), zipEntry(`${t.name}.csv`)); // streamed, hashed, counted
}
await client.query('COMMIT');
```

Tables in a foreign-key cycle need deferrable constraints or a second pass. Restore into a database migrated to the manifest's migration, then run newer migrations.

### Cost

Logical dumps compress well, so a few weeks of daily copies of a small SaaS database costs little next to one lost customer. Expire old copies with lifecycle rules rather than a cleanup job that needs delete rights. A restore drill needs a scratch database for an hour; delete it after the check. Moving dumps between providers can add data-transfer charges on either side.

## Common mistakes

- Relying only on the host's backups without knowing their window or that they share the database's account.
- Exporting table by table outside one snapshot, so ledger and balance files disagree.
- Writing NULL and empty text the same way; in one app only a restore drill showed that most tables could not load their own files.
- Loading whole tables or archives into memory, or hand-writing ZIP files without ZIP64.
- `COPY (SELECT *)` on tables with generated columns, which a restore can't load back.
- Skipping setval after a CSV restore, so the next insert fails on a duplicate key.
- Drills that run pg_restore without `--exit-on-error`, so a half-failed restore looks fine.
- Archives with customer data stored unencrypted, readable by anyone with bucket access.

## Notes for reviewers

- The NULL-versus-empty-text failure (17 of 27 tables refused to load) is field evidence from the maintainer's apps, not from documentation.
- "COPY FROM does not advance identity sequences" is inferred from the COPY page's "like OVERRIDING SYSTEM VALUE"; confirm on Postgres 15-19.
- Adding a UTF-8 BOM so spreadsheet apps detect UTF-8 is field practice; that a BOM would break `HEADER MATCH` is inferred, not documented.
- "A long snapshot delays VACUUM cleanup" is general Postgres behaviour not checked against a specific docs page.
- Only pg-copy-streams 7.x was checked (7.0.0 is a maintenance release); its docs link is the repository README.
