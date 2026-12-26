---
id: contact-form/astro-postgres
title: Contact and lead form on an Astro site with Postgres
topic: contact-form
stack: [astro, postgres, typescript]
summary: >-
  Post the form to one on-demand Astro endpoint that works with and without
  JavaScript. Store the lead in Postgres first, then email a notification
  best-effort. Stop spam with a honeypot, capped validation and an atomic
  per-IP-hash limit before adding a CAPTCHA.
status: verified
card_version: 1.0.0
last_verified: 2026-12-05
review_level: seed
authors: [RIDAM7]
reviewers: [RIDAM7]
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [marketing-site, portfolio, small-business-site, saas-landing-page]
  not_for: [forms-with-file-uploads, newsletter-sign-up-with-double-opt-in, payment-forms]
related:
  [
    rate-limiting/nextjs-postgres,
    transactional-email/nextjs-postgres,
    web-analytics/astro,
    security-headers/nextjs,
  ]

checklist:
  - id: on-demand-endpoint
    lens: performance
    level: must
    text: "Keep pages prerendered and make only the form endpoint on demand (`export const prerender = false` plus an adapter); don't switch the site to `output: 'server'` for one form."
    why: Every other page stays static and cacheable; only form posts invoke a function.
  - id: progressive-enhancement
    lens: ux
    level: must
    text: "Post a plain HTML form to the endpoint; answer requests sent with `Accept: application/json` with JSON, and plain posts with a 303 redirect to a thank-you or error page."
    why: The form works without JavaScript, and a 303 stops a refresh from resubmitting.
  - id: check-origin
    lens: security
    level: must
    text: Keep `security.checkOrigin` on (the default) and send the enhanced request as `FormData`, so both paths get Astro's cross-site check.
    why: Astro checks only form content types (or none); a JSON body skips the check and relies on CORS.
  - id: server-validation
    lens: security
    level: must
    text: Validate on the server, trimming and capping every field (UTM values, referrer, path and user agent too), checking email permissively, and rejecting bodies over a small size cap.
    why: Uncapped hidden fields let bots fill the database; strict email regexes reject real addresses (OWASP).
  - id: honeypot
    lens: security
    level: must
    text: Add a text input hidden by `display:none` in a stylesheet, named unlike a real field (`contact_ref`, not `company`); if it arrives filled or not at all, store it as suspected spam, answer as usual.
    why: Browsers fill off-screen inputs, even with `autocomplete="off"`, so a catch can be a customer; bots that get a different answer learn to skip it.
  - id: silent-drops
    lens: security
    level: should
    text: Give disposable-domain addresses and time-trap hits (for example, sent under 3 seconds after a start time set by JavaScript) the normal success response; log the reason, not the content.
  - id: atomic-rate-limit
    lens: security
    level: must
    text: Limit submissions per IP hash (for example 5 an hour) atomically, locking the hash and counting and inserting in one transaction, or with the rate-limiting card's counter upsert.
    why: Count-then-insert lets parallel requests all pass the check.
  - id: trusted-client-ip
    lens: security
    level: must
    text: Read the client IP from your host's documented header; Astro's `clientAddress` on Vercel is the first `X-Forwarded-For` entry, safe only because Vercel overwrites it.
    why: Elsewhere the leftmost entry is client-controlled, so a bot can pick a fresh bucket per request.
  - id: hashed-ip-secret
    lens: data
    level: must
    text: Store the IP only as an HMAC-SHA-256 keyed by a required `astro:env` server secret; never fall back to a default key when it is missing.
    why: A plain hash of an IPv4 address can be reversed by brute force, and a known fallback key is no key.
  - id: store-first
    lens: data
    level: must
    text: Insert the lead before any email, send emails with `Promise.allSettled` and a timeout, set `notified_at` on success, and retry unsent rows from a scheduled job.
    why: A provider outage then delays a notification instead of losing a lead.
  - id: idempotent-email
    lens: data
    level: should
    text: Pass an idempotency key built from the lead id to the email API, and dedupe double submits with a unique submission id set once per page view.
  - id: safe-notification
    lens: security
    level: must
    text: HTML-escape every submitted value in the notification, keep raw input out of the subject, and set reply-to to the lead's address with From on your own domain.
  - id: no-relay-autoreply
    lens: security
    level: must
    text: If you auto-reply, include nothing the visitor typed except a first name that matched a strict pattern, and send at most one per address per day.
    why: Otherwise anyone can make your domain send their text to any address they enter.
  - id: accessible-states
    lens: ux
    level: must
    text: Label every field, mirror server rules with `required`, `maxlength` and `type=email`, keep typed values on error, and announce errors and success in a live region.
  - id: retention
    lens: data
    level: should
    text: State what you keep and for how long in the privacy policy, then enforce it with a scheduled job, for example clearing IP hashes after 30 days and deleting old leads.

