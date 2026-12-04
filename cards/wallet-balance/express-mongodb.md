---
id: wallet-balance/express-mongodb
title: Wallet balances that cannot be double-spent in an Express + MongoDB app
topic: wallet-balance
stack: [express, mongodb, mongoose, typescript]
summary: >-
  Debit with one guarded $inc (balance $gte amount) and write it, an
  insert-only ledger entry and the business change in one MongoDB transaction.
  Key every entry with a unique index, take integer amounts from the server,
  and test concurrent spends.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [games-and-tournaments, loyalty-points, prepaid-credits, usage-credits, marketplace, community-app]
  not_for: [regulated-e-money-or-bank-accounts, crypto-custody]
related:
  - capacity-booking/express-mongodb
  - idempotency-keys/nextjs-postgres
  - inventory-stock/express-postgres
  - payments-webhooks/nextjs-postgres
  - roles-permissions/express-postgres
  - scheduled-jobs/node-postgres

checklist:
  - id: guarded-inc
    lens: data
    level: must
    text: "Debit with one conditional update, filter `{ _id, balance: { $gte: amount } }` with `$inc: { balance: -amount }`, and treat no match as insufficient funds; never read, check and `save()`."
    why: MongoDB applies a single-document write atomically and re-checks its filter for parallel updates, so two debits cannot both spend the last coins.
  - id: one-transaction
    lens: data
    level: must
    text: Write the balance change, its ledger entry and the business change (match joined, order paid) in one `connection.transaction()`, passing `{ session }` to every operation.
    why: Separate writes leave balance, ledger and match out of step when the process dies between them.
  - id: append-only-ledger
    lens: data
    level: must
    text: Record every change as an insert-only ledger document with user, type enum, signed amount, balanceAfter, reference, actor and reason; correct mistakes with a reversing entry.
    why: The ledger is the source of truth and the audit trail; the cached balance can be rebuilt from it.
  - id: unique-ledger-keys
    lens: data
    level: must
    text: Put unique indexes on the ledger for (userId, idempotencyKey) and (userId, type, refId), so a retried request or a re-run job hits a duplicate key error instead of paying twice.
    why: The driver retries a write once after a network error; it cannot recognise a client resubmitting or a job restarting.
  - id: server-side-amounts
    lens: security
    level: must
    text: Take userId from the session, and fees, prices and rewards from a server-side catalog or the match record; never from the request body.
    why: A client that can send its own fee can send a negative one and be credited.
  - id: validate-amounts
    lens: security
    level: must
    text: Validate every number the client sends with a schema as a positive safe integer before any query; reject strings, zero, negatives and fractions with 400.
    why: Mongoose casts '50' to 50 and true to 1 on Number paths, and in JS `balance += '50'` concatenates strings.
  - id: integer-units
    lens: data
    level: must
    text: Store balances and amounts as integers in the smallest unit (coins, cents). Use Decimal128 only for fractional money, with a decimal library; never JS floats.
    why: MongoDB's monetary data guide warns that binary floating point cannot represent decimal fractions exactly.
  - id: settle-with-credit
    lens: data
    level: must
    text: "Settle matches, refunds and rewards by changing their state with a conditional update (`status: 'live'` to `'settled'`) in the same transaction as the credit; never credit first and mark later."
    why: A crash between a credit and its flag repeats the credit on the next run, and check-then-set lets two reports both pay.
  - id: audited-adjustments
    lens: security
    level: must
    text: Allow manual balance changes only with a separate permission and a required reason, written as `adjustment` ledger entries that record the actor and the old and new balance.
  - id: insert-only-role
    lens: security
    level: should
    text: Give the application's database user insert and find on the ledger collection, but not update or remove.
    why: A bug or an injected query then cannot rewrite history.
  - id: no-side-effects
    lens: performance
    level: must
    text: Keep HTTP calls, emails and push notifications out of the transaction callback, which can run more than once; send them after commit or from an outbox.
  - id: insufficient-409
    lens: ux
    level: must
    text: Answer insufficient funds with 409, the balance and the price, and replay the stored result when a request repeats an idempotency key.
  - id: db-floor
    lens: data
    level: should
    text: "Add a collection validator such as `{ balance: { $gte: 0 } }` (or the credit limit) as a backstop, because Mongoose `min` and update validators do not run on `$inc`."
  - id: reconcile
    lens: data
    level: should
    text: Run a scheduled check that every cached balance equals the sum of its ledger entries, and alert on any difference.

