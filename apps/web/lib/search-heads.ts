/**
 * What a card's search result says: the words people type for its subject, then what the
 * card settles. Chosen from Google's own results for each card's searches (US, captured
 * 2026-12-22), not from the card's title, which stays the page's heading.
 *
 * Only the `<title>` and the meta description read this, so a card, its review and the
 * API do not change with it. A card that is not listed uses its own title and summary.
 * Topic and stack hubs are left out on purpose: a hub worded like its card competes with it.
 */
export interface SearchHead {
  /** Up to 60 characters; the site name is added when it still fits. */
  title: string;
  /** Up to 160 characters, a whole sentence, and only what the card says. */
  description: string;
}

export const SEARCH_HEADS: Readonly<Record<string, SearchHead>> = {
  'approval-workflow/express-postgres': {
    title: 'Approval workflow database design in Express + Postgres',
    description:
      'Build an approval workflow on Postgres: validate at submit, let the first reviewer win with one UPDATE, block self-approval and log every step.',
  },
  'auth/nextjs-postgres': {
    title: 'Next.js authentication with Postgres sessions',
    description:
      'Next.js authentication on Postgres: database sessions in HttpOnly cookies, Argon2id password hashes, rate-limited login, email verification and reset.',
  },
  'background-jobs/nextjs-postgres': {
    title: 'Next.js background jobs and queues with Postgres',
    description:
      'Run Next.js background jobs from a Postgres queue: enqueue in the same transaction, work in a separate process, retry with backoff, replay failed jobs.',
  },
  'caching/nextjs-postgres': {
    title: 'Next.js 16 caching: use cache, cacheTag and invalidation',
    description:
      'What to cache in a Next.js + Postgres app, and how: use cache, cacheLife and cacheTag, auth checked outside cached code, and tags invalidated on every write.',
  },
  'capacity-booking/express-mongodb': {
    title: 'Prevent double booking and overbooking in MongoDB',
    description:
      'Booking system design for Express + MongoDB: claim each place with one guarded update, keep one booking per user and promote the waitlist on a cancellation.',
  },
  'connection-pooling/nextjs-postgres': {
    title: 'Postgres connection pooling for serverless Next.js',
    description:
      'Postgres connection pooling in Next.js: one small pool per instance, PgBouncer in transaction mode for serverless code, and a direct URL for migrations.',
  },
  'contact-form/astro-postgres': {
    title: 'Astro contact form with Postgres and spam protection',
    description:
      'Build an Astro contact form that works without JavaScript: save the lead in Postgres first, then email it, and stop spam with a honeypot and a rate limit.',
  },
  'database-backups/postgres': {
    title: 'Postgres backup and restore: pg_dump, PITR and drills',
    description:
      'Back up a Postgres database you can restore: point-in-time recovery, a nightly encrypted pg_dump in another account, restore drills and per-tenant export.',
  },
  'dates-and-timezones/express-postgres': {
    title: 'Postgres time zones: timestamptz, dates, business days',
    description:
      'When to use timestamptz and when to use date in Postgres, how to group days with AT TIME ZONE, and how to keep business days right in an Express app.',
  },
  'db-migrations/node-postgres': {
    title: 'Node.js Postgres migrations without downtime',
    description:
      'Run Postgres schema migrations from Node.js: versioned SQL applied once per release under an advisory lock, in expand, backfill and contract steps.',
  },
  'document-numbering/express-postgres': {
    title: 'Gapless invoice numbers in Postgres, per tenant',
    description:
      'Generate gapless invoice and order numbers in Postgres: a counter row per tenant claimed last in the transaction, a unique key, and no reused numbers.',
  },
  'env-validation/node': {
    title: 'Node.js environment variable validation with Zod',
    description:
      'Validate environment variables when Node.js starts: one typed schema per process, an exit that names the bad key, no default secrets and no browser leaks.',
  },
  'file-uploads/nextjs-s3': {
    title: 'Next.js file upload to S3 with presigned URLs',
    description:
      'Upload files from the browser to a private S3 bucket in Next.js: presigned URLs after an auth check, size limits, magic-byte checks and signed downloads.',
  },
  'graceful-shutdown/express': {
    title: 'Express graceful shutdown and health checks',
    description:
      'Shut down an Express API in containers without dropping requests: handle SIGTERM once, fail readiness, finish the work, and close Redis and Postgres last.',
  },
  'idempotency-keys/nextjs-postgres': {
    title: 'Idempotency key: safe API retries in Next.js + Postgres',
    description:
      'Store each idempotency key in Postgres with a request hash and the response: replay finished requests, return 409 while one runs and 422 if the body changed.',
  },
  'in-app-notifications/express-postgres': {
    title: 'In-app notification system design: Express + Postgres',
    description:
      'Database design for in-app notifications: one row per recipient written with the change, no duplicates, a capped unread count, keyset pages and polling.',
  },
  'inventory-stock/express-postgres': {
    title: 'Inventory database design for Express + Postgres',
    description:
      'Inventory database design that stays correct under concurrent sales: append-only stock movements, guarded balance updates, and reversals instead of deletes.',
  },
  'invoice-totals/express-postgres': {
    title: 'Invoice totals, tax and rounding in Express + Postgres',
    description:
      'Calculate invoice totals on the server: numeric money in Postgres, a decimal library, one rounding helper, tax stored per line and credit notes for fixes.',
  },
  'llm-provider-fallback/node': {
    title: 'LLM fallback and rate limits across providers in Node.js',
    description:
      'Fall back between LLM providers in Node.js: one router, shared per-model quotas, failover only on rate-limit and provider errors, and validated JSON replies.',
  },
  'multi-tenancy/express-postgres': {
    title: 'Tenant isolation in Postgres with row-level security',
    description:
      'Multi-tenant database design for a B2B SaaS: tenant_id on every table, the tenant taken from the session, and forced Postgres row-level security behind it.',
  },
  'oauth-login/express': {
    title: 'Sign in with Google in Node.js: OAuth for an Express API',
    description:
      'Add Google, GitHub or Discord sign-in to an Express API: state, PKCE and a nonce in a server-side session, verified emails only, and no tokens in URLs.',
  },
  'outbound-http/node': {
    title: 'Node.js fetch: timeouts, retries, exponential backoff',
    description:
      'Call third-party APIs from Node.js safely: a total timeout on every fetch, exponential backoff with jitter, Retry-After, and idempotency keys on POSTs.',
  },
  'payments-webhooks/nextjs-postgres': {
    title: 'Stripe and Razorpay webhooks in Next.js + Postgres',
    description:
      'Handle Stripe and Razorpay webhooks in Next.js: verify the signature on the raw body, store each event once, return 2xx fast and fulfil from a worker.',
  },
  'pdf-generation/express': {
    title: 'Generate PDF invoices in Node.js with PDFKit + Express',
    description:
      'Generate invoice, receipt and report PDFs in Node.js with PDFKit: a Unicode font, table headers on every page, short-lived signed links and safe filenames.',
  },
  'plan-limits/express-postgres': {
    title: 'SaaS usage limits and feature gating: Express + Postgres',
    description:
      "Enforce SaaS usage limits and feature gating from one entitlements module, synced from payment webhooks, with each cap checked inside the write's transaction.",
  },
  'rate-limiting/nextjs-postgres': {
    title: 'Next.js rate limiting with a Postgres counter',
    description:
      'Rate-limit Next.js Route Handlers and Server Actions: limits per account or API key plus IP, a shared Postgres counter, and 429 responses with Retry-After.',
  },
  'roles-permissions/express-postgres': {
    title: 'RBAC in Node.js: database design for Express + Postgres',
    description:
      'Role-based access control for Node.js and Postgres: a permission catalogue in code, roles per tenant, checks on every route and record, and an audit log.',
  },
  'scheduled-jobs/node-postgres': {
    title: 'Node.js cron jobs with Postgres that run once per slot',
    description:
      'Run cron jobs in Node.js that never repeat or silently skip: one scheduler, a unique Postgres row per slot, a named time zone and an alert on missed runs.',
  },
  'security-headers/nextjs': {
    title: 'Next.js security headers and Content Security Policy',
    description:
      'Set security headers in Next.js: a nonce-based Content Security Policy from proxy.ts, in Report-Only first, plus HSTS, nosniff and Permissions-Policy.',
  },
  'slash-commands/discordjs': {
    title: 'discord.js slash commands, buttons and modals',
    description:
      'Build Discord slash commands with discord.js: deploy them from a script, answer within 3 seconds, keep personal replies private and act as the linked user.',
  },
  'ssrf-safe-fetch/node': {
    title: 'SSRF prevention in Node.js: fetch user URLs safely',
    description:
      'Prevent SSRF when Node.js fetches a URL a user typed: check every resolved IP at connect time, re-check redirects, allow only public addresses, cap size.',
  },
  'team-invites/express-postgres': {
    title: 'Team invite flow for a SaaS on Express + Postgres',
    description:
      "Build a team invite flow for a multi-tenant SaaS: hashed random tokens, a 7-day expiry, links that work once, and roles capped at the inviter's own.",
  },
  'technical-seo/astro': {
    title: 'Astro SEO: metadata, sitemap and structured data',
    description:
      'Technical SEO for an Astro site: one component for titles and canonicals, @astrojs/sitemap with lastmod, escaped JSON-LD, a check after build and IndexNow.',
  },
  'technical-seo/nextjs': {
    title: 'Next.js SEO: metadata, sitemap and canonical URLs',
    description:
      'Technical SEO for the Next.js App Router: metadataBase, canonicals and og:image in generateMetadata, robots.ts, a cached sitemap and a CI check.',
  },
  'transactional-email/nextjs-postgres': {
    title: 'Send email from Next.js: outbox, worker and DMARC',
    description:
      'Send transactional email from Next.js reliably: a Postgres outbox, a worker with idempotency keys, a DMARC-aligned subdomain and bounce suppression.',
  },
  'wallet-balance/express-mongodb': {
    title: 'Wallet system design in MongoDB without double spending',
    description:
      'Design a wallet balance that cannot be spent twice: one guarded debit, an insert-only ledger and the business change in a single MongoDB transaction.',
  },
  'web-analytics/astro': {
    title: 'Astro analytics: cookieless, or GA4 with cookie consent',
    description:
      'Add analytics to an Astro site: cookieless counts first, Google Analytics 4 only when you need it, with Consent Mode v2 defaults and a consent banner.',
  },
  'websocket-rooms/node': {
    title: 'WebSocket rooms and authentication in Node.js',
    description:
      'Build WebSocket or Socket.IO rooms in Node.js: check Origin and sign-in first, authorize every room action, resume missed messages and scale with Redis.',
  },
};
