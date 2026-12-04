---
id: document-numbering/express-postgres
title: Gapless invoice and order numbers per tenant in an Express + Postgres app
topic: document-numbering
stack: [express, postgres, typescript]
summary: >-
  Claim each number from a per-tenant counter row (INSERT … ON CONFLICT DO
  UPDATE … RETURNING) last in the document's transaction, so a rollback
  returns it. Keep UNIQUE (tenant, number), never reuse cancelled numbers,
  and use a sequence if unique is enough.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [invoicing, billing, retail-pos, e-commerce, accounting, erp, saas]
  not_for: [primary-keys-and-internal-ids, high-volume-event-ids]
related:
  - inventory-stock/express-postgres
  - invoice-totals/express-postgres
  - multi-tenancy/express-postgres
  - dates-and-timezones/express-postgres
  - roles-permissions/express-postgres
  - db-migrations/node-postgres
  - idempotency-keys/nextjs-postgres

checklist:
  - id: counter-row
    lens: data
    level: must
    text: "Keep a counter row per tenant and series, PRIMARY KEY (tenant_id, series), CHECK (last_value >= 1); claim with INSERT … AS c ON CONFLICT DO UPDATE SET last_value = c.last_value + 1 RETURNING."
    why: Postgres guarantees an insert or an update even under high concurrency, and the row lock makes claims wait their turn.
  - id: same-transaction
    lens: data
    level: must
    text: Claim the number in the same transaction, on the same client, that finalises the document, so a rollback also rolls back the counter.
    why: A number claimed in its own transaction, or taken from a sequence, is lost when the document fails.
  - id: claim-last
    lens: performance
    level: must
    text: Claim the number as the last statement before COMMIT, after validation, stock and totals; never render, email or call an API while holding it.
    why: The counter row stays locked until commit, so every document in the series waits behind the slowest holder.
  - id: unique-backstop
    lens: data
    level: must
    text: Add UNIQUE (tenant_id, series, seq) and UNIQUE (tenant_id, doc_no) on documents, and never number with SELECT max(…) + 1.
    why: max()+1 gives two concurrent requests the same number, and the unique index then fails one of the sales.
  - id: number-at-finalise
    lens: ux
    level: must
    text: Give drafts no legal number; assign it only when the document is finalised and can no longer be deleted.
    why: Deleted or abandoned numbered drafts leave gaps.
  - id: never-reuse
    lens: data
    level: must
    text: Keep cancelled documents with their number and a void status, reason, user and time; never delete them or reuse their numbers.
  - id: series-key
    lens: data
    level: must
    text: Key the counter by everything the rules split or reset on, such as document type, branch and financial year, with the year taken in the tenant's time zone.
    why: India's GST rules require invoice numbers unique per financial year; EU VAT rules allow one or more series.
  - id: integer-plus-format
    lens: data
    level: must
    text: Store the integer seq apart from the formatted doc_no, enforce the legal maximum length, and sort and search by series and seq, never by the text.
    why: Zero-padded text sorts 100000 before 99999 once numbers outgrow the padding.
  - id: legal-documents-only
    lens: data
    level: must
    text: Take numbers from a legal series only for documents issued to customers; internal transfers, imports, tests and drafts use another series or none.
  - id: peek-no-reserve
    lens: ux
    level: should
    text: Show a "next number" preview with a plain SELECT that never changes the counter, and label it provisional.
  - id: server-assigned
    lens: security
    level: must
    text: Take tenant_id from the session and never accept a number, series or counter value from the client.
  - id: bounded-wait
    lens: performance
    level: should
    text: "Set `SET LOCAL lock_timeout` in finalising transactions and turn error 55P03 into a retryable response instead of waiting forever."
    why: lock_timeout defaults to 0, which waits without limit.
  - id: seed-on-import
    lens: data
    level: should
    text: When importing existing documents, set each series' counter to the highest imported seq in the same migration.

