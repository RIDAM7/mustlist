---
id: llm-provider-fallback/node
title: Calling several LLM providers within rate limits from Node.js
topic: llm-provider-fallback
stack: [node, typescript]
summary: >-
  Route every LLM call through one router that claims per-model quota
  atomically in a shared store, fails over only on rate-limit and provider
  errors, requests a JSON schema and re-validates the reply, and throws a typed
  error when every model is capped.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [web-app, saas, api, worker, internal-tool]
  not_for: [browser-only-app, single-model-prototype]
related:
  - outbound-http/node
  - env-validation/node
  - rate-limiting/nextjs-postgres
  - background-jobs/nextjs-postgres
  - caching/nextjs-postgres

checklist:
  - id: shared-quota-store
    lens: data
    level: must
    text: Keep quota counters in Redis or Postgres shared by every process and instance; process memory is enough only for a single long-lived process.
    why: In-memory counters reset on restart, re-spending the daily quota, and each replica assumes it owns the whole limit.
  - id: per-model-windows
    lens: performance
    level: must
    text: Per provider project and model, track a rolling 60-second window for requests and for tokens, plus a daily request count that resets when the provider's day does.
    why: "Limits apply per project or organization, not per API key; Gemini's daily quota resets at midnight Pacific time."
  - id: atomic-claim
    lens: performance
    level: must
    text: Claim a slot atomically before each call (a Lua script, or one upsert with the cap in its WHERE); after any wait, re-check and re-claim, and add random jitter to every wait.
    why: A limiter that checked, slept and then called without claiming again was seen sending 17 requests a minute to a model limited to 15.
  - id: count-every-attempt
    lens: cost
    level: must
    text: "Count every attempt, including 429s and failures; reserve the estimated input plus the output limit before calling, then correct it with the usage the provider reports."
    why: OpenAI counts unsuccessful requests toward per-minute limits and estimates tokens from the max output setting.
  - id: limits-from-config
    lens: cost
    level: must
    text: Set each model's limits from the provider's published or console values minus a safety margin, overridable by environment, and review them; free tiers change and preview models get less.
  - id: live-headroom
    lens: cost
    level: should
    text: Let batch and backfill work use only part of each daily cap (for example 60%) and pause it first, so live requests keep headroom.
  - id: classify-by-status
    lens: data
    level: must
    text: Classify failures by HTTP status and the provider's error type or code, never by matching message text; fail over on 429, 5xx, 529, timeouts and network errors.
  - id: quota-is-not-rate
    lens: data
    level: must
    text: "Treat a 429 for exhausted quota or spend (no Retry-After; codes such as `insufficient_quota` or `enforced_spend_limit_reached`) as capped until reset: skip that model, don't retry it."
    why: "Anthropic's spend-cap 429 has no retry-after header, and retries fail until access resumes; OpenAI says not to retry insufficient_quota."
  - id: invalid-output-raises
    lens: data
    level: must
    text: In the quality lane, raise schema and validation failures to the caller instead of passing the request down the chain to a weaker model.
    why: A weaker model's answer that happens to parse is worse data, not a fix, and it hides prompt or schema bugs.
  - id: schema-mode-and-validate
    lens: data
    level: must
    text: "Request the provider's JSON-schema output mode (strict where offered), then parse the reply with the same zod schema on the server and re-check enums, ranges and cross-field rules."
    why: Providers drop or ignore keywords such as minimum or maxLength during constrained decoding; Gemini's docs say to validate values in your app.
  - id: length-stop-retry
    lens: data
    level: must
    text: "Check the stop reason before parsing; on a length stop (`length`, `max_tokens`, `MAX_TOKENS`, an `incomplete` response) retry once with a larger output limit, then fail."
  - id: keys-in-headers
    lens: security
    level: must
    text: "Send API keys in headers (`Authorization`, `x-api-key`, `x-goog-api-key`), never in the URL query string, and keep them in validated server-side config."
  - id: no-prompt-logs
    lens: security
    level: must
    text: "Don't log prompts or completions by default: log model, lane, token counts, latency, outcome and request id, and make content logging opt-in, redacted and short-lived."
    why: Prompts carry user data and pasted secrets, and debug logs are shipped to more systems than the database.
  - id: ollama-options
    lens: performance
    level: must
    text: "For Ollama, set `num_ctx` to fit prompt plus output, `num_predict`, `keep_alive`, a JSON schema in `format` (not \"json\"), `think: false` for plain JSON, and a request deadline."
    why: The default context is 4k tokens on most machines, and an over-long prompt is cut from the front with only a server log line.
  - id: all-capped-error
    lens: ux
    level: must
    text: "When every model in a lane is capped, throw a typed `AllProvidersCappedError` with the earliest reset time, so callers can queue, degrade or say when to retry."