decisions:
  - id: hosting
    question: Where will the form endpoint run?
    options:
      - { id: vercel, label: "Vercel (Astro's clientAddress is usable: Vercel overwrites X-Forwarded-For)", points_to: endpoint-postgres }
      - { id: other-host, label: "Another adapter or host (read its documented client-IP header)", points_to: endpoint-postgres }
      - { id: static-only, label: "Static hosting with no server functions", points_to: form-service }
  - id: spam-layers
    question: Which spam defences should the form start with?
    options:
      - { id: baseline, label: "Honeypot, server validation, time trap and per-IP-hash rate limit" }
      - { id: add-challenge, label: "Also a Turnstile or CAPTCHA challenge (spam already gets through)" }
    default: baseline
  - id: write-order
    question: If the database is down, what should a submission do?
    options:
      - { id: store-first, label: "Fail with a retry message; email only after the lead is stored" }
      - { id: email-fallback, label: "Still email the notification and log that the lead was not stored" }
    default: store-first
  - id: auto-reply
    question: Should visitors get an automatic confirmation email?
    options:
      - { id: no-autoreply, label: "No; the on-page confirmation is enough" }
      - { id: fixed-autoreply, label: "Yes: fixed text plus a validated first name, at most one per address per day" }
    default: no-autoreply
  - id: personal-data
    question: Which personal data will you keep, and for how long?
    options:
      - { id: minimal-hashed, label: "Contact fields and attribution; the IP only as a keyed hash, cleared after 30 days" }
      - { id: no-ip, label: "No IP at all (rate-limit at the edge or WAF instead)" }
      - { id: crm-sync, label: "Also copy leads to a CRM (list it as a processor in the privacy policy)" }
    default: minimal-hashed
  - id: without-js
    question: Must the form work without JavaScript?
    options:
      - { id: works-without-js, label: "Yes: plain POST with 303 redirects, enhanced by JavaScript" }
      - { id: js-only, label: "No, a JavaScript-only form is acceptable" }
    default: works-without-js

options:
  - id: endpoint-postgres
    name: On-demand Astro endpoint writing to Postgres
    examples: [Neon serverless driver, node-postgres, Resend, Nodemailer]
    best_fit_when:
      - The site deploys with an Astro adapter that can run server functions
      - You want leads, attribution and spam decisions in your own database
    avoid_when:
      - The host cannot run server functions
    tradeoffs:
      - You own spam defence, retention and email delivery
      - The first submit after an idle period may hit a cold start
  - id: astro-actions
    name: Astro Actions called from an HTML form
    examples: [Astro Actions]
    best_fit_when:
      - You already use Actions and want typed Zod validation of form input
    avoid_when:
      - The contact page must stay prerendered (calling an action from an HTML form needs an on-demand page)
    tradeoffs:
      - The same spam, storage and email work as the endpoint
      - Every view of the form page invokes a function
  - id: form-service
    name: Hosted form backend
    examples: [Formspree, Basin, Netlify Forms]
    best_fit_when:
      - Fully static hosting with no server functions
      - Low volume and no need to hold leads yourself
    avoid_when:
      - Leads must stay in your own database or region
    tradeoffs:
      - Per-submission pricing, and a third party holds personal data
      - Spam rules and retention are the vendor's
