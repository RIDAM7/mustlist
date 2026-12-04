---
id: env-validation/node
title: Validating configuration and secrets at startup in a Node.js app
topic: env-validation
stack: [node, typescript]
summary: >-
  Parse config once per process (web, worker, cron) with a typed schema, exit
  non-zero naming each bad key but never its value, give secrets no defaults,
  and expose only prefixed, non-secret values to the browser through a separate
  client schema.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, ux, data]
applies_when:
  app_types: [web-app, saas, api, worker, cli]
  not_for: [static-site-without-build-config, browser-only-app]
related:
  - security-headers/nextjs
  - graceful-shutdown/express
  - outbound-http/node
  - llm-provider-fallback/node

checklist:
  - id: parse-once-per-process
    lens: data
    level: must
    text: "Parse config once at the start of every entrypoint (web, worker, cron, scripts) with a schema, export the typed result, and read config only from it, never from `process.env`."
    why: Direct reads skip validation and return string or undefined; a worker that bypasses the schema fails on its first job instead of at deploy.
  - id: fail-before-serving
    lens: ux
    level: must
    text: If parsing fails, exit non-zero before opening pools, binding the port or taking jobs, and list every bad key with its reason, never its value.
    why: "zod's `prettifyError` prints paths and messages, and its issues omit input values unless `reportInput` is set."
  - id: check-shape
    lens: data
    level: must
    text: "Check shape, not just presence: `z.url()` with a protocol, `z.enum()` for modes, integer ranges for ports and limits, `z.stringbool()` for flags, minimum lengths for secrets."
    why: "`min(1)` accepts a mistyped URL, and `z.coerce.boolean()` reads the string \"false\" as true."
  - id: no-secret-defaults
    lens: security
    level: must
    text: "Give secrets (JWT, session and HMAC keys, hashing salts, API keys) no default or fallback such as an empty string or \"change-me\", and reject known placeholder values."
    why: "With a known salt, hashed IPv4 addresses are reversible: there are only 2^32 inputs to try."
  - id: client-schema
    lens: security
    level: must
    text: "Put browser values in a separate client schema that accepts only the framework's public prefix (`NEXT_PUBLIC_`, `VITE_`, `PUBLIC_`), and never give a secret that prefix."
    why: Prefixed values are inlined into the JavaScript bundle at build time, where anyone can read them.
  - id: server-only-boundary
    lens: security
    level: must
    text: "Keep server config out of client code: in Next.js, import the server env through a module marked `import 'server-only'`, and never pass secrets as props to Client Components."
    why: Props to Client Components are serialized into the page; server-only turns a client import into a build error.
  - id: validate-build-and-start
    lens: ux
    level: must
    text: Validate public values during the build, since they are frozen into the bundle, and server values when each process starts, so a bad value fails the build or the rollout, not a request.
  - id: skip-flag-guard
    lens: security
    level: must
    text: If a skip-validation flag exists for linting or image builds, refuse to start when it is set in production, and never set it in runtime config.
    why: t3-env warns that skipping validation leaves types and runtime values out of sync.
  - id: explicit-cors-origins
    lens: security
    level: must
    text: "Require an explicit CORS origin list; when it is unset, fail at startup instead of falling back to `*` or to reflecting the request's Origin with credentials."
    why: Browsers reject `*` on credentialed requests, so the quick fix is often reflecting any Origin, which lets any site read user data.
  - id: no-config-in-logs
    lens: security
    level: must
    text: "Never log `process.env`, the parsed config or a rejected value; log key names only, and scrub config from error-tracker events."
    why: OWASP says secrets must never be logged; logs and crash reports are copied to more places than the secret store.
  - id: env-files-out-of-git
    lens: security
    level: must
    text: "Keep `.env*` files out of git except one example file with key names and fake values, and run a secret scanner in pre-commit and CI."
  - id: rotation-overlap
    lens: data
    level: should
    text: "Let signing and HMAC keys rotate without downtime: accept a list (current first), sign with the first, verify with any, and drop the old key after the longest token lifetime."
    why: "OWASP's dual-credential rotation: add the new value, migrate during a bounded overlap, then revoke the old one."
  - id: env-files-dev-only
    lens: ux
    level: should
    text: "Load `.env` files only in development (`--env-file-if-exists` or the framework's loader); in production take values from the platform or a secret manager."
    why: Node and Next.js both let a value already in the environment win over the file, so a stray file cannot override production.

