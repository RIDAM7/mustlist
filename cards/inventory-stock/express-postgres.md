---
id: inventory-stock/express-postgres
title: Inventory stock levels that stay correct in an Express + Postgres app
topic: inventory-stock
stack: [express, postgres, typescript]
summary: >-
  Write each stock change as a document, append-only movement rows and a
  cached balance update in one transaction. Change balances with a guarded SQL
  delta backed by a CHECK, lock items in id order, reverse instead of deleting,
  and test concurrent sales of the last unit.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [retail-pos, e-commerce, wholesale, inventory-management, erp, marketplace]
  not_for: [digital-goods-without-stock-limits, lot-serial-or-expiry-tracking]
related:
  - document-numbering/express-postgres
  - invoice-totals/express-postgres
  - multi-tenancy/express-postgres
  - roles-permissions/express-postgres
  - idempotency-keys/nextjs-postgres
  - db-migrations/node-postgres
  - connection-pooling/nextjs-postgres

checklist:
  - id: one-transaction
    lens: data
    level: must
    text: Write the document, its lines, its stock movements and the balance updates in one transaction on one client, so they commit or roll back together.
    why: A crash between steps otherwise leaves a sale without its stock move, or a balance that no longer matches the ledger.
  - id: append-only-ledger
    lens: data
    level: must
    text: Record every change as an append-only movement row (item, location, signed quantity, document, user, reason, time); never update or delete one, even when splitting a document.
    why: The ledger is the audit trail of who changed stock, when and why.
  - id: guarded-delta
    lens: data
    level: must
    text: "Change balances only with an SQL delta, `SET qty = qty + $d WHERE … AND qty + $d >= 0 RETURNING qty`, backed by `CHECK (qty >= 0)`; never read, compute in JS and write back."
    why: In Read Committed a concurrent UPDATE waits, then re-checks its WHERE on the new row, so two sales cannot both take the last unit.
  - id: sorted-locking
    lens: performance
    level: must
    text: Net the lines per item and location, then update balances one row at a time in ascending id order, in every code path.
    why: Postgres advises taking locks in a consistent order to avoid deadlocks; netting also checks the guard against the real total.
  - id: one-write-path
    lens: data
    level: must
    text: Send every stock write (sale, purchase, return, transfer, count, reservation, import) through one module that uses the guarded statement; no path reads balances unlocked and then writes.
    why: When some paths lock and others do not, reservations can exceed stock.
  - id: reverse-not-delete
    lens: data
    level: must
    text: Cancel a posted document with reversing movements and set voided_at, voided_by and void_reason; archive items instead of deleting them.
  - id: edit-with-delta
    lens: ux
    level: must
    text: "Stock edit forms send a delta, or the quantity the user saw for a compare-and-set (`WHERE qty = $seen`); never write an absolute value."
    why: An absolute write silently erases a sale that landed between page load and save.
  - id: stock-count
    lens: data
    level: must
    text: Post a stock count by locking the balance FOR UPDATE, writing one movement for counted minus current, and storing both quantities on the count line.
  - id: exact-quantities
    lens: data
    level: must
    text: Store quantities as numeric(12,3) or integer thousandths, never float types or JS floats, and reject inputs with more decimals than the unit allows.
    why: Floats are inexact, and numeric silently rounds extra decimals to the column's scale.
  - id: negative-policy
    lens: ux
    level: must
    text: Make negative stock an explicit setting; either block the sale with 409 and the available quantity, or allow it and flag the item for a count.
    why: A shop that sells before goods are booked in needs the sale to go through; most others must never oversell.
  - id: tenant-scope
    lens: security
    level: must
    text: Put tenant_id in every balance and movement key and WHERE clause, taken from the session, never from the request body.
  - id: adjust-permission
    lens: security
    level: must
    text: Require a separate permission and a reason for manual adjustments, counts and voids, and record the user on every movement.
  - id: cost-per-movement
    lens: data
    level: should
    text: If stock is valued, store unit cost on each inbound movement and compute the chosen cost formula from it; never just overwrite the item's cost with the last price.
  - id: invariant-check
    lens: data
    level: should
    text: Run a scheduled check that every balance equals the sum of its movements, and alert on any difference.
  - id: snapshot-backups
    lens: data
    level: should
    text: Back up and export with pg_dump or one REPEATABLE READ transaction, never table by table in separate transactions.
    why: pg_dump exports one consistent snapshot; separate exports can pair a ledger and balances from different moments.