recommended: endpoint-postgres

versions:
  - package: astro
    range: ">=7.0.0 <8.0.0"
    notes:
      - "In the default `static` output, endpoints are prerendered: add `export const prerender = false` to the form endpoint, plus an adapter."
      - "`security.checkOrigin` (on by default) checks `Sec-Fetch-Site`, then `Origin`, for on-demand POST, PUT, PATCH and DELETE with form content types or none, and returns 403."
      - "`context.redirect(path)` defaults to 302: pass 303. `clientAddress` comes from the adapter (on Vercel, the first `X-Forwarded-For` value)."
      - "Secrets from `envField.string({ context: 'server', access: 'secret' })` are validated when `astro:env/server` is imported, or at startup with `validateSecrets: true`."
    docs: https://docs.astro.build/en/guides/endpoints/
  - package: "@neondatabase/serverless"
    range: ">=1.0.0 <2.0.0"
    notes:
      - "`neon()` returns a tagged-template function; since 1.0, calling `sql(text, params)` throws, so use `sql.query(text, params)` for dynamic SQL."
      - "`sql.transaction([...])` runs the queries as one non-interactive transaction over HTTP; use `Pool` only for interactive transactions, and open and close it inside the handler."
    docs: https://neon.com/docs/serverless/serverless-driver
  - package: resend
    range: ">=6.0.0 <7.0.0"
    notes:
      - "`emails.send()` resolves to `{ data, error }` without throwing: check `error` before setting `notified_at`."
      - "Pass `{ idempotencyKey }` as the second argument (up to 256 characters, kept 24 hours); the reply-to field is `replyTo`."
    docs: https://resend.com/docs/dashboard/emails/idempotency-keys

verify:
  - id: no-js-redirect
    lens: ux
    type: integration
    check: "A plain form POST stores one lead and returns 303 to the thank-you page; the same POST with `Accept: application/json` returns 200 JSON."
  - id: cross-site-blocked
    lens: security
    type: integration
    check: "A form POST with `Sec-Fetch-Site: cross-site`, or a foreign `Origin`, returns 403 and stores nothing."
  - id: honeypot-silent
    lens: security
    type: integration
    check: A submission with the honeypot filled, or without the field, gets the same status and body as a real success, is stored as suspected spam, and sends no email, not even from the retry job.
  - id: field-caps
    lens: security
    type: unit
    check: Every field, including UTM values, referrer, source path and user agent, is rejected or truncated past its cap, and an oversized body is rejected before parsing.
  - id: concurrent-limit
    lens: security
    type: integration
    check: Ten concurrent submissions from one IP store exactly 5 leads; the rest get 429 (JSON) or the rate-limit page (plain POST).
  - id: spoofed-forwarded-for
    lens: security
    type: unit
    check: On the target host, a client-sent X-Forwarded-For value does not change the IP hash used for the limit.
  - id: missing-secret-fails
    lens: data
    type: integration
    check: With the HMAC secret unset, the endpoint fails at import or startup instead of hashing with a default key.
  - id: provider-down
    lens: data
    type: integration
    check: With the email provider failing or timing out, the lead is stored, the visitor sees success within a few seconds, and `notified_at` stays null for the retry job.
  - id: notification-escaped
    lens: security
    type: unit
    check: A message containing HTML arrives escaped in the notification, the subject contains no submitted text or line breaks, and reply-to is the lead's address.
  - id: autoreply-content
    lens: security
    type: unit
    check: The auto-reply contains no submitted value except a first name that matched the pattern, and a second submission for the same address that day sends none.
  - id: no-plain-ip
    lens: data
    type: integration
    check: After a submission, no table row or log line contains the plain client IP.