decisions:
  - id: gapless-required
    question: Must these numbers form a continuous series without gaps (tax invoices, credit notes, receipts), or only be unique (order or ticket numbers)?
    options:
      - { id: legally-gapless, label: "Continuous, because the law or the accountant requires it", points_to: counter-row }
      - { id: unique-only, label: "Unique is enough; gaps are fine", points_to: sequence }
    default: legally-gapless
  - id: series-split
    question: Must numbering restart or split by financial year, branch or document type?
    options:
      - { id: one-series, label: "One series per tenant and document type" }
      - { id: per-year, label: "Restart every financial year" }
      - { id: per-branch, label: "A series per branch or till" }
      - { id: per-year-and-branch, label: "Both: per branch, restarting every financial year" }
  - id: number-format
    question: What format and maximum length must the number have?
    options:
      - { id: plain-integer, label: "Plain integer, such as 42" }
      - { id: prefixed, label: "Prefix and year, such as INV/2026-27/0042, with a legal maximum length" }
  - id: assign-at
    question: When does a document get its number?
    options:
      - { id: at-finalise, label: "When it is finalised (no gaps from deleted drafts)" }
      - { id: at-draft, label: "When the draft is created (gaps whenever drafts are deleted)" }
      - { id: after-commit, label: "A few seconds later, from a single numbering job", points_to: deferred-finaliser }
    default: at-finalise
  - id: cancelled-numbers
    question: How is an issued document cancelled?
    options:
      - { id: void-in-place, label: "Marked void; the number stays and is never reused" }
      - { id: credit-note, label: "A credit note from its own series reverses it; the original stays" }

options:
  - id: counter-row
    name: Per-tenant counter row claimed in the document's transaction
    best_fit_when:
      - Tax invoices, credit notes or receipts must be numbered without gaps
      - Each tenant, branch or financial year has its own series
    avoid_when:
      - One series must finalise more documents at once than one-at-a-time commits allow
    tradeoffs:
      - Documents in the same series commit one at a time
      - You own series keys, year changes and imports
  - id: sequence
    name: Postgres sequence or identity column (unique, gaps allowed)
    best_fit_when:
      - Order, ticket or support numbers that only need to be unique
      - High write rates where writers must not wait for each other
    avoid_when:
      - The law or your accountant requires a gapless series
      - Every tenant needs its own series and there are many tenants
    tradeoffs:
      - Rollbacks, crashes and cached values leave gaps by design
      - With CACHE above 1, values can be out of order across sessions
  - id: deferred-finaliser
    name: Numbers assigned after commit by a single numbering job
    best_fit_when:
      - Volume is too high for one-at-a-time claims, and customers can wait seconds for the number
    avoid_when:
      - The number must be printed on a receipt at the till
    tradeoffs:
      - Documents exist briefly without a number, and every screen must handle that
      - The job is one more process to run and monitor
recommended: counter-row

versions:
  - package: postgresql
    range: ">=14.0.0"
    notes:
      - "`nextval` is never rolled back: aborts, crashes and even INSERT … ON CONFLICT can leave gaps, so the docs say sequences cannot give gapless series."
      - "In Read Committed, a conflicting ON CONFLICT DO UPDATE waits for the other transaction and then updates the row, so claims queue instead of colliding."
      - "With `CACHE` above 1, values are distinct but not in nextval order across sessions, and unused cached values become gaps."
    docs: https://www.postgresql.org/docs/current/functions-sequence.html
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "Run the document writes and the claim on one client from `pool.connect()`; `pool.query` calls can land on different connections, outside your transaction."
      - "bigint values arrive as strings; an integer seq (up to 2,147,483,647 per series) arrives as a number."
    docs: https://node-postgres.com/features/transactions
  - package: drizzle-orm
    range: ">=0.45.0 <1.0.0"
    notes:
      - "Claim with ``tx.insert(counters).values(…).onConflictDoUpdate({ target: [counters.tenantId, counters.series], set: { lastValue: sql`${counters.lastValue} + 1` } }).returning()``."
      - "Inside `db.transaction`, use `tx` for every statement; a query on `db` runs on another pooled connection, outside the transaction."
    docs: https://orm.drizzle.team/docs/insert
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Errors thrown in async handlers reach the error middleware; map 55P03 to a retryable 503 and 23505 on the number to 409 there."
    docs: https://expressjs.com/en/guide/migrating-5.html