decisions:
  - id: negative-stock
    question: When a sale needs more than the recorded stock, should it be refused or allowed?
    options:
      - { id: block-negative, label: "Refuse it (stock can never go below zero)", points_to: ledger-balance }
      - { id: allow-negative, label: "Allow it and flag the item (goods are sold before they are booked in)" }
    default: block-negative
  - id: reservations
    question: Should open orders reserve stock before they are paid or shipped?
    options:
      - { id: no-reservations, label: "No, stock moves only when the sale is posted" }
      - { id: reserve-stock, label: "Yes, track a reserved quantity per item" }
    default: no-reservations
  - id: locations
    question: Is stock kept in one place or in several shops, warehouses or vans?
    options:
      - { id: one-location, label: "One location" }
      - { id: many-locations, label: "Several; key balances by item and location and record transfers" }
    default: one-location
  - id: units
    question: Are any items sold in fractional units, such as metres of cloth or kilograms?
    options:
      - { id: whole-units, label: "No, whole units only" }
      - { id: decimal-units, label: "Yes, quantities need up to three decimals" }
    default: whole-units
  - id: valuation
    question: Does the app need a stock value or cost of goods sold, and with which cost formula?
    options:
      - { id: quantity-only, label: "No, quantities only" }
      - { id: weighted-average, label: "Weighted average cost" }
      - { id: fifo, label: "First in, first out (FIFO)" }
      - { id: last-cost, label: "Last purchase cost (simple, but misstates value when prices change)" }
  - id: corrections
    question: Can a document be edited after it has moved stock?
    options:
      - { id: reverse-only, label: "No: edit drafts freely; after posting, cancel with a reversal and post again" }
      - { id: edit-posts-difference, label: "Yes: an edit posts the difference as new movements and keeps the old ones" }
    default: reverse-only

options:
  - id: ledger-balance
    name: Movement ledger plus guarded balance rows
    best_fit_when:
      - Several tills, web orders or staff can change the same item at once
      - You need an audit trail of who changed stock, when and why
      - Current stock must be a single-row read
    avoid_when:
      - One item takes so many sales per second that its balance row becomes a queue
    tradeoffs:
      - Two writes per line (movement and balance) and an invariant to check
      - Every write path must use the same guarded statement
  - id: serializable-retry
    name: Serializable transactions with automatic retry
    best_fit_when:
      - Stock rules span rows that one guarded UPDATE cannot express, such as kits or cross-location reservations
    avoid_when:
      - A request cannot be retried safely from the start
    tradeoffs:
      - Every write path must retry on errors 40001 and 40P01
      - More transactions abort as contention rises
  - id: ledger-only
    name: Ledger only, balance computed with SUM
    best_fit_when:
      - Low volume, negative stock is allowed, and you want one source of truth
    avoid_when:
      - Sales must be refused when stock runs out, because a SUM cannot be guarded without locking
    tradeoffs:
      - Stock reads slow down as the ledger grows unless you add period snapshots
  - id: external-erp
    name: Stock owned by an existing ERP or inventory system
    examples: [ERPNext, Odoo, NetSuite]
    best_fit_when:
      - The business already runs a system that owns stock
    avoid_when:
      - Sales must keep working when that system's API is down
    tradeoffs:
      - Every sale depends on another system's API and its concurrency rules
      - You still need idempotent calls and reconciliation
recommended: ledger-balance

versions:
  - package: postgresql
    range: ">=14.0.0"
    notes:
      - "In Read Committed (the default), an UPDATE that meets a row changed by another transaction waits, then re-checks its WHERE on the new version, so the guard holds."
      - "In Repeatable Read or Serializable the same conflict fails with 40001; retry the whole transaction. Deadlocks are detected after `deadlock_timeout` (1 s by default) and one transaction fails with 40P01."
      - "`numeric(p, s)` rounds extra decimals to the scale without an error; only too many integer digits raise one."
    docs: https://www.postgresql.org/docs/current/transaction-iso.html
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "Run BEGIN to COMMIT on one client from `pool.connect()` and release it in `finally`; never run a transaction through `pool.query`."
      - "numeric and bigint values arrive as strings: do quantity maths in SQL or in integer thousandths, never with `parseFloat`. `rowCount` 0 means the guard refused."
    docs: https://node-postgres.com/features/transactions
  - package: drizzle-orm
    range: ">=0.45.0 <1.0.0"
    notes:
      - "`numeric()` maps to a string; `numeric({ mode: 'number' })` converts with `Number()` and loses exactness."
      - "The transactions guide reads a balance and checks it in JS before updating, which races in Read Committed: put the guard in the UPDATE's `where` with `sql` and use `.returning()`."
    docs: https://orm.drizzle.team/docs/transactions
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Errors thrown in async handlers reach the error middleware; map insufficient stock and Postgres 23514 to 409 there."
      - "`req.body` is undefined until a body parser such as `express.json()` runs; validate quantities with a schema before any query."
    docs: https://expressjs.com/en/guide/migrating-5.html