sources:
  - { title: "Astro: Endpoints", url: "https://docs.astro.build/en/guides/endpoints/" }
  - { title: "Astro: Build forms with API routes", url: "https://docs.astro.build/en/recipes/build-forms-api/" }
  - { title: "Astro configuration reference: security.checkOrigin", url: "https://docs.astro.build/en/reference/configuration-reference/#securitycheckorigin" }
  - { title: "Astro: Environment variables (astro:env)", url: "https://docs.astro.build/en/guides/environment-variables/" }
  - { title: "Astro: Actions", url: "https://docs.astro.build/en/guides/actions/" }
  - { title: "@astrojs/vercel 12.0.0 source: clientAddress comes from getClientIpAddress", url: "https://github.com/withastro/astro/blob/%40astrojs/vercel%4012.0.0/packages/integrations/vercel/src/serverless/entrypoint.ts" }
  - { title: "@astrojs/internal-helpers 0.13.3 source: getClientIpAddress takes the first X-Forwarded-For value", url: "https://github.com/withastro/astro/blob/%40astrojs/internal-helpers%400.13.3/packages/internal-helpers/src/request.ts" }
  - { title: "Vercel: Request headers (X-Forwarded-For)", url: "https://vercel.com/docs/headers/request-headers" }
  - { title: "MDN: X-Forwarded-For", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Forwarded-For" }
  - { title: "MDN: Sec-Fetch-Site", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site" }
  - { title: "MDN: 303 See Other", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/303" }
  - { title: "Neon serverless driver (transaction() is one non-interactive transaction)", url: "https://neon.com/docs/serverless/serverless-driver" }
  - { title: "Neon serverless 1.2.2 source: HTTP params go through pg's prepareValue (objects become JSON)", url: "https://github.com/neondatabase/serverless/blob/v1.2.2/src/http/index.ts" }
  - { title: "PostgreSQL: Advisory locks (transaction-level locks are held until the transaction ends)", url: "https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS" }
  - { title: "RFC 5321 4.5.3.1.3: 256-octet path limit (a 254-character address)", url: "https://www.rfc-editor.org/rfc/rfc5321.html#section-4.5.3.1.3" }
  - { title: "Chromium 159 source: autofill skips fields that cannot take focus", url: "https://github.com/chromium/chromium/blob/159.0.8154.113/components/autofill/core/browser/filling/form_filler.cc" }
  - { title: "Firefox source: autofill skips fields that are not visible", url: "https://github.com/mozilla-firefox/firefox/blob/release/toolkit/components/formautofill/shared/FormAutofillUtils.sys.mjs" }
  - { title: "Resend: Idempotency keys", url: "https://resend.com/docs/dashboard/emails/idempotency-keys" }
  - { title: "Resend: Pricing (free plan: 100 emails a day)", url: "https://resend.com/pricing" }
  - { title: "OWASP Email Validation and Verification Cheat Sheet", url: "https://cheatsheetseries.owasp.org/cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.html" }
  - { title: "Cloudflare Turnstile: Server-side validation", url: "https://developers.cloudflare.com/turnstile/get-started/server-side-validation/" }
  - { title: "GDPR (Regulation 2016/679), Article 5: storage limitation", url: "https://eur-lex.europa.eu/eli/reg/2016/679/oj" }
---

## Why this approach

One on-demand endpoint keeps every page static while giving you server-side validation, your own lead table and full control over spam handling. A plain HTML POST answered with a 303 works without JavaScript, and the enhanced `fetch` path reuses the same endpoint and checks. Writing the lead first and emailing best-effort means a provider outage never loses a lead. Choose a hosted form backend when the host cannot run functions, and Astro Actions when you already use them and the form page can render on demand.

## Lenses

### Security

Spam bots are the main threat, so stack cheap layers and give every silent drop the normal success response. Astro's origin check stops cross-site form posts, and the Neon driver's tagged templates parameterise every value. On Vercel, `clientAddress` is the first `X-Forwarded-For` value, which Vercel overwrites; behind Cloudflare read `CF-Connecting-IP`, and behind your own proxies take the rightmost address that isn't one of them. Escape submitted text in the notification so a message cannot inject markup or links into the owner's inbox. An auto-reply that echoes the message lets anyone send their text from your domain. Add Turnstile only when spam still gets through, and validate every token server-side with Siteverify: tokens are single-use and expire after 300 seconds.

### Performance & latency

Only form posts run a function; pages stay on the CDN. The Neon HTTP driver needs no connection pool in a serverless function, and one `sql.transaction()` call does the rate-limit check and insert together:

```ts
const lockKey = BigInt.asIntN(64, BigInt(`0x${ipHash.slice(0, 16)}`)).toString();
const [, inserted] = await sql.transaction([ // keep the default Read Committed
  sql`SELECT pg_advisory_xact_lock(${lockKey}::bigint)`,
  sql`INSERT INTO leads (ip_hash, name, email, message, attribution, trap)
      SELECT ${ipHash}, ${name}, ${email}, ${message}, ${attribution}::jsonb, ${trap}
      WHERE (SELECT count(*) FROM leads WHERE ip_hash = ${ipHash}
             AND created_at > now() - interval '1 hour') < 5
      RETURNING id`,
]);
if (inserted.length === 0) return rateLimited(); // 429 JSON, or 303 to the limit page
```

Run the function in a region near the database. Send the notification and any auto-reply in parallel, capped by a timeout of a few seconds, so a slow provider never holds the response for long.

### UX flows

With JavaScript, intercept submit, disable the button, send the `FormData` with `Accept: application/json`, then show inline errors or move focus to a success message. Without it, the browser enforces `required`, `maxlength` and `type=email`, and the endpoint redirects with 303 to a thank-you page, a static error page, or a rate-limit page that offers another way to reach you. Never tell a visitor their address or message was blocked. The thank-you page doubles as the analytics conversion (see the web-analytics card), so reach it only after a stored submission.

### Data model

```sql
CREATE TABLE leads (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at    timestamptz NOT NULL DEFAULT now(),
  submission_id uuid UNIQUE,              -- set once per page view by JavaScript
  name          text NOT NULL CHECK (char_length(name) <= 100),
  email         text NOT NULL CHECK (char_length(email) <= 254),
  message       text NOT NULL CHECK (char_length(message) <= 5000),
  attribution   jsonb,                    -- capped utm_*, referrer, source path
  trap          text NOT NULL DEFAULT '', -- what the honeypot held; not empty means suspected spam
  ip_hash       text,                     -- HMAC-SHA-256, cleared after e.g. 30 days
  notified_at   timestamptz
);
CREATE INDEX leads_ip_hash_created_at ON leads (ip_hash, created_at DESC);
```

The advisory lock serialises submissions per IP hash, so the count and insert cannot race; no returned row means the limit was hit. Answer a unique violation on `submission_id` (a double submit) with the normal success. Fill attribution fields from the landing URL and `document.referrer` on load.

### Cost

A small serverless Postgres free tier usually covers a contact form. Email quotas matter more: Resend's free plan stops at 100 emails a day, and every auto-reply doubles usage, so the rate limit also protects your quota and sending reputation.

## Common mistakes

- Reading leads through an admin page next to the form with no sign-in attempt limit.
- Putting the database URL or email API key in a `PUBLIC_` variable, which ships it to the browser.
- Logging the full request body or headers, which leaks the plain IP and message text the table avoids storing.
- Sending the visitor's email or message to analytics as event parameters.
- Testing with the production email key, so test runs email the real inbox and spend quota.
