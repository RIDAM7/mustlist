---
id: capacity-booking/express-mongodb
title: Limited places and waitlists without overbooking in Express + MongoDB
topic: capacity-booking
stack: [express, mongodb, mongoose, typescript]
summary: >-
  Claim a place with one update whose filter checks status and free space,
  keep one registration per user behind a unique index, and write both in one
  transaction. Promote the waitlist in the cancel's transaction, and tell
  full, closed and already booked apart.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [events, tournaments, classes-and-courses, appointments, limited-drops, waitlists]
  not_for: [overlapping-time-range-calendars, stock-across-many-locations]
related:
  - wallet-balance/express-mongodb
  - inventory-stock/express-postgres
  - idempotency-keys/nextjs-postgres
  - roles-permissions/express-postgres
  - scheduled-jobs/node-postgres
  - rate-limiting/nextjs-postgres

checklist:
  - id: guarded-claim
    lens: data
    level: must
    text: "Claim a place with one conditional update on the event, filter `{ _id, status: 'open', $expr: { $lt: ['$taken', '$capacity'] } }` with `$inc: { taken: 1 }`; no match means refused."
    why: MongoDB re-checks the filter for each parallel update, so the last place is taken once; counting registrations and then inserting lets both requests in.
  - id: unique-registration
    lens: data
    level: must
    text: Keep one registration per (eventId, userId), or (eventId, teamId), behind a unique index, and change its status on cancel or re-join instead of inserting another.
  - id: one-transaction
    lens: data
    level: must
    text: Write the counter change and the registration in one `connection.transaction()`, passing `{ session }` to each operation, so a refused or failed step undoes both.
  - id: one-claim-path
    lens: data
    level: must
    text: Send every path that fills a place (sign-up, organiser approval, admin add, invite, waitlist promotion, import) through the same guarded claim.
    why: An approval screen that skips the capacity check overbooks without any error.
  - id: explain-refusal
    lens: ux
    level: must
    text: When the claim matches nothing, read the event and registration to answer 404 (no event) or 409 with a reason code (full, closed, already-registered); map duplicate key errors to 409, never 500.
  - id: approver-scope
    lens: security
    level: must
    text: Authorise organiser actions against the specific event or team by putting `ownerId` or a membership check in the update filter, not only by checking a role.
    why: With a role check alone, any team owner can approve or remove another team's requests (OWASP API1).
  - id: waitlist-promotion
    lens: data
    level: must
    text: "On cancellation, in the same transaction, promote the oldest waitlisted entry with `findOneAndUpdate` sorted by `{ createdAt: 1, _id: 1 }`; decrement `taken` only if nobody is waiting."
    why: A find followed by a separate update lets two cancellations promote the same person; MongoDB's sort is not stable without a unique field.
  - id: no-side-effects
    lens: performance
    level: must
    text: Send confirmations, payment calls and webhooks after commit or from an outbox, never inside the transaction callback, which can run more than once.
  - id: capacity-edit
    lens: data
    level: must
    text: "Let organisers lower capacity only to at least the number taken (filter `{ _id, taken: { $lte: newCapacity } }`), or move the excess to the waitlist explicitly."
  - id: timed-holds
    lens: data
    level: should
    text: If places are held during payment, store holds with expiresAt, release expired ones with a job that flips status and decrements `taken` in one transaction, and confirm only unexpired holds.
    why: A TTL index deletes documents without running app code, so on its own it never gives a place back.
  - id: user-limits
    lens: security
    level: should
    text: Enforce per-user limits (one place per event, N per drop) in the database, through the unique index or a per-user counter guarded the same way.
  - id: bot-protection
    lens: security
    level: should
    text: Require sign-in and rate-limit claims per user and IP for high-demand events, so a script cannot take most places.
    why: OWASP API6 lists booking most of the seats on a flight as an abuse of a sensitive business flow.
  - id: invariant-check
    lens: data
    level: should
    text: Run a scheduled check that each event's `taken` equals its count of held and confirmed registrations and never exceeds capacity; alert on differences.

