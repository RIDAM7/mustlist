---
id: outbound-http/node
title: Outbound HTTP calls to third-party APIs from Node.js
topic: outbound-http
stack: [node, typescript]
summary: >-
  Give every outbound call a total deadline, retry only transient failures with
  capped exponential backoff, full jitter and Retry-After, reuse one idempotency
  key per operation on POSTs, and never call out inside a database transaction:
  commit first or use an outbox.
status: verified
card_version: 1.0.0
last_verified: 2026-12-05
review_level: seed
authors: [RIDAM7]
reviewers: [RIDAM7]
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [web-app, saas, api, worker, e-commerce]
  not_for: [static-site-without-server-code, browser-only-app]
related:
  - idempotency-keys/nextjs-postgres
  - payments-webhooks/nextjs-postgres
  - background-jobs/nextjs-postgres
  - transactional-email/nextjs-postgres
  - ssrf-safe-fetch/node
  - graceful-shutdown/express

checklist:
  - id: total-deadline
    lens: performance
    level: must
    text: "Give every outbound call a total deadline sized to its caller: `signal: AbortSignal.timeout(ms)` for fetch, or the SDK's `timeout` option. Never rely on library defaults."
    why: "Node's fetch has no total timeout; undici waits up to 300 s for headers and another 300 s between body chunks."
  - id: check-status
    lens: data
    level: must
    text: "Check `res.ok` or the status on every response: fetch resolves for 4xx and 5xx and rejects only on network errors and aborts."
    why: MDN documents that fetch does not reject on an error status, so an unchecked 500 reads as success.
  - id: classify-errors
    lens: data
    level: must
    text: "Retry only transient failures: network errors, timeouts, 408, 429, 500, 502, 503, 504 and errors the provider marks retryable. Treat other 4xx and schema or validation errors as permanent."
    why: Repeating a 400 or 401 gets the same answer and spends rate limit.
  - id: full-jitter
    lens: performance
    level: must
    text: "Back off exponentially with full jitter, a random delay between 0 and min(cap, base × 2^attempt), and cap both attempts and total time. Reconnect loops need jitter too."
    why: Retries without jitter from many clients arrive in lockstep; AWS measured full jitter cutting both client work and server load.
  - id: retry-after
    lens: performance
    level: must
    text: "On 429 and 503, wait at least Retry-After, parsed as delay-seconds or an HTTP-date. If the wait passes the deadline, fail or reschedule the job instead of sleeping."
    why: RFC 9110 allows both forms; parsing only seconds turns a date into NaN and retries at once.
  - id: idempotent-posts
    lens: data
    level: must
    text: Retry a POST only with an idempotency key the provider honours, derived from your operation id and reused on every attempt and restart; without one, reconcile before trying again.
    why: RFC 9110 says clients should not retry non-idempotent requests automatically unless they know the retry is safe.
  - id: no-call-in-transaction
    lens: data
    level: must
    text: "Never call an external API while a database transaction is open: commit first, or insert an outbox row in the transaction and let a worker make the call after commit."
    why: The transaction keeps its locks and pooled connection for the whole call, and the call still happens if the transaction rolls back.
  - id: dead-letter
    lens: data
    level: must
    text: When retries run out, keep the failure (payload reference, last error, attempt count) in a dead-letter table or queue and alert on it; never drop it silently.
  - id: one-retry-layer
    lens: cost
    level: must
    text: Retry at one layer only. Configure the SDK's retries and timeout or wrap a plain client, never both, and don't add retries inside a job whose queue already redelivers.
    why: "Retries multiply across layers: 3 attempts at each of 3 layers is 27 calls to a provider that is already failing."
  - id: credentials-in-headers
    lens: security
    level: must
    text: Put provider credentials in a header (Authorization or the provider's key header), never in the URL query string, and keep URLs, headers and bodies with credentials out of logs.
    why: RFC 9110 warns that servers, proxies and clients log request URIs where third parties can see them.
  - id: ssrf-user-urls
    lens: security
    level: must
    text: For URLs that users or customers supply (outgoing webhooks, link previews, imports), use an SSRF-safe fetch that blocks private and metadata addresses, including after redirects.
  - id: release-bodies
    lens: performance
    level: must
    text: "Read or cancel every response body, including error responses before a retry (`await res.body?.cancel()`)."
    why: undici asks you to always consume or cancel bodies; garbage collection frees their connections late.
  - id: shared-pacing
    lens: cost
    level: should
    text: Pace calls under the provider's limits with one limiter shared by all instances (per key, model, minute and day), and slow down on its documented rate-limit headers before 429s arrive.
  - id: circuit-breaker
    lens: ux
    level: should
    text: For a flapping provider, open a circuit breaker after repeated failures, fail fast during a cool-down, then fall back to another provider or queue the work and tell the user.

decisions:
  - id: after-commit
    question: Must the call happen only if a database write commits (a charge, a receipt email, a CRM sync, an outgoing webhook)?
    options:
      - { id: tied-to-commit, label: "Yes: it must follow the commit and survive restarts", points_to: outbox-worker }
      - { id: independent, label: "No: it reads data or its result decides what to write", points_to: sdk-or-wrapper }
  - id: user-waiting
    question: Is a user waiting for the result of the call?
    options:
      - { id: interactive, label: "Yes: keep the whole call within a few seconds and retry at most once or twice", points_to: sdk-or-wrapper }
      - { id: background, label: "No: longer deadlines and retries over minutes or hours are fine", points_to: outbox-worker }
  - id: client-kind
    question: Does the provider ship an official SDK that handles timeouts, retries and idempotency keys?
    options:
      - { id: sdk-handles-it, label: "Yes: configure the SDK and add no retry loop of your own", points_to: sdk-or-wrapper }
      - { id: no-sdk, label: "No SDK, or many small providers without one", points_to: retry-library }
  - id: post-keys
    question: Does the provider accept an idempotency key on POST requests?
    options:
      - { id: keys-supported, label: "Yes: send one key per operation on every attempt" }
      - { id: no-keys, label: "No: retry POSTs only when the request never reached the provider, otherwise reconcile first" }
  - id: flapping
    question: Do you need to absorb provider outages or tight rate limits, as with LLM, SMS or chat APIs?
    options:
      - { id: breaker-needed, label: "Yes: add shared pacing, a circuit breaker and a fallback" }
      - { id: not-needed, label: "No: bounded retries and alerts are enough" }
    default: not-needed
  - id: user-urls
    question: Will the app call URLs that users or customers supply, such as outgoing webhooks or link previews?
    options:
      - { id: user-supplied, label: "Yes: route those calls through an SSRF-safe fetch" }
      - { id: fixed-hosts, label: "No: only fixed provider hosts" }
    default: fixed-hosts

options:
  - id: sdk-or-wrapper
    name: Provider SDK or one shared fetch wrapper, with a deadline and one retry policy
    examples: [stripe, openai, a fetch wrapper built on AbortSignal.timeout]
    best_fit_when:
      - A user or request handler is waiting for the result
      - The call does not depend on a database write committing first
    avoid_when:
      - The call must happen only after a commit (use an outbox)
      - The work can wait and must survive restarts
    tradeoffs:
      - "SDK defaults differ widely (stripe: 80 s and 1 retry; openai: 10 minutes and 2 retries), so set them explicitly"
      - "A hand-written wrapper is code you own and test: status classes, Retry-After, jitter, body cancel"
  - id: outbox-worker
    name: Outbox row in the same transaction, then a worker calls the provider
    examples: [pg-boss, Graphile Worker, an outbox table claimed with FOR UPDATE SKIP LOCKED]
    best_fit_when:
      - The call must happen if and only if the write commits
      - Retries may span minutes or hours (outgoing webhooks, CRM syncs, emails)
    avoid_when:
      - The user needs the provider's answer in the same response
    tradeoffs:
      - Delivery is at least once, so every call needs an idempotency key
      - Adds a worker process and a table to monitor and clean up
  - id: retry-library
    name: General HTTP client with built-in retries
    examples: [got, ky, undici RetryAgent]
    best_fit_when:
      - Many providers without official SDKs
      - You want tested retry and timeout code instead of your own
    avoid_when:
      - The provider's SDK already retries, so retries would nest
    tradeoffs:
      - "Check each default: undici's RetryAgent honours Retry-After but adds no jitter"
      - Another dependency to keep current
recommended: sdk-or-wrapper

versions:
  - package: node
    range: ">=22.0.0"
    notes:
      - "Global `fetch` (undici) has no total timeout: connect 10 s, headers 300 s, body 300 s between chunks. `AbortSignal.timeout(ms)` also aborts body reads and rejects with a `TimeoutError`."
      - "Network failures reject with `TypeError('fetch failed')`; the reason is in `err.cause`, often with a `code` such as `UND_ERR_CONNECT_TIMEOUT`."
      - "Join a caller's signal and a deadline with `AbortSignal.any([signal, AbortSignal.timeout(ms)])`."
    docs: https://nodejs.org/api/globals.html#fetch
  - package: undici
    range: ">=7.0.0 <9.0.0"
    notes:
      - "`setGlobalDispatcher(new Agent({ connect: { timeout }, headersTimeout, bodyTimeout }))` also changes the defaults of Node's built-in fetch."
      - "`RetryAgent` retries idempotent methods on 429, 500, 502, 503 and 504 and honours Retry-After (capped at `maxTimeout`), but adds no jitter and skips POST by default."
    docs: https://undici.nodejs.org/#/docs/api/RetryAgent.md
  - package: stripe
    range: ">=23.0.0 <24.0.0"
    notes:
      - "Defaults: `timeout` 80000 ms and `maxNetworkRetries` 1, both settable per request; a closed connection (ECONNRESET, EPIPE) is retried once even at 0."
      - "Automatic keys cover only the SDK's own retries: across calls, jobs or restarts, pass `idempotencyKey` derived from your operation id."
      - "Treat a 500 as an unknown outcome: retry with the same key or reconcile through webhooks, never with a new key."
    docs: https://docs.stripe.com/error-low-level
  - package: openai
    range: ">=7.0.0 <8.0.0"
    notes:
      - "Defaults: `timeout` 10 minutes and `maxRetries` 2, and timed-out requests are retried, so one call can block for about 30 minutes. Set both per client or per request."
      - "Retries connection errors, 408, 409, 429 and 5xx with jittered backoff and honours Retry-After up to 60 s; don't wrap it in a second retry loop."
    docs: https://developers.openai.com/api/docs/libraries

verify:
  - id: deadline-enforced
    lens: performance
    type: integration
    check: Against a stub that accepts the connection but never sends headers, and one that stalls mid-body, the call fails within its deadline plus one second with a timeout error.
  - id: permanent-not-retried
    lens: data
    type: unit
    check: A 400, 401, 403, 404 or 422 causes exactly one attempt; 408, 429, 500, 502, 503, 504 and network errors are retried up to the attempt cap.
  - id: retry-after-forms
    lens: performance
    type: unit
    check: "`Retry-After: 2` delays the retry by at least 2 s, an HTTP-date 3 s ahead by about 3 s, and a value past the deadline ends the call (or reschedules the job) without sleeping."
  - id: jitter-spread
    lens: performance
    type: unit
    check: With a seeded random source, 1,000 delays computed for the same attempt spread across 0 to the cap instead of clustering, and none exceeds the cap.
  - id: same-key-every-attempt
    lens: data
    type: integration
    check: When the first POST times out and the retry succeeds, both requests carry the same idempotency key and the provider stub records one operation.
  - id: rollback-no-call
    lens: data
    type: integration
    check: Rolling back the transaction that queued a call makes no provider call, and while the provider stub hangs, pg_stat_activity shows no session idle in transaction.
  - id: dead-letter-after-cap
    lens: data
    type: integration
    check: When the provider fails every attempt, the job ends in a dead-letter state with its last error and attempt count, an alert fires, and the user's committed request still returned success.
  - id: no-credentials-in-urls
    lens: security
    type: scan
    check: No outbound request URL carries an API key or token in its query string, and logged request lines and error reports contain no credentials.
  - id: ssrf-blocked
    lens: security
    type: integration
    check: A user-supplied URL that resolves to a loopback, private or link-local address, or redirects to one, is refused before any request is sent.
  - id: breaker-fails-fast
    lens: ux
    type: integration
    check: After the configured run of failures the breaker opens, calls fail immediately with a provider-unavailable result for the cool-down, and one successful trial call closes it.

sources:
  - { title: "RFC 9110, Section 10.2.3: Retry-After", url: "https://www.rfc-editor.org/rfc/rfc9110#section-10.2.3" }
  - { title: "RFC 9110, Section 9.2.2: Idempotent Methods", url: "https://www.rfc-editor.org/rfc/rfc9110#section-9.2.2" }
  - { title: "RFC 9110, Section 15.6.4: 503 Service Unavailable", url: "https://www.rfc-editor.org/rfc/rfc9110#section-15.6.4" }
  - { title: "RFC 9110, Section 17.9: Disclosure of Sensitive Information in URIs", url: "https://www.rfc-editor.org/rfc/rfc9110#section-17.9" }
  - { title: "RFC 6585, Section 4: 429 Too Many Requests", url: "https://www.rfc-editor.org/rfc/rfc6585#section-4" }
  - { title: "AWS Architecture Blog: Exponential Backoff And Jitter", url: "https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/" }
  - { title: "IETF draft-ietf-httpapi-ratelimit-headers (RateLimit header fields)", url: "https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/" }
  - { title: "Node.js globals: fetch and custom dispatchers", url: "https://nodejs.org/api/globals.html#fetch" }
  - { title: "undici Client options (connect, headers and body timeouts)", url: "https://undici.nodejs.org/#/docs/api/Client.md" }
  - { title: "undici RetryHandler options (retry defaults)", url: "https://undici.nodejs.org/#/docs/api/RetryHandler.md" }
  - { title: "undici v7.30.5 retry-handler.js (default methods and status codes, Retry-After capped at maxTimeout, no jitter)", url: "https://github.com/nodejs/undici/blob/v7.30.5/lib/handler/retry-handler.js" }
  - { title: "undici v8.14.1 retry-handler.js (same defaults, QUERY added to methods)", url: "https://github.com/nodejs/undici/blob/v8.14.1/lib/handler/retry-handler.js" }
  - { title: "undici v8.14.1 README: setGlobalDispatcher is shared with the undici bundled in Node.js", url: "https://github.com/nodejs/undici/blob/v8.14.1/README.md#undicisetglobaldispatcherdispatcher" }
  - { title: "undici Errors (error classes and codes such as UND_ERR_CONNECT_TIMEOUT)", url: "https://undici.nodejs.org/#/docs/api/Errors.md" }
  - { title: "undici v7.30.5 fetch: rejects with TypeError('fetch failed', { cause })", url: "https://github.com/nodejs/undici/blob/v7.30.5/lib/web/fetch/index.js" }
  - { title: "undici README: consume or cancel response bodies", url: "https://github.com/nodejs/undici#garbage-collection" }
  - { title: "MDN AbortSignal.timeout()", url: "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static" }
  - { title: "MDN Using the Fetch API (checking status, canceling requests)", url: "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch" }
  - { title: "Stripe: Advanced error handling (retries, idempotency, Stripe-Should-Retry)", url: "https://docs.stripe.com/error-low-level" }
  - { title: "stripe-node README: network retries and timeout", url: "https://github.com/stripe/stripe-node#network-retries" }
  - { title: "openai-node README: retries and timeouts", url: "https://github.com/openai/openai-node#retries" }
  - { title: "PostgreSQL: Explicit locking (locks are held until the transaction ends)", url: "https://www.postgresql.org/docs/current/explicit-locking.html" }
  - { title: "microservices.io: Transactional outbox pattern", url: "https://microservices.io/patterns/data/transactional-outbox.html" }
  - { title: "Martin Fowler: Circuit Breaker", url: "https://martinfowler.com/bliki/CircuitBreaker.html" }
---

## Why this approach

A third-party call fails in ways a local function never does: it hangs, it gets throttled, or it succeeds after your client gave up. A deadline bounds the hang, a retry policy limited to transient errors with jittered backoff absorbs blips without stampeding the provider, and an idempotency key makes a retry of a POST safe. Prefer the provider's SDK when it already does this, and set its timeout and retry count yourself. When the call must follow a database write, commit first and hand the call to a worker through an outbox instead of calling from inside the transaction. Use a general retrying HTTP client when you call many providers that have no SDK.

## Lenses

### Security

Outbound calls carry your most powerful credentials. Keep provider keys in server-only configuration, use restricted or scoped keys where the provider offers them, and log provider, operation, status and request id instead of URLs, headers or bodies. Treat every response as untrusted input: validate it against a schema before using it, and cap the response size for user-supplied URLs. For outgoing webhooks, sign each payload over a timestamp and the body, include an event id, and re-check the destination against SSRF rules at send time, not only when it was saved, because DNS answers change. Keep TLS verification on in every environment.

### Performance & latency

Size the deadline from the caller's budget: an interactive request must fit the whole call, retries included, in a few seconds, while a worker can wait longer.

```ts
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const retryAfterMs = (v: string | null | undefined) =>
  !v ? undefined : /^\d+$/.test(v) ? Number(v) * 1000 : Math.max(0, Date.parse(v) - Date.now()) || undefined;

export async function callProvider(url: string, init: Omit<RequestInit, 'signal'>, deadline = Date.now() + 10_000) {
  for (let attempt = 1; ; attempt++) {
    const signal = AbortSignal.timeout(Math.max(1, Math.min(5_000, deadline - Date.now()))); // new per attempt
    const res = await fetch(url, { ...init, signal }).catch((err: unknown) => { if (Date.now() >= deadline) throw err; return undefined; });
    if (res && (res.ok || !RETRYABLE.has(res.status))) return res; // success, or a permanent error for the caller
    await res?.body?.cancel(); // free the connection before retrying
    const delay = retryAfterMs(res?.headers.get('retry-after')) ?? Math.random() * Math.min(8_000, 250 * 2 ** attempt);
    if (attempt >= 4 || Date.now() + delay >= deadline) throw new Error(`provider failed: ${res?.status ?? 'network'}`);
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}
```

Set the idempotency key in `init.headers` once, outside the loop.

### UX flows

While a user waits, show a pending state, then the result or a specific message such as "the payment provider is slow, try again", with a retry button that reuses the same idempotency key. A non-critical call (notification, analytics, CRM sync) must never fail a request whose main write committed: catch the error, record it for retry, and return success. For background calls, show delivery status (queued, sent, failed) where users look for it, such as an email or webhook log, with a resend action that reuses the event id. When a circuit is open or the provider is rate limiting, say when to try again.

### Data model

```sql
CREATE TABLE outbox (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind            text        NOT NULL,
  payload         jsonb       NOT NULL,
  idempotency_key uuid        NOT NULL UNIQUE,
  status          text        NOT NULL DEFAULT 'pending', -- pending | done | dead
  attempts        int         NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON outbox (next_attempt_at) WHERE status = 'pending';
```

Insert the row in the business write's transaction. A worker claims due rows with `FOR UPDATE SKIP LOCKED`, pushes `next_attempt_at` forward as a lease and commits, calls the provider outside any transaction, then marks the row `done`, or records the error with a jittered next attempt, or marks it `dead` and alerts after the cap. Archive done rows on a schedule.

### Cost

Every retry is a billable call and counts against your rate limit, and long SDK timeouts keep serverless functions billed while they wait. Cap attempts per call and per job, and budget retries for the whole system. For LLM calls, validate input before sending, set an output token limit, and cache results for repeated inputs. Pacing under the published limits costs less than handling 429s, which still use connections and, on some APIs, quota.

## Common mistakes

- Reusing one `AbortSignal.timeout()` across attempts: once it fires, every later attempt aborts at once.
- Treating a caller's `AbortError` like a `TimeoutError`, so cancelled requests get retried.
- Hand-writing REST calls to a provider whose official SDK already handles rate limits, retries and idempotency.
- Letting a failed notification fail a request whose database write already committed, so the client retries and duplicates the write.
- Falling back to another provider on schema or validation errors, which fail the same way there at twice the cost.
- In-memory rate limiters in each replica, so the combined rate breaks the provider's limit.
- Retrying a truncated LLM reply with the same output limit instead of once with a larger one.