decisions:
  - id: browser-bundle
    question: Does the app ship a browser bundle that needs some configuration values?
    options:
      - { id: nextjs-bundle, label: "Yes, built with Next.js", points_to: framework-helper }
      - { id: vite-astro-bundle, label: "Yes, built with Vite or Astro", points_to: framework-helper }
      - { id: server-side-only, label: "No, server, worker or CLI only", points_to: schema-module }
  - id: build-vs-runtime
    question: Is one build or image promoted across environments, so production secrets are absent at build time?
    options:
      - { id: one-image, label: "Yes: validate public values at build and secrets at process start" }
      - { id: build-per-env, label: "No: each environment builds with its own values, so validate everything at build and again at start" }
    default: one-image
  - id: process-count
    question: Which processes read configuration?
    options:
      - { id: web-only, label: "One web process" }
      - { id: several-processes, label: "Web plus workers, cron jobs or scripts: a shared base schema extended per process" }
  - id: rotation
    question: Must signing keys, salts or API keys rotate without downtime?
    options:
      - { id: rotate-live, label: "Yes: accept current and previous values during an overlap" }
      - { id: restart-ok, label: "No: a restart with the new value is acceptable" }
    default: rotate-live
  - id: secret-source
    question: Where do production values come from?
    options:
      - { id: platform-env, label: "The hosting platform's environment settings" }
      - { id: secret-manager, label: "A secret manager, loaded at startup" }
      - { id: files-on-server, label: "Files on the server, readable only by the app user" }

options:
  - id: schema-module
    name: One schema module per process (zod or valibot), parsed at startup
    examples: [zod, valibot]
    best_fit_when:
      - You already validate requests with zod or valibot
      - Plain Node services, workers, cron jobs and scripts
    avoid_when:
      - You want the client and server split and prefix checks handled for you
    tradeoffs:
      - You write the client schema and the explicit Next.js key mapping yourself
      - Coercion gotchas (empty strings, boolean strings) are yours to handle
  - id: framework-helper
    name: Framework-aware helper with server and client schemas
    examples: ["@t3-oss/env-nextjs", "@t3-oss/env-core", "astro:env"]
    best_fit_when:
      - Next.js, Vite or Astro apps that expose some values to the browser
    avoid_when:
      - Server-only services with no browser bundle
    tradeoffs:
      - In Next.js every client key must be listed in runtimeEnv so it can be inlined
      - The skipValidation option tends to stay on; its docs warn that types and runtime values drift apart
  - id: envalid
    name: Dedicated env validator without a schema library
    examples: [envalid]
    best_fit_when:
      - Plain Node services that don't use zod
      - You want ready-made port, url, host and email validators
    avoid_when:
      - The codebase already uses zod or valibot for other validation
    tradeoffs:
      - Its default reporter logs and calls process.exit(1); customise it to control output
      - devDefault makes a key optional outside production only
recommended: schema-module

versions:
  - package: node
    range: ">=22.0.0"
    notes:
      - "`--env-file` and `process.loadEnvFile()` never override a variable already in the environment; `--env-file` throws on a missing file, `--env-file-if-exists` (22.9+) does not."
      - Both were experimental until 22.21.0 and 24.10.0. They load files; they validate nothing.
      - "`process.env` values are strings or undefined. Assigning a non-string converts it and is deprecated, so coerce in the schema instead of writing back."
    docs: https://nodejs.org/api/cli.html#--env-filefile
  - package: zod
    range: ">=4.0.0 <5.0.0"
    notes:
      - "`z.coerce.number()` runs `Number(input)`, so an empty `PORT=` becomes 0. Map \"\" to undefined in `z.preprocess` and put `.default()` inside it, after the coercion."
      - "`z.coerce.boolean()` turns \"false\" into true; use `z.stringbool()` (true/false, 1/0, yes/no, on/off)."
      - "`z.url()` accepts any scheme, even `mailto:`; use `z.httpUrl()` or `z.url({ protocol: /^https?$/ })`. `z.prettifyError()` lists paths and messages without input values."
    docs: https://zod.dev/api
  - package: next
    range: ">=16.0.0 <17.0.0"
    notes:
      - "`NEXT_PUBLIC_` values are inlined at `next build` and frozen in the image. Only literal `process.env.NEXT_PUBLIC_X` references are inlined; unprefixed variables become empty strings in client code."
      - "`register()` in `instrumentation.ts` is skipped during `next build` and runs on the first request on serverless hosts, so a throw there fails requests, not the deploy. `next start` exits on it."
      - "Importing the env module in `next.config.ts` validates during `next build`, but standalone output and serverless hosts don't run next.config at start, so check secrets at startup too."
    docs: https://nextjs.org/docs/app/guides/environment-variables