decisions:
  - id: list-size
    question: How large can one event's list get, and does each place need its own record?
    options:
      - { id: large-list, label: "Hundreds or more, with statuses, holds, waitlists or history", points_to: counter-registrations }
      - { id: small-roster, label: "A small capped list, such as a team roster or a 64-player bracket", points_to: embedded-array }
      - { id: numbered-slots, label: "Numbered seats or fixed appointment times that people pick", points_to: slot-documents }
    default: large-list
  - id: deployment
    question: Does the app run on a replica set or Atlas, or on a standalone mongod?
    options:
      - { id: replica-set, label: "Replica set, sharded cluster or Atlas (transactions available)", points_to: counter-registrations }
      - { id: standalone, label: "Standalone mongod (no transactions; each claim must touch one document)", points_to: embedded-array }
    default: replica-set
  - id: waitlist
    question: What happens when a place frees up?
    options:
      - { id: no-waitlist, label: "Nothing; the place is open to anyone again" }
      - { id: auto-promote, label: "The oldest waitlisted person gets it automatically" }
      - { id: offer-then-expire, label: "The next person gets a hold to confirm within a set time" }
    default: auto-promote
  - id: holds
    question: Must a place be held while the user pays or completes a form?
    options:
      - { id: no-holds, label: "No, booking confirms immediately" }
      - { id: timed-holds, label: "Yes, hold it for a set number of minutes, then release it" }
    default: no-holds
  - id: approval
    question: Do organisers approve requests before a place is taken?
    options:
      - { id: auto-confirm, label: "No, a successful claim confirms the place" }
      - { id: organiser-approval, label: "Yes; requests wait, and approval runs the same guarded claim" }
    default: auto-confirm
  - id: per-user
    question: How many places can one user or team take?
    options:
      - { id: one-place, label: "One per event (the unique index enforces it)" }
      - { id: several-places, label: "Up to a limit, guarded by a per-user counter" }
    default: one-place

options:
  - id: counter-registrations
    name: Event counter plus a registrations collection, in one transaction
    best_fit_when:
      - Events with hundreds or thousands of places
      - Registrations need statuses, holds, waitlists or their own queries
      - You run a replica set, a sharded cluster or Atlas
    avoid_when:
      - The deployment is a standalone mongod without transactions
    tradeoffs:
      - Two writes per booking, and a counter that must match the registrations
      - Every booking writes the event document, so a rush causes write conflicts and retries
  - id: embedded-array
    name: Embedded registrations array guarded with $expr and $size
    best_fit_when:
      - Small capped lists such as team rosters, classes or brackets
      - A standalone mongod, where one document update needs no transaction
    avoid_when:
      - Lists that can reach thousands of entries or keep history (documents are capped at 16 MiB)
      - You need to query registrations across events
    tradeoffs:
      - "Duplicate checks need `'registrations.userId': { $ne: userId }` in the filter, because $addToSet compares whole subdocuments"
      - Each booking rewrites one growing document
  - id: slot-documents
    name: Pre-created slot documents claimed one at a time
    best_fit_when:
      - Numbered seats, appointment times or bracket positions
      - Users pick a specific slot
    avoid_when:
      - Capacity is a plain number that organisers change often
    tradeoffs:
      - All slots are created up front and must follow capacity changes
      - "Claim with `findOneAndUpdate({ _id: slotId, status: 'free' }, …)`; taking several slots at once needs a transaction"
recommended: counter-registrations