verify:
  - id: concurrent-gapless
    lens: data
    type: integration
    check: 50 concurrent finalisations in one series get exactly the numbers 1 to 50, checked by comparing the sorted list of numbers, not only the row count.
  - id: refused-keep-sequence
    lens: data
    type: integration
    check: With refused documents mixed in (failing before the claim and after it), the issued numbers stay consecutive with no gaps.
  - id: series-independent
    lens: data
    type: integration
    check: Two tenants, and two series of one tenant (two branches or two financial years), number independently, each starting at 1.
  - id: year-change
    lens: data
    type: integration
    check: Documents finalised just before and just after midnight at the start of the financial year, in the tenant's time zone, go to the old and the new series.
  - id: cancel-keeps-number
    lens: data
    type: integration
    check: Cancelling a document keeps its number with a void status, and no later document reuses it.
  - id: drafts-and-preview
    lens: ux
    type: integration
    check: Creating and deleting drafts, and calling the next-number preview many times, leave the counter unchanged.
  - id: format-and-sort
    lens: data
    type: unit
    check: Formatted numbers never exceed the configured maximum length, and a list sorted by number puts 99999 before 100000.
  - id: client-cannot-number
    lens: security
    type: integration
    check: A request that sends a number, series, counter value or another tenant's id cannot change the number assigned or any other tenant's counter.
  - id: lock-wait-bounded
    lens: performance
    type: integration
    check: While one transaction holds a series' counter row, a second finalisation in that series fails with a retryable error after lock_timeout instead of hanging.

sources:
  - { title: "PostgreSQL: Sequence manipulation functions (gaps, not gapless)", url: "https://www.postgresql.org/docs/current/functions-sequence.html" }
  - { title: "PostgreSQL: CREATE SEQUENCE (CACHE and ordering)", url: "https://www.postgresql.org/docs/current/sql-createsequence.html" }
  - { title: "PostgreSQL: INSERT (ON CONFLICT DO UPDATE, RETURNING)", url: "https://www.postgresql.org/docs/current/sql-insert.html" }
  - { title: "PostgreSQL: Transaction isolation (ON CONFLICT in Read Committed)", url: "https://www.postgresql.org/docs/current/transaction-iso.html" }
  - { title: "PostgreSQL: Explicit locking (row locks held until transaction end)", url: "https://www.postgresql.org/docs/current/explicit-locking.html" }
  - { title: "PostgreSQL: Client connection defaults (lock_timeout)", url: "https://www.postgresql.org/docs/current/runtime-config-client.html" }
  - { title: "PostgreSQL: Advisory lock functions (64-bit or two 32-bit keys)", url: "https://www.postgresql.org/docs/current/functions-admin.html" }
  - { title: "PostgreSQL: Numeric types (integer range)", url: "https://www.postgresql.org/docs/current/datatype-numeric.html" }
  - { title: "PostgreSQL: Error codes", url: "https://www.postgresql.org/docs/current/errcodes-appendix.html" }
  - { title: "node-postgres: Transactions", url: "https://node-postgres.com/features/transactions" }
  - { title: "Drizzle ORM: Insert (onConflictDoUpdate)", url: "https://orm.drizzle.team/docs/insert" }
  - { title: "Drizzle ORM: Transactions", url: "https://orm.drizzle.team/docs/transactions" }
  - { title: "Express: Migrating to Express 5", url: "https://expressjs.com/en/guide/migrating-5.html" }
  - { title: "CBIC: CGST Rules, Rule 46 (tax invoice serial number)", url: "https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html" }
  - { title: "European Commission: Explanatory notes on VAT invoicing rules (Article 226(2) sequential numbering)", url: "https://taxation-customs.ec.europa.eu/system/files/2016-09/explanatory_notes_en.pdf" }
---

## Why this approach

Tax invoices, credit notes and receipts often have to be numbered in a continuous series per business, and only the database can hand out the next number safely when several tills or servers finalise at once. A counter row per tenant and series, incremented with INSERT … ON CONFLICT DO UPDATE inside the document's own transaction, gives each commit the next number, and a rollback takes the number back with it. Postgres sequences are faster and never make writers wait, but they skip numbers on rollback by design, so use them only when numbers just need to be unique. Assign numbers from a single background job when one series is too busy for one-at-a-time commits and customers can wait a few seconds for the number.

## Lenses

### Security

Numbers are server-made: never accept a number, series or counter value from the client, and take tenant_id from the session so one tenant can never advance another's counter. Only users with a specific permission may cancel an issued document, and the cancellation records who, when and why; the document stays readable as evidence. Sequential numbers reveal volume, since two invoices a month apart show how many were issued in between, so put a random public id in URLs and keep the sequential number on the document itself. Never fetch a document by its number alone: always filter by tenant and check permission.

### Performance & latency