decisions:
  - id: process-count
    question: How many processes or instances call LLM providers?
    options:
      - { id: single-process, label: "One long-lived process", points_to: in-memory-router }
      - { id: many-processes, label: "Several instances, workers or serverless functions", points_to: shared-store-router }
    default: many-processes
  - id: fallback-triggers
    question: Which failures should move a request to the next model?
    options:
      - { id: provider-errors-only, label: "Rate limits, 5xx, overload, timeouts and network errors only" }
      - { id: bulk-quality-retry, label: "Also invalid output, but only in a bulk lane and at most once" }
    default: provider-errors-only
  - id: quota-split
    question: Do batch or backfill jobs draw on the same provider quota as live requests?
    options:
      - { id: shared-quota, label: "Yes: cap batch work at a share of each daily limit" }
      - { id: separate-quota, label: "No: batch runs in a separate provider project or a paid tier" }
  - id: structured-output
    question: Does the app act on the reply as data (JSON fields, labels, scores)?
    options:
      - { id: json-output, label: "Yes: provider JSON-schema mode plus server-side validation" }
      - { id: free-text, label: "No: free text shown to a person" }
  - id: all-capped
    question: What should happen when every model is capped?
    options:
      - { id: queue-until-reset, label: "Queue the work and run it after the reset" }
      - { id: degrade, label: "Return a degraded result (cached or rule-based) and say so" }
      - { id: fail-fast, label: "Fail with a clear retry time" }
  - id: prompt-logging
    question: May prompts and completions be stored in logs?
    options:
      - { id: metadata-only, label: "No: log metadata only" }
      - { id: redacted-opt-in, label: "Yes, redacted, opt-in per environment, with short retention" }
    default: metadata-only

options:
  - id: shared-store-router
    name: One router with quota counters in Redis or Postgres
    examples: [Redis with a Lua claim script, Postgres conditional upsert]
    best_fit_when:
      - More than one process, instance or serverless function calls providers
      - Free or low-tier daily caps must survive restarts and deploys
    avoid_when:
      - A single script runs once and exits
    tradeoffs:
      - One store round trip per call, and the store becomes a dependency
      - Decide whether the router fails closed or open when the store is down
  - id: in-memory-router
    name: One router with in-process counters
    best_fit_when:
      - A single long-lived process, such as one worker or a local tool
    avoid_when:
      - Several replicas, serverless functions or frequent restarts
    tradeoffs:
      - Every restart forgets the daily count and re-spends quota
  - id: gateway
    name: An LLM gateway in front of all providers
    examples: [LiteLLM proxy, OpenRouter, Vercel AI Gateway]
    best_fit_when:
      - Many providers, shared budgets and keys across teams
    avoid_when:
      - Prompts must not pass through another service
      - You rely on per-project free-tier quotas the gateway cannot see
    tradeoffs:
      - Another hop and vendor; provider error types may be normalised away
recommended: shared-store-router