versions:
  - package: mongoose
    range: ">=9.0.0 <10.0.0"
    notes:
      - "`findOneAndUpdate` returns null when the guarded filter matches nothing; use `returnDocument: 'after'` (`new` is deprecated since 9.2)."
      - "Update pipelines, needed for `$setUnion` or `$size` inside an update, throw unless `updatePipeline: true`; `$expr` in the filter needs no option."
      - "Pass `{ session }` to every operation in `connection.transaction()` (or enable `transactionAsyncLocalStorage`) and never run them in parallel; `unique: true` only builds an index."
    docs: https://mongoosejs.com/docs/transactions.html
  - package: mongodb-server
    range: ">=7.0.0"
    notes:
      - "Each update re-checks its filter under concurrency. In a transaction, reads can be stale and only writes to the same document conflict, so always write the event document."
      - "Transactions need a replica set or sharded cluster and abort after 60 s by default (`transactionLifetimeLimitSeconds`)."
      - "`$addToSet` treats a subdocument as a duplicate only if every field and the field order match; aggregation `$size` errors on a missing field."
      - "`updateOne` accepts `sort` only from 8.0; on 7.0 promote with `findOneAndUpdate` and `sort`. TTL deletion runs every 60 s and can lag further."
    docs: https://www.mongodb.com/docs/manual/core/transactions-production-consideration/
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Errors thrown in async handlers reach the error middleware; map refusals and duplicate key errors to 404 or 409 with a reason code there."
      - "`req.body` is undefined until `express.json()` runs; validate event and team ids as ObjectIds before any query."
    docs: https://expressjs.com/en/guide/error-handling.html

verify:
  - id: last-place-race
    lens: data
    type: integration
    check: With one place left, 20 concurrent bookings by different users end with exactly one confirmed, 19 refused as full (or waitlisted), and `taken` equal to capacity.
  - id: double-booking
    lens: data
    type: integration
    check: One user sending two bookings for the same event at once ends with one registration and one place taken; the other request gets 409 already-registered, never a 5xx.
  - id: approval-capacity
    lens: data
    type: integration
    check: Approving a request for a full event is refused, and two organisers approving different requests for the last place at once confirm only one.
  - id: cross-team-approval
    lens: security
    type: integration
    check: An owner of team A gets 403 or 404 when approving, rejecting or removing a request that belongs to team B, even with a valid request id.
  - id: cancel-promotes
    lens: data
    type: integration
    check: Cancelling a confirmed place promotes exactly the oldest waitlisted entry, two concurrent cancellations promote two different people, and with an empty waitlist `taken` drops by one.
  - id: rollback
    lens: data
    type: integration
    check: An error after the counter increment but before the registration write leaves `taken` and the registrations unchanged.
  - id: hold-expiry
    lens: data
    type: integration
    check: An unconfirmed hold past expiresAt is released once by the job, and a confirm racing the release ends with exactly one of the two succeeding.
  - id: refusal-codes
    lens: ux
    type: integration
    check: A missing event gives 404, and closed, full and already-registered each give 409 with a distinct reason code that the UI turns into its own message.
  - id: capacity-lower
    lens: data
    type: integration
    check: Lowering capacity below the number taken is refused (or moves the excess to the waitlist, as designed) and never leaves `taken` above capacity.
  - id: invariant
    lens: data
    type: integration
    check: After a random concurrent mix of bookings, cancellations, approvals and expiries, each event's `taken` equals its active registrations and never exceeds capacity.
  - id: limits-enforced
    lens: security
    type: integration
    check: Claims beyond the per-user limit or the rate limit are refused with 409 or 429 and take no place.