verify:
  - id: missing-key-exits
    lens: ux
    type: integration
    check: Starting the web process and each worker with one required key removed exits with a non-zero code before it listens or takes a job, and the output names that key.
  - id: shape-rejected
    lens: data
    type: unit
    check: The schema rejects a URL with the wrong scheme, port 0 and 70000, an unknown mode and a short secret; an empty PORT gets its default instead of 0, and the flag string "false" parses as false.
  - id: no-values-in-errors
    lens: security
    type: unit
    check: With an invalid secret set, the startup error output and any error-tracker event contain the key name but not the value.
  - id: no-placeholder-secrets
    lens: security
    type: unit
    check: Parsing fails in production mode when any secret is unset, empty, or a known placeholder such as change-me or dev-salt.
  - id: no-direct-env-reads
    lens: data
    type: scan
    check: A lint rule or code search finds no process.env reads outside the env modules and framework config files.
  - id: client-bundle-clean
    lens: security
    type: scan
    check: The production client bundle contains no server-only key names or secret values; only keys from the client schema appear.
  - id: skip-flag-refused
    lens: security
    type: unit
    check: With the skip-validation flag set and NODE_ENV=production, startup exits non-zero.
  - id: cors-required
    lens: security
    type: integration
    check: With the CORS origin list unset, startup fails; with it set, a credentialed request from an unlisted origin gets no Access-Control-Allow-Origin header.
  - id: rotation-overlap-works
    lens: data
    type: integration
    check: During rotation, tokens signed with the previous key still verify and new tokens use the current key; after the previous key is removed, old tokens fail.
  - id: no-env-files-committed
    lens: security
    type: scan
    check: A secret scanner in CI finds no committed .env files other than the example file, and no secrets in the history.