versions:
  - package: openai
    range: ">=7.0.0 <8.0.0"
    notes:
      - "`responses.parse()` with `zodTextFormat()` from `openai/helpers/zod` sends a strict JSON schema; check `status === 'incomplete'` and refusal items before using `output_parsed`."
      - "Default `timeout` 10 minutes and `maxRetries` 2: set both, or turn retries off inside a router that retries. Some reasoning models reject `temperature`."
    docs: https://developers.openai.com/api/docs/guides/structured-outputs
  - package: "@anthropic-ai/sdk"
    range: ">=1.0.0 <2.0.0"
    notes:
      - "`messages.parse()` with `zodOutputFormat()` from `@anthropic-ai/sdk/helpers/zod` sets `output_config.format` and validates into `parsed_output`; unsupported keywords such as `minimum` move into descriptions."
      - "429 `rate_limit_error` carries `error.details.error_code` (`enforced_spend_limit_reached`, `ramp_limit_exceeded`); 529 `overloaded_error` is transient. Defaults: 10-minute timeout, 2 retries."
    docs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
  - package: "@google/genai"
    range: ">=3.0.0 <4.0.0"
    notes:
      - "`httpOptions.timeout` is in ms per attempt; the SDK retries only when `httpOptions.retryOptions` is set. It sends the key in the `x-goog-api-key` header."
      - "For JSON, generateContent takes `responseMimeType: 'application/json'` with `responseJsonSchema`; check `finishReason` for `MAX_TOKENS`. Newer models ignore `temperature`."
    docs: https://aistudio.google.com/docs/structured-output
  - package: ollama
    range: ">=0.6.0 <0.7.0"
    notes:
      - "No timeout option: pass a custom `fetch` that adds `AbortSignal.timeout(ms)`. `format` takes a JSON schema object, such as `z.toJSONSchema(schema)`."
      - "Server defaults: 4k context below 24 GiB VRAM and `keep_alive` 5 minutes. Compare `prompt_eval_count` with your token estimate to spot a prompt cut to fit `num_ctx`."
    docs: https://docs.ollama.com/api/chat

verify:
  - id: no-overshoot
    lens: performance
    type: integration
    check: With two processes and 20 concurrent callers against a fake model limited to 15 requests a minute, the fake records at most 15 requests in any 60-second window.
  - id: restart-keeps-quota
    lens: data
    type: integration
    check: After a process restart the daily counter keeps its value, and no call is made once the daily cap is reached.
  - id: attempts-counted
    lens: cost
    type: unit
    check: A call that gets a 429 still uses a slot in the request window, and after a success the token window holds the provider-reported usage instead of the estimate.
  - id: batch-share-enforced
    lens: cost
    type: unit
    check: Batch work is refused after it has used its share of the daily cap, while live calls still succeed.
  - id: failover-matrix
    lens: data
    type: unit
    check: 429, 500, 503, 529, timeouts and network errors move to the next model; 400, 401, 403 and schema validation failures raise without calling another model.
  - id: quota-exhausted-skipped
    lens: data
    type: unit
    check: A 429 with a quota or spend-exhausted code marks the model capped until its reset and is never retried.
  - id: truncation-retried-once
    lens: data
    type: integration
    check: A reply stopped at the output limit is retried once with a larger limit, then raises; a truncated reply is never parsed as a result.
  - id: server-side-validation
    lens: data
    type: unit
    check: A reply that matches the provider schema but has an out-of-range number or an unknown enum value is rejected by the server-side zod parse.
  - id: all-capped-typed
    lens: ux
    type: unit
    check: With every model capped, the router throws AllProvidersCappedError with the earliest reset time and makes no provider call.
  - id: no-keys-or-prompts-leak
    lens: security
    type: scan
    check: No request URL carries an API key in its query string, and logs at the default level contain no prompt or completion text.
  - id: long-prompt-detected
    lens: performance
    type: integration
    check: A prompt longer than the configured Ollama context fails or is flagged by comparing prompt_eval_count with the expected token count, instead of being answered from a truncated prompt.