sources:
  - { title: "MongoDB: Atomicity and transactions (parallel updates re-check the filter)", url: "https://www.mongodb.com/docs/manual/core/write-operations-atomicity/" }
  - { title: "MongoDB: Model data for atomic operations (guarded $inc checkout)", url: "https://www.mongodb.com/docs/manual/tutorial/model-data-for-atomic-operations/" }
  - { title: "MongoDB: Transactions", url: "https://www.mongodb.com/docs/manual/core/transactions/" }
  - { title: "MongoDB: Transactions production considerations (stale reads, write conflicts)", url: "https://www.mongodb.com/docs/manual/core/transactions-production-consideration/" }
  - { title: "MongoDB: Drivers API for transactions (callback API retries)", url: "https://www.mongodb.com/docs/manual/core/transactions-in-applications/" }
  - { title: "MongoDB: $expr", url: "https://www.mongodb.com/docs/manual/reference/operator/query/expr/" }
  - { title: "MongoDB: $addToSet (duplicate subdocuments)", url: "https://www.mongodb.com/docs/manual/reference/operator/update/addToSet/" }
  - { title: "MongoDB: $size aggregation operator", url: "https://www.mongodb.com/docs/manual/reference/operator/aggregation/size/" }
  - { title: "MongoDB: db.collection.findOneAndUpdate() (sort)", url: "https://www.mongodb.com/docs/manual/reference/method/db.collection.findOneAndUpdate/" }
  - { title: "MongoDB: db.collection.updateOne() (sort, new in 8.0)", url: "https://www.mongodb.com/docs/manual/reference/method/db.collection.updateOne/" }
  - { title: "MongoDB: Unique indexes", url: "https://www.mongodb.com/docs/manual/core/index-unique/" }
  - { title: "MongoDB: TTL indexes", url: "https://www.mongodb.com/docs/manual/core/index-ttl/" }
  - { title: "MongoDB: Limits and thresholds (16 MiB documents)", url: "https://www.mongodb.com/docs/manual/reference/limits/" }
  - { title: "MongoDB: Specify validation with query operators", url: "https://www.mongodb.com/docs/manual/core/schema-validation/specify-query-expression-rules/" }
  - { title: "Mongoose: Transactions", url: "https://mongoosejs.com/docs/transactions.html" }
  - { title: "Mongoose: Migrating to 9 (returnDocument, update pipelines)", url: "https://mongoosejs.com/docs/migrating_to_9.html" }
  - { title: "Mongoose: Validation (unique is not a validator)", url: "https://mongoosejs.com/docs/validation.html" }
  - { title: "Express: Error handling", url: "https://expressjs.com/en/guide/error-handling.html" }
  - { title: "OWASP API1:2023 Broken Object Level Authorization", url: "https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization" }
  - { title: "OWASP API6:2023 Unrestricted Access to Sensitive Business Flows", url: "https://api-security.owasp.org/editions/2023/en/0xa6-unrestricted-access-to-sensitive-business-flows" }
---

## Why this approach

Places are a limited count that many people claim at once, so "never more than capacity" has to be checked by the write itself, not by app code that counts registrations and then inserts. One conditional update on the event, with status and free space in its filter and `$inc` in its update, is atomic, and MongoDB re-checks the filter for parallel updates. A unique index on (event, user) stops double sign-ups, and a transaction keeps the counter and the registration in step. Use an embedded array for small capped rosters, especially without a replica set, and pre-created slot documents for numbered seats or appointment times.

## Lenses

### Security

Take the user and team from the session and validate event ids as ObjectIds. Authorise every organiser action against that event or team, not just a role: put `ownerId: req.user.id` or a membership condition in the filter of the approve, reject and remove updates, so the owner of one team cannot act on another team's requests. Never accept capacity, status or price from a participant's request. For high-demand drops, require sign-in, rate-limit claims and cap places per user, because scripts can otherwise book most of the places. Attendee and waitlist lists are personal data: show people their own status and position, and full lists only to organisers.

### Performance & latency

```ts
await mongoose.connection.transaction(async (session) => {
  const event = await Event.findOneAndUpdate(
    { _id: eventId, status: 'open', $expr: { $lt: ['$taken', '$capacity'] } },
    { $inc: { taken: 1 } },
    { session, returnDocument: 'after' },
  );
  if (!event) throw new NotClaimed(); // after the abort, read to explain 404 or 409
  await Registration.create([{ eventId, userId, status: 'confirmed' }], { session });
}); // a duplicate key error here rolls back the $inc: 409 already-registered
```

