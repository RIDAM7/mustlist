import { TECHNOLOGY_NAMES, stackTitle, topicTitle } from '@mustlist/schema/site';

/**
 * Display names and one-line descriptions for topics. Cards define which topics
 * exist; this only adds the words the site shows. Unknown topics fall back to
 * the slug ("background-jobs" -> "Background jobs").
 */
const TOPICS: Record<string, { name: string; line: string; lead?: string }> = {
  auth: {
    name: 'Auth',
    line: 'Sessions, password hashing, reset, MFA.',
    lead: 'Sign-up, sessions, passwords, reset and MFA.',
  },
  'payments-webhooks': {
    name: 'Payment webhooks',
    line: 'Verify signatures, store events once, fulfil server-side.',
    lead: 'Signature checks, events stored once, fulfilment you can trust.',
  },
  'rate-limiting': {
    name: 'Rate limiting',
    line: 'Per-account and per-IP limits in a shared store.',
    lead: 'Limits per account and per IP, kept in a shared store.',
  },
  'file-uploads': {
    name: 'File uploads',
    line: 'Presigned uploads, type and size checks, private by default.',
    lead: 'Presigned uploads, type and size checks, private by default.',
  },
  caching: {
    name: 'Caching',
    line: 'Cache what is safe; invalidate on write.',
    lead: 'Cache what is safe, and invalidate it when data changes.',
  },
  'background-jobs': {
    name: 'Background jobs',
    line: 'Queues, retries and idempotent workers.',
    lead: 'Durable queues, retries with backoff and workers that are safe to run twice.',
  },
  'connection-pooling': {
    name: 'Connection pooling',
    line: 'Serverless functions without running out of connections.',
    lead: 'One pool per instance, a pooler in front of Postgres, migrations on a direct connection.',
  },
  'multi-tenancy': {
    name: 'Multi-tenancy',
    line: 'Tenant isolation in one database.',
    lead: 'The tenant from the session only, tenant_id on every table, and row-level security as a backstop.',
  },
  'roles-permissions': {
    name: 'Roles and permissions',
    line: 'RBAC that takes effect at once and cannot be escalated.',
    lead: 'Permissions read on every request, no granting what you do not hold, and an audit of every change.',
  },
  'inventory-stock': {
    name: 'Inventory stock',
    line: 'Stock levels that stay right under concurrent orders.',
    lead: 'A movement ledger, guarded balance updates and reversals instead of edits.',
  },
  'document-numbering': {
    name: 'Document numbering',
    line: 'Gapless invoice and order numbers per tenant.',
    lead: 'A counter claimed last in the document’s transaction, so a rollback returns the number.',
  },
  'invoice-totals': {
    name: 'Invoice totals and tax',
    line: 'Money, tax and rounding computed on the server.',
    lead: 'Totals recomputed from stored prices, decimal money and one rounding rule.',
  },
  'dates-and-timezones': {
    name: 'Dates and time zones',
    line: 'Business days, “today” and reports in the right zone.',
    lead: 'Calendar days as dates, moments as timestamptz and one named business time zone.',
  },
  'oauth-login': {
    name: 'OAuth sign-in',
    line: 'Sign in with Google, GitHub or Discord, done safely.',
    lead: 'State, PKCE and a server-side session, with accounts linked only by verified email.',
  },
  'ssrf-safe-fetch': {
    name: 'SSRF-safe fetch',
    line: 'Fetch URLs that users typed without reaching your network.',
    lead: 'Every resolved address checked at connect time, redirects re-checked, size and time capped.',
  },
  'scheduled-jobs': {
    name: 'Scheduled jobs',
    line: 'Cron that runs once per slot, never twice, never silently skipped.',
    lead: 'One trigger, a unique claim per slot and an alert when a slot has no successful run.',
  },
  'graceful-shutdown': {
    name: 'Graceful shutdown',
    line: 'Deploys that drop no requests or jobs.',
    lead: 'SIGTERM handled once, connections drained, and liveness kept apart from readiness.',
  },
  'outbound-http': {
    name: 'Outbound HTTP calls',
    line: 'Timeouts, retries and idempotency for third-party APIs.',
    lead: 'A deadline on every call, backoff with jitter and Retry-After, never inside a transaction.',
  },
  'approval-workflow': {
    name: 'Approval workflows',
    line: 'Request, decide once, notify: leave, expenses, refunds, moderation.',
    lead: 'A guarded status change so one decision wins, and an append-only history of who decided.',
  },
  'in-app-notifications': {
    name: 'In-app notifications',
    line: 'The bell icon: unread counts that never lose a notification.',
    lead: 'One row per recipient, written in the change’s own transaction, with retention and preferences.',
  },
  'team-invites': {
    name: 'Team invites',
    line: 'Invite links that are single-use and can’t escalate roles.',
    lead: 'Hashed, expiring tokens, accepted in one transaction, into roles the inviter may grant.',
  },
  'plan-limits': {
    name: 'Plan limits',
    line: 'Seat and usage caps that hold under concurrency and failed payments.',
    lead: 'One entitlements module, caps checked inside the write, and downgrades that never lock data.',
  },
  'database-backups': {
    name: 'Database backups',
    line: 'Backups that actually restore, plus per-tenant export.',
    lead: 'Provider point-in-time recovery plus encrypted off-site dumps and a scheduled restore drill.',
  },
  'pdf-generation': {
    name: 'PDF generation',
    line: 'Invoices and reports as PDFs, with fonts, pages and access control.',
    lead: 'Errors that return a 500 instead of hanging, embedded fonts, own pagination and private links.',
  },
  'technical-seo': {
    name: 'Technical SEO',
    line: 'Metadata, canonicals, robots, sitemaps and structured data.',
    lead: 'One source of metadata, sitemaps that never cache an empty list, and checks that fail the build.',
  },
  'contact-form': {
    name: 'Contact forms',
    line: 'Lead forms that store first, stop spam and keep little personal data.',
    lead: 'Saved before any email, silent spam traps, hashed IPs and an auto-reply that relays nothing.',
  },
  'web-analytics': {
    name: 'Web analytics',
    line: 'Page views and conversions without hurting speed or consent.',
    lead: 'Cookieless counts first, GA4 only when needed, with region-aware consent defaults.',
  },
  'websocket-rooms': {
    name: 'WebSocket rooms',
    line: 'Realtime rooms with auth, heartbeats and more than one server.',
    lead: 'Origin and auth checks on connect, heartbeats, fan-out across instances and replay after reconnects.',
  },
  'slash-commands': {
    name: 'Discord slash commands',
    line: 'Bot commands, buttons and modals that answer in time and check who asked.',
    lead: 'Defer within three seconds, deploy commands from a script, and authorize the real user server-side.',
  },
  'wallet-balance': {
    name: 'Wallet balances',
    line: 'Credits, coins and points that can’t be double-spent.',
    lead: 'A guarded debit and a ledger entry in one transaction, with amounts from the server, not the client.',
  },
  'capacity-booking': {
    name: 'Capacity booking',
    line: 'Limited slots and waitlists without overbooking.',
    lead: 'One conditional claim per place, a unique registration per user, and holds that are released.',
  },
  'env-validation': {
    name: 'Environment validation',
    line: 'Config and secrets checked at startup, never shipped to the browser.',
    lead: 'One schema per process, parsed before anything runs, with no silent defaults for secrets.',
  },
  'llm-provider-fallback': {
    name: 'LLM provider fallback',
    line: 'Several LLM APIs within their rate limits, with validated output.',
    lead: 'Shared quota counters, failover only on provider errors, and replies checked against a schema.',
  },
  'db-migrations': {
    name: 'Database migrations',
    line: 'Schema changes once per release, with no downtime.',
    lead: 'Versioned SQL applied from a release step under a lock, in expand, backfill and contract steps.',
  },
  'transactional-email': {
    name: 'Transactional email',
    line: 'Verification, reset and receipts.',
    lead: 'Authenticated domains, sends from a queue, bounces and complaints suppressed.',
  },
  search: { name: 'Search', line: 'Full-text search in Postgres.' },
  'idempotency-keys': {
    name: 'Idempotency keys',
    line: 'Safe retries for writes.',
    lead: 'Retries that never charge, create or send twice.',
  },
  'security-headers': {
    name: 'Security headers',
    line: 'CSP, HSTS and the headers browsers enforce.',
    lead: 'A strict Content-Security-Policy, HSTS and the headers that stop framing and sniffing.',
  },
};