sources:
  - { title: "OpenAI: rate limits (headers, failed requests count, max tokens in the estimate)", url: "https://developers.openai.com/api/docs/guides/rate-limits" }
  - { title: "OpenAI: structured outputs", url: "https://developers.openai.com/api/docs/guides/structured-outputs" }
  - { title: "Claude API: rate limits (token bucket, spend cap 429, ramp limits, headers)", url: "https://platform.claude.com/docs/en/api/rate-limits" }
  - { title: "Claude API: errors (529 overloaded_error, request-id)", url: "https://platform.claude.com/docs/en/api/errors" }
  - { title: "Claude API: structured outputs", url: "https://platform.claude.com/docs/en/build-with-claude/structured-outputs" }
  - { title: "Gemini API: rate limits (per project, RPD reset at midnight Pacific)", url: "https://aistudio.google.com/docs/rate-limits" }
  - { title: "Gemini API: structured output (validate values in your app)", url: "https://aistudio.google.com/docs/structured-output" }
  - { title: "Gemini API: API keys (x-goog-api-key header)", url: "https://aistudio.google.com/docs/api-key" }
  - { title: "Gemini API reference: generateContent (finishReason, temperature)", url: "https://aistudio.google.com/api-reference/generate-content" }
  - { title: "Groq: rate limits (per organization, RPD and TPM headers)", url: "https://console.groq.com/docs/rate-limits" }
  - { title: "Ollama: context length", url: "https://docs.ollama.com/context-length" }
  - { title: "Ollama: structured outputs (JSON schema in format)", url: "https://docs.ollama.com/capabilities/structured-outputs" }
  - { title: "Ollama: chat API (format, options, think, keep_alive)", url: "https://docs.ollama.com/api/chat" }
  - { title: "Ollama: FAQ (keep_alive default, bind address)", url: "https://docs.ollama.com/faq" }
  - { title: "Ollama source: prompt truncation and context shift", url: "https://github.com/ollama/ollama/blob/main/llm/llama_server.go" }
  - { title: "Redis INCR: rate limiter pattern and race conditions", url: "https://redis.io/docs/latest/commands/incr/" }
  - { title: "PostgreSQL INSERT: ON CONFLICT DO UPDATE with WHERE", url: "https://www.postgresql.org/docs/current/sql-insert.html" }
  - { title: "OWASP Top 10 for LLM Applications 2025: LLM05 Improper Output Handling", url: "https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/" }
  - { title: "OWASP Top 10 for LLM Applications 2025: LLM10 Unbounded Consumption", url: "https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/" }
---

## Why this approach

Free and low-tier LLM quotas are small, enforced per project per minute and per day, and shared by every process that holds the keys. A single router with counters in a shared store is the only place that can see all of that, so it paces calls under each model's limits, fails over when a provider is throttled or down, and says clearly when nothing is left. Failover must not become a quality escape hatch: a reply that fails validation is a prompt or schema bug, so the router raises it. Use in-process counters only for one long-lived process, and a gateway when many teams share providers and budgets. Deadlines, backoff and Retry-After follow outbound-http/node.

## Lenses

### Security

Keep provider keys in validated server config (see env-validation/node) and send them in headers. Treat model output as untrusted input (OWASP LLM05): validate it before it reaches SQL, HTML, shell commands or tool calls, and never let it choose URLs, file paths or record ids unchecked. If you must keep prompts for debugging, redact emails, tokens and ids, store them apart from regular logs, and expire them within days. Ollama binds 127.0.0.1 by default and its FAQ describes no authentication, so if you expose it on a network, put an authenticating proxy in front.

### Performance & latency

```ts
export async function generate<T>(lane: Lane, req: LlmRequest, schema: z.ZodType<T>): Promise<T> {
  for (const model of lane.models) {
    if (!(await quota.claim(model, req.estimatedTokens))) continue; // atomic; re-checked after jittered waits
    try {
      const reply = await model.call(req, { signal: AbortSignal.timeout(model.timeoutMs) });
      await quota.settle(model, req.estimatedTokens, reply.usage); // swap the estimate for reported usage
      if (reply.stoppedAtLimit) throw new TruncatedError(model.id); // caller retries once, larger limit
      return schema.parse(reply.json); // a ZodError propagates: no weaker-model fallback
    } catch (err) {
      if (!isProviderFailure(err)) throw err; // 4xx, auth, truncation and validation errors
      await quota.noteFailure(model, err); // quota or spend exhausted: capped until reset
    }
  }
  throw new AllProvidersCappedError(lane.name, await quota.earliestReset(lane));
}
```