decisions:
  - id: deployment
    question: Does the app run on a replica set or Atlas, or on a standalone mongod that you cannot change?
    options:
      - { id: replica-set, label: "Replica set, sharded cluster or Atlas (transactions available)", points_to: ledger-transaction }
      - { id: standalone, label: "Standalone mongod (no transactions)", points_to: single-document }
    default: replica-set
  - id: units
    question: What does a balance hold?
    options:
      - { id: whole-units, label: "Whole coins, points or credits" }
      - { id: minor-units, label: "Money, stored as integer minor units such as cents" }
      - { id: decimal-money, label: "Money with sub-cent precision (Decimal128 and a decimal library)" }
    default: whole-units
  - id: negative-balance
    question: Can a balance ever go below zero?
    options:
      - { id: never-negative, label: "No, refuse any spend larger than the balance" }
      - { id: credit-limit, label: "Yes, down to a credit limit (guard with `balance: { $gte: amount - limit }`)" }
    default: never-negative
  - id: adjustments
    question: Who may change balances by hand?
    options:
      - { id: admins-with-reason, label: "Admins with an adjust permission, a required reason and an audit entry" }
      - { id: two-person, label: "Support proposes, a second admin approves" }
      - { id: system-only, label: "Nobody; only purchases, fees, rewards and refunds move balances" }
    default: admins-with-reason
  - id: expiry
    question: Do credits expire?
    options:
      - { id: no-expiry, label: "No" }
      - { id: expiring-grants, label: "Yes; track each grant with expiresAt, spend the oldest first and post expiry as ledger entries" }
    default: no-expiry

options:
  - id: ledger-transaction
    name: Insert-only ledger plus cached balance in one transaction
    best_fit_when:
      - You run a replica set, a sharded cluster or Atlas
      - A debit must change the balance, the ledger and other documents such as a match or order together
      - You need an audit trail with balance-after snapshots
    avoid_when:
      - The deployment is a standalone mongod you cannot convert to a replica set
    tradeoffs:
      - Concurrent transactions on one wallet abort with write conflicts and are retried, so callbacks must be short and free of side effects
      - A transaction must finish within its lifetime limit (60 seconds by default)
  - id: single-document
    name: Guarded $inc on one document with embedded operation keys
    best_fit_when:
      - A standalone mongod, where transactions are unavailable
      - Each operation changes one wallet and nothing else
    avoid_when:
      - The balance and another document, such as a match or a second wallet, must change together
      - The ledger must never lag behind the balance
    tradeoffs:
      - "Recent keys live in the wallet (`$push` with `$each` and `$slice`), so duplicates are caught only within that window"
      - The ledger entry is written after the `$inc` and must be reconciled from the embedded keys
recommended: ledger-transaction