The counter row is locked from the claim until COMMIT, so each series finalises one document at a time. Claim last and that window is a few milliseconds:

```ts
await client.query('BEGIN');
await client.query("SET LOCAL lock_timeout = '2s'");
const doc = await insertDocumentAndLines(client, input); // validation, stock, totals first
const { rows } = await client.query(
  `INSERT INTO doc_counters AS c (tenant_id, series, last_value) VALUES ($1, $2, 1)
   ON CONFLICT (tenant_id, series) DO UPDATE SET last_value = c.last_value + 1
   RETURNING last_value`,
  [tenantId, series],
);
const seq: number = rows[0].last_value;
await client.query(`UPDATE documents SET seq = $2, doc_no = $3, status = 'final' WHERE id = $1`,
  [doc.id, seq, formatDocNo(series, seq)]);
await client.query('COMMIT');
```

If one series still needs more throughput, split it per branch or till where the law allows several series, or use a sequence if gaps are acceptable. Advisory locks add nothing: the row lock already orders claims.

### UX flows

Show drafts with a Draft label and no number; the number appears when the user finalises, so abandoned drafts leave no gaps. A "next number" hint comes from a read-only query and can change if someone else finalises first, so never print it on a document. Cancelling asks for a reason and keeps the document visible with a VOID mark or, where required, issues a credit note from its own series. Lists sort by series and seq, and search accepts the formatted number. If finalising times out on the counter lock, tell the user nothing was issued and retry with the same idempotency key.

### Data model

```sql
CREATE TABLE doc_counters (
  tenant_id  uuid    NOT NULL,
  series     text    NOT NULL, -- e.g. 'invoice:main:2026-27'
  last_value integer NOT NULL CHECK (last_value >= 1),
  PRIMARY KEY (tenant_id, series)
);
ALTER TABLE documents
  ADD COLUMN series text, ADD COLUMN seq integer, ADD COLUMN doc_no varchar(16),
  ADD CONSTRAINT documents_seq_key UNIQUE (tenant_id, series, seq),
  ADD CONSTRAINT documents_no_key UNIQUE (tenant_id, doc_no);
```

The series key names the document type, branch and financial year, so a new year starts a new row at 1 and old series stay intact. India's CGST Rule 46(b) asks for a consecutive serial number of at most 16 characters, in one or more series, using letters, digits, `-` and `/`, unique for a financial year: `2026-27/0042` fits. The EU VAT Directive (Article 226(2)) asks for a sequential number, in one or more series, that uniquely identifies the invoice. Cancelled documents keep seq and doc_no and gain voided_at, voided_by and void_reason.

### Cost

Numbering costs one small row per series and one extra statement per finalised document. The cost to watch is waiting: at peak, every finalisation in a series waits for the previous one to commit, holding a pooled connection and request time, so keep the claim last and split busy series where allowed. The expensive failures are legal and manual: duplicate or missing invoice numbers can trigger questions from tax authorities, and fixing numbers on documents already sent to customers takes accountant time.

## Common mistakes

- Taking legal invoice numbers from `nextval()` and expecting a rollback to give the number back.
- Guarding numbering with an advisory lock on a 32-bit `hashtext()` of the tenant id: tenants can collide and wait on each other, and the counter row lock already does the job.
- A concurrency test that counts rows only, which passes with duplicates or gaps.
- Working out the financial year from the server's UTC date, so documents near midnight at year end land in the wrong series.
- Changing the number format or prefix mid-year without starting a new series, so a number can repeat within the year.
- Retrying a timed-out finalisation without an idempotency key, which issues two numbers for one sale.

## Notes for reviewers

- The docs domain expressjs.com is not on the allowlist yet.
- CGST Rule 46(b) wording was checked on the CBIC tax information portal; the April-to-March financial year behind the `2026-27` example was not checked against an official source.
- Article 226(2) wording was checked in the European Commission's 2011 explanatory notes (which also allow series per branch or type of supply), not on EUR-Lex. Whether a member state requires gapless numbering is national law and was not checked.
- The Drizzle note that `db` inside a transaction callback runs outside the transaction is inferred from how pooled connections work; the Drizzle docs do not state it.
- That a Repeatable Read claim fails with 40001 on a concurrent claim is inferred from the general update rule in the isolation docs; the docs do not state it for ON CONFLICT. The card avoids this by claiming in Read Committed.