When a window is full, wait until its oldest entry expires plus jitter, then claim again. Set SDK retries to 0 inside the router so it owns retries.

### UX flows

A live request should never wait for a daily reset. When a lane is capped, return a specific message with the retry time ("suggestions are busy, try again in 2 minutes") or a degraded result such as a cached or rule-based answer, and say which one it is. Batch jobs re-queue themselves for after the reset. If a fallback model answers with visibly different quality, record which model produced each result so support can explain differences.

### Data model

Redis: per model, a sorted set of request timestamps and one of token reservations for the rolling minute, trimmed, checked and added to in one Lua script, plus a daily counter keyed by the provider's day with a TTL past the reset. Postgres works at lower volume:

```sql
INSERT INTO llm_quota AS q (project, model, day, requests) VALUES ($1, $2, $3, 1)
ON CONFLICT (project, model, day) DO UPDATE SET requests = q.requests + 1
  WHERE q.requests < $4
RETURNING requests; -- no row returned: capped for the day
```

Also store "capped until" per model, so a restart honours a quota error.

### Cost

On free tiers the daily request cap, not money, is the binding constraint, and every retry or 429 spends it. Keep output limits close to the expected size, because OpenAI counts the limit in its rate estimate. Cache results for repeated inputs, and on Anthropic reuse cached prompt prefixes: cache reads don't count toward its input-token limit. Local models trade API quota for hardware: a longer `keep_alive` avoids reload latency but holds memory.

## Common mistakes

- Two overlapping router implementations, so limits are counted twice or not at all.
- Leaving SDK retries on inside a retrying router, multiplying attempts against a per-minute cap.
- Using `format: "json"` or plain JSON mode without a schema: the reply parses but has the wrong shape.
- Creating more API keys in one project to "add" quota.
- Relying on temperature 0 for consistency: some models reject or ignore it, so the schema and validation are the guarantee.
- Hard-coding model names in code instead of config, so a retired model breaks a lane.
- Reading Retry-After only as seconds and using fixed backoffs without jitter (see outbound-http/node).

## Notes for reviewers

- The 17-per-minute overshoot is a field observation from the maintainer's apps, not a published benchmark.
- Gemini docs moved: ai.google.dev pages now redirect to aistudio.google.com. The JS docs also show an Interactions API with `response_format`; the card names only generateContent's `responseJsonSchema`.
- The Gemini reference says `temperature` is ignored on recent Flash models and newer; the card says "newer models". The OpenAI claim that some reasoning models reject `temperature` comes from its migration guide (seen in search results, page not fetched).
- Ollama's default context differs between pages: the FAQ says 4096, the context-length page says 4k, 32k or 256k by VRAM. Truncation behaviour is from `llm/llama_server.go` on main (v0.40.21): over-long prompts keep `num_keep` tokens and drop the oldest ones; `truncate: false` and `shift: false` request fields (in `api/types.go`, not in the API docs) make it an error instead.
- Ollama's chat API also reports `prompt_eval_cached_count`; whether `prompt_eval_count` includes cached tokens was not checked, so the truncation check may need both.
- `@google/genai` sends the key in the `x-goog-api-key` header for REST calls (3.0.0 and 3.7.0 source), but its live music WebSocket puts `?key=` in the URL (3.7.0), so never log those URLs.
- OpenAI counts the max output setting in its token estimate; Anthropic says `max_tokens` does not count toward its output-token limit. Reserving the output limit is the conservative choice.
- Mistral's free mode no longer includes API access (HTTP 402) per its docs, so the card names no free tier for it.
- Docs domains not on the allowlist yet: platform.claude.com, aistudio.google.com, docs.ollama.com.