versions:
  - package: mongoose
    range: ">=9.0.0 <10.0.0"
    notes:
      - "Pass `{ session }` to every query in `connection.transaction()`, or set `mongoose.set('transactionAsyncLocalStorage', true)`; run operations one at a time, as parallel operations in a transaction are not supported."
      - "Update validators, including `min`, ignore `$inc`, and Number paths cast `'50'` and `true` to numbers: validate amounts before any query."
      - "`findOneAndUpdate` returns null when the guard fails; use `returnDocument: 'after'` (`new` is deprecated since 9.2). `Model.create()` accepts options only with an array of docs."
      - "`unique: true` builds an index and is not a validator; turn autoIndex off in production and create the ledger's unique indexes in a migration."
    docs: https://mongoosejs.com/docs/transactions.html
  - package: mongodb-server
    range: ">=7.0.0"
    notes:
      - "Single-document writes are atomic, and each parallel update re-checks its filter, so a guarded `$inc` needs no transaction."
      - "Transactions need a replica set or sharded cluster (a standalone rejects them) and must finish within 60 s by default (`transactionLifetimeLimitSeconds`)."
      - "A transaction that writes a document changed since its snapshot aborts with a TransientTransactionError; the callback API retries by running the whole callback again."
      - "The default write concern is majority except in some arbiter setups; a `w: 1` commit can roll back on failover."
    docs: https://www.mongodb.com/docs/manual/core/transactions-production-consideration/
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Errors thrown in async handlers reach the error middleware: map insufficient funds to 409, duplicate key errors to a replay, and validation errors to 400 there."
      - "`req.body` is undefined until `express.json()` runs; never spread it into a Mongoose filter or update."
    docs: https://expressjs.com/en/guide/error-handling.html

verify:
  - id: concurrent-spend
    lens: data
    type: integration
    check: With a balance of 100, ten concurrent debits of 30 end with exactly three committed, seven refused with 409, a balance of 10 and three ledger entries.
  - id: same-key-once
    lens: data
    type: integration
    check: Sending one debit twice with the same idempotency key, in sequence and concurrently, moves coins once and returns the first result both times.
  - id: crash-rolls-back
    lens: data
    type: integration
    check: An error thrown after the `$inc` but before the ledger insert or match update commits nothing; balance, ledger and match are unchanged.
  - id: bad-amounts-400
    lens: security
    type: integration
    check: "Amounts of -50, 0, 1.5, '50', true and 2^53 are rejected with 400 before any write, and a fee or reward sent by the client is ignored in favour of the server's value."
  - id: settle-once
    lens: data
    type: integration
    check: Running the refund job twice, killing it mid-run and restarting it, or reporting one match result twice, credits each refund or reward exactly once.
  - id: ledger-invariant
    lens: data
    type: integration
    check: After a random concurrent mix of debits, credits, refunds and adjustments, every cached balance equals the sum of its ledger entries and the latest balanceAfter.
  - id: adjust-audited
    lens: security
    type: integration
    check: A user without the adjust permission gets 403, an adjustment without a reason gets 400, and a valid one writes an entry with actor, reason, old and new balance.
  - id: no-cross-user
    lens: security
    type: integration
    check: A user cannot debit, refund or read another user's wallet by sending another userId or wallet id, and the app's database user cannot update or delete a ledger entry.
  - id: validator-floor
    lens: data
    type: integration
    check: A direct `$inc` that would take a balance below zero (or below the credit limit) is rejected by the collection validator.
  - id: shortfall-ux
    lens: ux
    type: e2e
    check: When funds are short, the user sees the price and balance, nothing is charged, and the same action succeeds after a top-up.