sources:
  - { title: "Node.js CLI: --env-file and --env-file-if-exists", url: "https://nodejs.org/api/cli.html#--env-filefile" }
  - { title: "Node.js process.loadEnvFile()", url: "https://nodejs.org/api/process.html#processloadenvfilepath" }
  - { title: "Node.js process.env (string conversion)", url: "https://nodejs.org/api/process.html#processenv" }
  - { title: "Zod: defining schemas (coerce, url, httpUrl, stringbool, enum)", url: "https://zod.dev/api" }
  - { title: "Zod: formatting errors (prettifyError)", url: "https://zod.dev/error-formatting" }
  - { title: "Zod: customizing errors (input values omitted, reportInput)", url: "https://zod.dev/error-customization" }
  - { title: "Next.js: environment variables (NEXT_PUBLIC_ inlining, load order)", url: "https://nextjs.org/docs/app/guides/environment-variables" }
  - { title: "Next.js: instrumentation register()", url: "https://nextjs.org/docs/app/guides/instrumentation" }
  - { title: "Next.js: data security (server-only, Data Access Layer)", url: "https://nextjs.org/docs/app/guides/data-security" }
  - { title: "Next.js source: register() skipped during production build", url: "https://github.com/vercel/next.js/blob/canary/packages/next/src/server/lib/router-utils/instrumentation-globals.external.ts" }
  - { title: "Vite: env variables and modes (VITE_ prefix)", url: "https://vite.dev/guide/env-and-mode" }
  - { title: "Astro: environment variables and astro:env", url: "https://docs.astro.build/en/guides/environment-variables/" }
  - { title: "t3-env: Next.js usage (runtimeEnv, build-time validation)", url: "https://env.t3.gg/docs/nextjs" }
  - { title: "t3-env: customization (skipValidation, emptyStringAsUndefined)", url: "https://env.t3.gg/docs/customization" }
  - { title: "envalid README", url: "https://github.com/af/envalid" }
  - { title: OWASP Secrets Management Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html" }
  - { title: "MDN: Access-Control-Allow-Origin (no wildcard with credentials)", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Allow-Origin" }
  - { title: "The Twelve-Factor App: Config", url: "https://12factor.net/config" }
---

## Why this approach

A bad configuration value should stop a deploy, not surface as a 500 on the first request that needs it, or as a hole: a secret that silently falls back to a default makes tokens forgeable and hashes reversible. A schema parsed once at startup turns untyped strings into checked, typed values and fails before the process takes traffic. Use zod or valibot directly when the codebase already validates with them. A framework helper such as t3-env or `astro:env` earns its place when some values must reach the browser, because it enforces the public prefix and the bundler's inlining rules. Choose envalid for plain Node services that don't use a schema library.

## Lenses

### Security

Treat every prefixed value (`NEXT_PUBLIC_`, `VITE_`, `PUBLIC_`) as published: only publishable keys, public URLs and feature flags belong there. In Next.js, mark a thin server-only wrapper with `import 'server-only'`, not the shared schema: outside the `react-server` condition that package throws, which breaks workers, scripts and `next.config.ts`. Environment variables are inherited by child processes and can land in crash dumps (OWASP), so pass child processes only the keys they need and keep the most sensitive secrets in a secret manager. An unset CORS origin, cookie domain or allowed-host list must fail closed. Hash salts and signing keys need high entropy: require a minimum length, not just presence.

### UX flows

The operator's journey is a failed deploy, so make the failure obvious: one line per key with the reason, a non-zero exit before the port opens, and a failing readiness check so the platform keeps the previous version. Keep an example file listing every key with a comment and a fake value; new developers copy it, and a test can check that its keys match the schema. In development, load local files with Node's `--env-file-if-exists` or the framework loader, and print which files were loaded, not their values. For rotation, deploy the new key alongside the old one, wait out the longest token or cookie lifetime, then remove the old key.

### Data model

```ts
import { z } from 'zod';

const csv = (item: z.ZodType<string, string>) =>
  z.string().transform((s) => s.split(',').map((v) => v.trim())).pipe(z.array(item).min(1));
const secret = z.string().min(32).refine((v) => !/change-?me|dev-salt|placeholder/i.test(v), 'placeholder value');

export const BaseEnv = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SESSION_KEYS: csv(secret), // current first, previous kept during rotation
});
export const WebEnv = BaseEnv.extend({
  PORT: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(65535).default(3000)),
  CORS_ORIGINS: csv(z.httpUrl()), // required: no '*' fallback
});
```

Each entrypoint parses its own schema (`WebEnv.safeParse(process.env)`) and throws with `z.prettifyError()` on failure, so a worker never demands web-only keys. For Next.js client values, map each key literally (`NEXT_PUBLIC_X: process.env.NEXT_PUBLIC_X`) because dynamic lookups are not inlined.

## Common mistakes

- Writing an env schema that no entrypoint imports, or validating lazily in getters, so a missing key surfaces on the first request that needs it.
- Validating only in `instrumentation.ts` and assuming a bad value fails the deploy.
- Putting `import 'server-only'` in the shared schema: workers crash on import, and the usual "fix" is reading `process.env` directly.
- Parsing all of `process.env` in client code, where only literal prefixed references exist.
- Placing `.default()` after `z.preprocess()` that maps "" to undefined: the default never applies and coercion yields NaN.
- Setting `NODE_ENV=staging`: Next.js expects only development, production or test; name the deployment in a separate variable.

## Notes for reviewers

- The `register()` behaviour comes from Next.js 16.4.6 source, not docs: it returns early when `NEXT_PHASE` is `phase-production-build`; `next start` awaits it during server preparation and exits 1 on a throw; route modules call it lazily on the first request in serverless mode. Not tested on a hosting platform.
- Standalone output reads the serialized config (`__NEXT_PRIVATE_STANDALONE_CONFIG`) instead of running `next.config.ts` at start (from 16.4.6 source).
- `server-only` 0.0.1 resolves to a file that throws unless the `react-server` export condition is active (checked in its package.json and index.js).
- zod behaviours (`coerce.number('')` is 0, `coerce.boolean('false')` is true, `.default()` outside `preprocess` not applied to "") were tested with zod 4.6.7.
- t3-env's docs show `skipValidation` without naming a variable; `SKIP_ENV_VALIDATION` is a common convention, not verified in its docs.