export function topicName(topic: string): string {
  return TOPICS[topic]?.name ?? topicTitle(topic);
}

export function topicLine(topic: string, fallback = ''): string {
  return TOPICS[topic]?.line ?? fallback;
}

export function topicLead(topic: string, fallback = ''): string {
  return TOPICS[topic]?.lead ?? TOPICS[topic]?.line ?? fallback;
}

/** `any` -> `any stack`, otherwise the usual stack title. */
export function stackName(stack: string): string {
  return stack === 'any' ? 'any stack' : stackTitle(stack);
}

export type TechKind = 'Framework' | 'Data store' | 'Infra' | 'Language';

/** What role each technology plays in a stack (used by Stacks and New request). */
export const TECH_KIND: Record<string, TechKind> = {
  nextjs: 'Framework',
  django: 'Framework',
  rails: 'Framework',
  sveltekit: 'Framework',
  laravel: 'Framework',
  express: 'Framework',
  react: 'Framework',
  nodejs: 'Framework',
  postgres: 'Data store',
  mysql: 'Data store',
  mongodb: 'Data store',
  sqlite: 'Data store',
  prisma: 'Data store',
  s3: 'Infra',
  redis: 'Infra',
  any: 'Infra',
  typescript: 'Language',
};

export function techName(slug: string): string {
  return TECHNOLOGY_NAMES[slug] ?? slug.charAt(0).toUpperCase() + slug.slice(1);
}