sources:
  - { title: "MongoDB: Atomicity and transactions (single-document atomicity, parallel updates)", url: "https://www.mongodb.com/docs/manual/core/write-operations-atomicity/" }
  - { title: "MongoDB: Model data for atomic operations", url: "https://www.mongodb.com/docs/manual/tutorial/model-data-for-atomic-operations/" }
  - { title: "MongoDB: Transactions", url: "https://www.mongodb.com/docs/manual/core/transactions/" }
  - { title: "MongoDB: Transactions production considerations (deployments, lifetime, write conflicts)", url: "https://www.mongodb.com/docs/manual/core/transactions-production-consideration/" }
  - { title: "MongoDB: Drivers API for transactions (callback API retries)", url: "https://www.mongodb.com/docs/manual/core/transactions-in-applications/" }
  - { title: "MongoDB Node.js driver: Transactions", url: "https://www.mongodb.com/docs/drivers/node/current/crud/transactions/" }
  - { title: "MongoDB: Retryable writes", url: "https://www.mongodb.com/docs/manual/core/retryable-writes/" }
  - { title: "MongoDB: Write concern (implicit default)", url: "https://www.mongodb.com/docs/manual/reference/write-concern/" }
  - { title: "MongoDB: Specify validation with query operators", url: "https://www.mongodb.com/docs/manual/core/schema-validation/specify-query-expression-rules/" }
  - { title: "MongoDB: Specify validation level", url: "https://www.mongodb.com/docs/manual/core/schema-validation/specify-validation-level/" }
  - { title: "MongoDB: Unique indexes", url: "https://www.mongodb.com/docs/manual/core/index-unique/" }
  - { title: "MongoDB: Partial indexes (unique constraint scope)", url: "https://www.mongodb.com/docs/manual/core/index-partial/" }
  - { title: "MongoDB: Model monetary data", url: "https://www.mongodb.com/docs/manual/tutorial/model-monetary-data/" }
  - { title: "MongoDB: Privilege actions (insert, find, update, remove)", url: "https://www.mongodb.com/docs/manual/reference/privilege-actions/" }
  - { title: "MongoDB: $slice update modifier", url: "https://www.mongodb.com/docs/manual/reference/operator/update/slice/" }
  - { title: "Mongoose: Transactions", url: "https://mongoosejs.com/docs/transactions.html" }
  - { title: "Mongoose: Validation (update validators, unique is not a validator)", url: "https://mongoosejs.com/docs/validation.html" }
  - { title: "Mongoose: SchemaTypes (Number casting)", url: "https://mongoosejs.com/docs/schematypes.html" }
  - { title: "Mongoose: Migrating to 9", url: "https://mongoosejs.com/docs/migrating_to_9.html" }
  - { title: "Mongoose: Schemas guide (autoIndex in production)", url: "https://mongoosejs.com/docs/guide.html" }
  - { title: "Express: Error handling", url: "https://expressjs.com/en/guide/error-handling.html" }
  - { title: "Express: Migrating to Express 5", url: "https://expressjs.com/en/guide/migrating-5.html" }
  - { title: "OWASP Mass Assignment Cheat Sheet", url: "https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html" }
---

## Why this approach

Coins, points and credits are a running total that many requests change at once, so "never spend what is not there" has to be one MongoDB write, not app code that loads the user, compares and calls `save()`. A filter of `balance: { $gte: amount }` with `$inc` is atomic on one document, and MongoDB re-checks that filter for parallel updates, so the last coins are spent once. Putting that update, an insert-only ledger entry and the business change (joining a match, paying an order) in one transaction keeps them in step after a crash, and unique keys on the ledger stop retries and re-run jobs from paying twice. Use the single-document option only on a standalone mongod, where transactions are unavailable.

## Lenses

### Security

Every amount that moves coins is decided by the server: entry fees and prices come from a catalog or the match record, rewards from the recorded result, and the user from the session. Validate what the client does send (an item id, a quantity, an idempotency key) with a schema before Mongoose sees it; Mongoose casting turns `'-50'` into a number rather than rejecting it, so a negative fee would credit the payer. Never spread `req.body` into a filter, an update or `new Model()`, which is mass assignment. Put manual adjustments behind their own permission, require a reason, and show them in the user's history. Use a custom database role so the application can insert into the ledger but not rewrite it; run migrations under a separate user. Protect every spending endpoint with an idempotency key from the client, because mobile apps and proxies retry.

### Performance & latency

A debit is one transaction with three short writes:

```ts
await mongoose.connection.transaction(async (session) => {
  const wallet = await Wallet.findOneAndUpdate(
    { _id: userId, balance: { $gte: fee } },
    { $inc: { balance: -fee } },
    { session, returnDocument: 'after' },
  );
  if (!wallet) throw new InsufficientFunds(); // aborts; 409
  await Ledger.create([{ userId, type: 'entry_fee', amount: -fee, refId: matchId,
    idempotencyKey: key, balanceAfter: wallet.balance }], { session });
  const joined = await Match.updateOne(
    { _id: matchId, status: 'open', opponentId: null },
    { $set: { opponentId: userId } }, { session });
  if (joined.matchedCount === 0) throw new MatchTaken(); // refunds by rollback
});
```