During a rush every booking writes the same event document, so concurrent transactions conflict and the callback runs again: validate before it starts and keep it to these writes. The read after a refusal only chooses the message, never the outcome. Index registrations on (eventId, status, createdAt) so promotion and attendee lists do not scan.

### UX flows

Show remaining places as a hint; the claim decides, so handle a refusal even when the page said places were left. Give each refusal its own message: full (offer the waitlist), closed (show the dates), already registered (link to the booking). Show waitlisted users their position and explain how promotion works. With holds, show a countdown and keep the form when a hold lapses. Organisers see capacity, taken, held and waitlisted counts, and a refused approval says the event is full. Cancelling asks for confirmation and says the place passes to the next person.

### Data model

```ts
const eventSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, required: true },
  capacity: { type: Number, required: true }, taken: { type: Number, default: 0 },
  status: { type: String, enum: ['draft', 'open', 'closed'], default: 'draft' },
});
const registrationSchema = new Schema({
  eventId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  status: { type: String, enum: ['held', 'confirmed', 'waitlisted', 'cancelled'] },
  expiresAt: Date,
}, { timestamps: true });
registrationSchema.index({ eventId: 1, userId: 1 }, { unique: true });
registrationSchema.index({ eventId: 1, status: 1, createdAt: 1 });
```

Back the counter with a collection validator such as `{ $expr: { $lte: ['$taken', '$capacity'] } }`. Keep registrations out of the event document once a list can grow past a few hundred: documents are capped at 16 MiB and every booking rewrites the array. In the embedded option, default the array to `[]`. A TTL index on a separate `purgeAt` date can delete old cancelled registrations; it must never be what releases a place.

### Cost

The costs are documents and write contention, not services. Registrations add one small document per sign-up. A popular event concentrates writes on one document; retries add latency rather than bills, but a cluster sized for launch-minute peaks costs more all month, so load-test the rush before sizing. Transactions need a replica set: Atlas clusters already are one, and MongoDB recommends three members for self-hosted production. The expensive failures are overbooked rooms, people confirmed and then bumped, refunds, and support time spent on "it said full but my friend got in".

## Common mistakes

- Counting registrations inside a transaction and then inserting, assuming the transaction prevents overbooking: two transactions that write different documents both commit.
- Using `$addToSet` with `{ userId, joinedAt }` to block duplicates; the timestamps differ, so the same user is added twice.
- Checking a roster's size, then saving several documents with `Promise.all` and no transaction, so one failure leaves half a roster.
- Storing waitlist positions as numbers on each entry, which must be rewritten for everyone when one person leaves; order by createdAt and `_id` instead.
- Reserving places by decrementing capacity, so an organiser's capacity edit silently erases holds and bookings.
- Disabling the book button when a cached count reaches zero and never handling the 409 that arrives when the count was stale.

## Notes for reviewers

- Duplicate key errors are code 11000 (E11000); the error codes page lists DuplicateKey, but the fetched text did not show its number, so the card does not state it.
- "Reads can be stale and only writes to the same document conflict" combines two statements on the transactions production considerations page (stale reads; write conflicts). The page's own fix for stale reads is a `findOneAndUpdate` that writes a lock field.
- That a write conflict inside a transaction carries the TransientTransactionError label, so `transaction()` runs the callback again, is from the drivers transactions specification and general knowledge; the docs do not tie the two together in one sentence.
- That a TTL deletion runs no application code is inferred: TTL deletes are server-side, and the TTL page mentions no hooks.
- The Mongoose compatibility page lists MongoDB 6.x to 8.x for Mongoose 9; MongoDB 9.0 (current since September 2026) is not listed yet.
- The slot-documents option and the per-user counter are patterns built from documented operators, not documented MongoDB recipes.