verify:
  - id: last-unit-race
    lens: data
    type: integration
    check: With 1 unit in stock, 8 concurrent sales of 1 unit end with exactly 1 sale committed and 7 refused with 409 (or, when negative stock is allowed, all 8 committed and the balance at -7).
  - id: opposite-order-no-deadlock
    lens: performance
    type: integration
    check: Two concurrent sales that list the same two items in opposite orders both finish without a deadlock error.
  - id: refused-line-rolls-back
    lens: data
    type: integration
    check: When the last line of a sale is refused, no document, line, movement or balance change from that sale remains.
  - id: ledger-invariant
    lens: data
    type: integration
    check: After a random concurrent mix of sales, purchases, cancels and counts, every balance equals the sum of its movements.
  - id: cancel-reverses
    lens: data
    type: integration
    check: Cancelling a posted sale restores the balance, adds reversing movements, sets voided_at, voided_by and void_reason, and deletes no row.
  - id: edit-no-lost-update
    lens: ux
    type: integration
    check: Saving a stock edit form after a sale landed since the page loaded keeps that sale, either by applying a delta or by returning a conflict.
  - id: count-posts-difference
    lens: data
    type: integration
    check: A count of 7 against a balance of 10 writes one movement of -3, leaves the balance at 7, and stores both quantities on the count line.
  - id: decimal-exact
    lens: data
    type: integration
    check: Ten sales of 0.1 m from 1.000 m leave exactly 0.000, and a quantity of 0.0005 m is rejected with 400 instead of being rounded.
  - id: ledger-immutable
    lens: security
    type: integration
    check: The application's database role gets a permission error when it tries to UPDATE or DELETE a movement row.
  - id: tenant-and-permission
    lens: security
    type: integration
    check: Tenant A cannot read or change tenant B's balances even with B's item ids, and a user without the adjust permission gets 403 for adjustments, counts and voids.

sources:
  - { title: "PostgreSQL: Transaction isolation (Read Committed re-check, serialization failures)", url: "https://www.postgresql.org/docs/current/transaction-iso.html" }
  - { title: "PostgreSQL: Explicit locking (row locks, deadlocks)", url: "https://www.postgresql.org/docs/current/explicit-locking.html" }
  - { title: "PostgreSQL: Lock management (deadlock_timeout)", url: "https://www.postgresql.org/docs/current/runtime-config-locks.html" }
  - { title: "PostgreSQL: UPDATE", url: "https://www.postgresql.org/docs/current/sql-update.html" }
  - { title: "PostgreSQL: SELECT locking clause (FOR UPDATE)", url: "https://www.postgresql.org/docs/current/sql-select.html" }
  - { title: "PostgreSQL: Constraints (CHECK, foreign keys)", url: "https://www.postgresql.org/docs/current/ddl-constraints.html" }
  - { title: "PostgreSQL: Numeric types", url: "https://www.postgresql.org/docs/current/datatype-numeric.html" }
  - { title: "PostgreSQL: Error codes", url: "https://www.postgresql.org/docs/current/errcodes-appendix.html" }
  - { title: "PostgreSQL: GRANT", url: "https://www.postgresql.org/docs/current/sql-grant.html" }
  - { title: "PostgreSQL: pg_dump (consistent exports)", url: "https://www.postgresql.org/docs/current/app-pgdump.html" }
  - { title: "node-postgres: Transactions", url: "https://node-postgres.com/features/transactions" }
  - { title: "node-postgres: Result (rowCount)", url: "https://node-postgres.com/apis/result" }
  - { title: "pg-types README (int8 returned as string)", url: "https://github.com/brianc/node-pg-types" }
  - { title: "Drizzle ORM: Transactions", url: "https://orm.drizzle.team/docs/transactions" }
  - { title: "Drizzle ORM: PostgreSQL column types (numeric modes)", url: "https://orm.drizzle.team/docs/column-types/pg" }
  - { title: "Express: Migrating to Express 5", url: "https://expressjs.com/en/guide/migrating-5.html" }
---

## Why this approach

Stock is a running total that tills, web orders and staff change at the same time, so the rule "never sell what is not there" has to be enforced by the database, not by app code that reads, decides and writes back. An append-only movement ledger records who changed what and why, and a cached balance row per item and location gives a fast read and one row to guard: a single UPDATE carries the delta and the availability check, in the same transaction as the document. Postgres re-checks that WHERE after waiting for a concurrent update, so the last unit is sold once. Choose Serializable transactions with retries when a rule spans many rows, a ledger with SUM only when negative stock is allowed and volume is low, and an existing ERP when it already owns stock.

## Lenses

### Security