Each wallet is a hot spot: concurrent transactions on it abort with write conflicts and the callback runs again, so validate and price before it starts. Read balances from the wallet document, never by summing the ledger per request.

### UX flows

Show the price and the current balance before the user confirms, and create one idempotency key per intent so a double tap or a retry does not charge twice. When the guard refuses, explain the shortfall and offer a top-up; nothing was charged. A repeated request shows the original result, not an error. The history lists each entry with type, amount, reference and balance after; a refund appears as its own entry next to the fee, never as a deleted fee. If credits expire, show the next expiry date and amount. Admin screens show who adjusted a balance, when and why.

### Data model

```ts
const ledgerSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  type: { type: String, required: true,
    enum: ['topup', 'entry_fee', 'reward', 'refund', 'adjustment'] },
  amount: { type: Number, required: true, validate: Number.isSafeInteger }, // signed
  balanceAfter: { type: Number, required: true },
  refId: String, idempotencyKey: String, actorId: Schema.Types.ObjectId, reason: String,
}, { timestamps: { createdAt: true, updatedAt: false } });
ledgerSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true,
  partialFilterExpression: { idempotencyKey: { $exists: true } } });
ledgerSchema.index({ userId: 1, type: 1, refId: 1 }, { unique: true,
  partialFilterExpression: { refId: { $exists: true } } });
ledgerSchema.index({ userId: 1, createdAt: -1 });
```

The partial filters matter: in a unique index, documents without the field all count as null, so a second keyless entry would collide. Catch a duplicate key error outside the transaction, load the existing entry and replay its result. The cached balance lives on a wallet or user document; validation level `strict` (the default) checks its validator on every update.

### Cost

The costs are documents and retries, not services. The ledger grows by one small document per balance change, about 18 million a year at 50,000 changes a day, which an indexed collection handles. Transactions need a replica set: Atlas clusters already are one, and MongoDB recommends three members for a self-hosted production set, about three times the server cost of a standalone. Write conflicts on busy wallets cost latency, not money. The expensive failures are double-spent coins, rewards paid twice and balances nobody can explain, which cost refunds, support time and trust.

## Common mistakes

- Loading the user, checking `user.balance >= fee` in JS and calling `save()`: two requests both pass, and the second save overwrites the first.
- Adding `min: 0` to the balance path and assuming it stops overspending.
- Starting a transaction but leaving `{ session }` off one operation, which then runs outside it and survives the rollback.
- Running the wallet, ledger and match writes with `Promise.all`, with or without a session.
- Defining a ledger type such as a win reward that no code path or test ever writes, so promised coins never arrive.
- Testing only against a standalone or in-memory server without a replica set, so transaction paths never run in CI.
- Showing an error for a retried request instead of the first result, so users pay again.

## Notes for reviewers

- Duplicate key errors are code 11000 (E11000); the error codes page lists DuplicateKey, but the fetched text did not show its number. The card avoids stating the number.
- The production considerations page says transactions need "a multiple node replica set"; a MongoDB staff forum answer says a single-node replica set works for development. Check before advising a single-node set for local tests.
- That a write conflict inside a transaction carries the TransientTransactionError label (so the callback API retries it) is from the drivers transactions specification and general knowledge; the docs describe the label and the retry but do not tie it to write conflicts in one sentence.
- The 120-second retry window of `withTransaction` is in the drivers specification and the PHP library docs, not the Node driver docs, so the card does not state it.
- The Mongoose compatibility page lists MongoDB 6.x to 8.x for Mongoose 9; MongoDB 9.0 (current since September 2026) is not listed yet.
- The single-document option (embedded keys with `$push`, `$each` and `$slice`) is a pattern built from documented operators, not a documented MongoDB recipe.
- 18 million a year is arithmetic (50,000 × 365), not a benchmark.