/** `nextjs-postgres` -> [{ k: 'Framework', v: 'Next.js' }, { k: 'Data store', v: 'Postgres' }] */
export function stackParts(stack: string): { k: string; v: string }[] {
  if (stack === 'any') return [{ k: 'Scope', v: 'Stack-independent guidance' }];
  const groups = new Map<string, string[]>();
  for (const slug of stack.split('-')) {
    const kind = TECH_KIND[slug] ?? 'Framework';
    groups.set(kind, [...(groups.get(kind) ?? []), techName(slug)]);
  }
  return [...groups].map(([k, v]) => ({ k, v: v.join(', ') }));
}

/** The technologies shown as chips in New request, in the order framework, data store, infra. */
export const STACK_CHOICES: { label: TechKind; items: string[] }[] = [
  { label: 'Framework', items: ['django', 'nextjs', 'rails', 'sveltekit', 'laravel'] },
  { label: 'Data store', items: ['postgres', 'mysql', 'mongodb', 'sqlite'] },
  { label: 'Infra', items: ['s3', 'redis', 'any'] },
];

/** `Payment webhooks` or `payments-webhooks` -> `payments-webhooks` (known names map back to their slug). */
export function topicSlug(text: string): string {
  const value = text.trim();
  const known = Object.entries(TOPICS).find(
    ([slug, info]) =>
      slug === value.toLowerCase() || info.name.toLowerCase() === value.toLowerCase(),
  );
  if (known) return known[0];
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** `Django + Next.js` or `django-nextjs` -> `django-nextjs`; `any stack` -> `any`. */
export function stackSlug(text: string): string {
  const value = text.trim().toLowerCase();
  if (value === 'any' || value === 'any stack') return 'any';
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) return value;
  return value
    .split(/\s*\+\s*|\s*,\s*|\s+and\s+/)
    .map((part) => part.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .join('-');
}