Every balance, movement and document row carries tenant_id from the session, in every key and WHERE clause. Adjustments, counts and voids change stock value as well as quantity, so put them behind their own permission, require a reason, and record the user on each movement. Grant the application's database role only INSERT and SELECT on the movement table, so a bug cannot rewrite history; run migrations as a separate owner role. Validate quantities at the API (positive, within the unit's decimals and a sane maximum) and ignore any balance or cost the client sends. Protect sale and purchase POSTs with an idempotency key, because a retried request otherwise moves stock twice.

### Performance & latency

A sale locks one balance row per item until COMMIT, so sales of a popular item queue behind each other. Validate and price before BEGIN, send receipts, emails and payment calls after COMMIT, and `SET LOCAL lock_timeout` so a stuck transaction fails fast. Lock in one order everywhere:

```ts
const moves = netByItem(lines).sort((a, b) => (a.itemId < b.itemId ? -1 : 1));
for (const m of moves) {
  const res = await client.query(
    `UPDATE stock_balances SET qty = qty + $3
     WHERE tenant_id = $1 AND item_id = $2 AND qty + $3 >= 0
     RETURNING qty`,
    [tenantId, m.itemId, m.delta],
  );
  if (res.rowCount === 0) throw new InsufficientStock(m.itemId); // ROLLBACK, then 409
  await client.query(
    `INSERT INTO stock_movements (tenant_id, item_id, doc_id, delta, user_id)
     VALUES ($1, $2, $3, $4, $5)`, [tenantId, m.itemId, docId, m.delta, userId]);
}
```

Read stock from the balance row by primary key, never by summing the ledger per request.

### UX flows

Show available stock on the sale screen as a hint; the guarded UPDATE decides. When it refuses, answer 409 listing each short item and its available quantity, keep the cart, and let the user reduce or remove the line. If negative stock is allowed, complete the sale, show a warning, and list negative items for the next count. A stock edit that conflicts shows the current quantity and asks again. Cancelling asks for a reason. The count screen shows current, counted and difference before posting, and each item's history lists its movements with document, user and reason. For decimal units, show the unit and allowed decimals next to the input.

### Data model

```sql
CREATE TABLE stock_balances (
  tenant_id uuid NOT NULL, item_id uuid NOT NULL, location_id uuid NOT NULL,
  qty numeric(12,3) NOT NULL DEFAULT 0 CHECK (qty >= 0), -- omit when negative is allowed
  reserved numeric(12,3) NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  PRIMARY KEY (tenant_id, item_id, location_id)
);
CREATE TABLE stock_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL, item_id uuid NOT NULL REFERENCES items,
  location_id uuid NOT NULL, doc_type text NOT NULL, doc_id uuid NOT NULL,
  delta numeric(12,3) NOT NULL CHECK (delta <> 0), unit_cost numeric(14,4),
  user_id uuid NOT NULL, reason text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON stock_movements (tenant_id, item_id, created_at);
```

Purchases create missing balance rows with INSERT … ON CONFLICT DO UPDATE. Reservations guard on `qty - reserved >= $n`. A transfer is one document with two movements. numeric(12,3) holds up to 999,999,999.999; integer thousandths in a bigint avoid decimal parsing entirely.

### Cost

The costs are rows and lock waits, not services. The ledger grows by one row per document line, about 3.7 million rows a year at 10,000 lines a day, which an indexed Postgres table handles easily. If history reports slow down, add monthly closing balances instead of deleting movements. The invariant check sums the whole ledger, so run it at night, on a replica, or only for items moved since the last run. The expensive failures are business ones: refunds for oversold orders, write-offs found at stock-take, and adjustments nobody can explain.

## Common mistakes

- Checking stock with a plain SELECT (no FOR UPDATE) and then running a separate UPDATE: two requests both pass the check, even inside one transaction.
- Creating balance rows with SELECT-then-INSERT, so the first two purchases of a new item race; use INSERT … ON CONFLICT.
- Holding the stock transaction open across a PDF render, email or payment call, so every sale of that item waits.
- Comments or docs claiming oversells are refused while an import, admin edit or reservation path skips the guard.
- Retrying a failed sale request without an idempotency key, which moves stock twice.
- Treating negative stock as a bug in a shop that sells before goods are booked in, so staff work around the system.

## Notes for reviewers

- The docs domain expressjs.com is not on the allowlist yet.
- `numeric()` returning a string in Drizzle is confirmed in the drizzle-orm source (pg-core numeric column), not stated on the docs page; `mode: 'number'` appears in the docs.
- pg returning numeric as a string is confirmed from the pg-types parser list (no parser for OID 1700); the README only states it for int8.
- The 3.7 million rows a year figure is arithmetic (10,000 × 365), not a benchmark.
- Cost formulas: the decision lists weighted average and FIFO; check whether the card should cite IAS 2 (the standard's text on ifrs.org needs a subscription).
