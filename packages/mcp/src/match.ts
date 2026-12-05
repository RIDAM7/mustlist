/**
 * Matching helpers: free-text features to topics, and a project's stack to a card's stack.
 * Pure functions, no I/O.
 */

/** Words people use for each topic. The topic slug and its words always match too. */
export const TOPIC_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  auth: [
    'authentication',
    'login',
    'log in',
    'logout',
    'sign in',
    'signin',
    'sign up',
    'signup',
    'register',
    'registration',
    'session',
    'sessions',
    'password',
    'passwords',
    'password reset',
    'mfa',
    '2fa',
    'two-factor',
    'accounts',
  ],
  'oauth-login': [
    'oauth',
    'oidc',
    'openid connect',
    'social login',
    'sign in with google',
    'sign in with github',
    'login with google',
    'google login',
    'github login',
    'discord login',
  ],
  'rate-limiting': [
    'rate limit',
    'rate limiter',
    'ratelimit',
    'throttle',
    'throttling',
    '429',
    'brute force',
    'abuse',
    'quota',
  ],
  'payments-webhooks': [
    'payment',
    'payments',
    'webhook',
    'webhooks',
    'stripe',
    'razorpay',
    'checkout',
    'billing',
    'subscription',
    'subscriptions',
  ],
  'file-uploads': [
    'upload',
    'uploads',
    'file upload',
    'file uploads',
    'image upload',
    'attachments',
    'presigned url',
    's3 upload',
    'storage',
  ],
  caching: ['cache', 'caches', 'cached', 'use cache', 'revalidate', 'revalidation', 'cdn', 'isr'],
  'background-jobs': [
    'background job',
    'background jobs',
    'job queue',
    'queue',
    'queues',
    'worker',
    'workers',
  ],
  'connection-pooling': [
    'connection pool',
    'connection pooling',
    'too many connections',
    'pgbouncer',
    'pooler',
  ],
  'idempotency-keys': [
    'idempotency',
    'idempotent',
    'double submit',
    'duplicate orders',
    'retry-safe',
  ],
  'transactional-email': [
    'email',
    'emails',
    'transactional email',
    'verification email',
    'reset email',
  ],
  'security-headers': [
    'csp',
    'content security policy',
    'hsts',
    'security headers',
    'clickjacking',
  ],
  'inventory-stock': ['inventory', 'stock', 'stock levels', 'warehouse', 'oversell', 'overselling'],
  'document-numbering': [
    'invoice number',
    'invoice numbers',
    'order number',
    'order numbers',
    'receipt numbers',
    'gapless',
  ],
  'invoice-totals': ['invoice', 'invoices', 'tax', 'gst', 'vat', 'totals', 'rounding', 'money'],
  'dates-and-timezones': [
    'timezone',
    'timezones',
    'time zone',
    'time zones',
    'business day',
    'daylight saving',
    'dst',
  ],
  'multi-tenancy': [
    'multi-tenant',
    'multi tenant',
    'tenant',
    'tenants',
    'tenant isolation',
    'workspaces',
  ],
  'roles-permissions': [
    'rbac',
    'roles',
    'permissions',
    'role based access',
    'access control',
    'authorization',
  ],
  'team-invites': ['invite', 'invites', 'invitation', 'invitations', 'invite link', 'team members'],
  'plan-limits': ['plan limits', 'usage limits', 'usage caps', 'entitlements', 'seat limits'],
  'approval-workflow': ['approval', 'approvals', 'approve', 'leave requests', 'moderation'],
  'in-app-notifications': [
    'notification',
    'notifications',
    'unread',
    'notification bell',
    'notification center',
  ],
  'database-backups': [
    'backup',
    'backups',
    'restore',
    'pg dump',
    'data export',
    'disaster recovery',
  ],
  'pdf-generation': ['pdf', 'pdfs', 'invoice pdf', 'pdf invoice', 'pdf invoices'],
  'technical-seo': [
    'seo',
    'sitemap',
    'sitemaps',
    'robots.txt',
    'meta tags',
    'structured data',
    'canonical',
    'json-ld',
  ],
  'contact-form': ['contact form', 'lead form', 'contact us', 'enquiry form', 'inquiry form'],
  'web-analytics': [
    'analytics',
    'google analytics',
    'ga4',
    'page views',
    'conversions',
    'consent mode',
  ],
  'websocket-rooms': [
    'websocket',
    'websockets',
    'realtime',
    'real-time',
    'chat',
    'socket.io',
    'presence',
  ],
  'slash-commands': ['discord bot', 'discord', 'slash commands', 'bot commands'],
  'wallet-balance': ['wallet', 'wallets', 'credits', 'coins', 'points balance', 'prepaid balance'],
  'capacity-booking': [
    'booking',
    'bookings',
    'reservations',
    'slots',
    'waitlist',
    'overbooking',
    'event seats',
  ],
  'env-validation': ['env', 'environment variables', 'env vars', 'configuration', 'dotenv'],
  'llm-provider-fallback': [
    'llm',
    'llms',
    'openai',
    'gemini',
    'ollama',
    'ai provider',
    'model fallback',
  ],
  'scheduled-jobs': [
    'cron',
    'cron job',
    'cron jobs',
    'scheduler',
    'scheduled jobs',
    'scheduled task',
    'daily digest',
  ],
  'graceful-shutdown': [
    'shutdown',
    'sigterm',
    'health check',
    'health checks',
    'readiness',
    'liveness',
  ],
  'outbound-http': [
    'third-party api',
    'api calls',
    'http client',
    'retries',
    'timeouts',
    'backoff',
  ],
  'db-migrations': ['migration', 'migrations', 'schema changes', 'migrate'],
  'ssrf-safe-fetch': [
    'ssrf',
    'fetch url',
    'link preview',
    'link previews',
    'url import',
    'user urls',
  ],
};

/** Package and product names that mean the same technology slug. */
const TECH_ALIASES: Readonly<Record<string, string>> = {
  next: 'nextjs',
  'next.js': 'nextjs',
  nextjs: 'nextjs',
  pg: 'postgres',
  postgresql: 'postgres',
  postgres: 'postgres',
  'postgres.js': 'postgres',
  '@neondatabase/serverless': 'postgres',
  '@vercel/postgres': 'postgres',
  neon: 'postgres',
  supabase: 'postgres',
  '@supabase/supabase-js': 'postgres',
  s3: 's3',
  'aws-s3': 's3',
  '@aws-sdk/client-s3': 's3',
  node: 'nodejs',
  'node.js': 'nodejs',
  nodejs: 'nodejs',
  ts: 'typescript',
  typescript: 'typescript',
  express: 'express',
  mysql: 'mysql',
  mysql2: 'mysql',
  sqlite: 'sqlite',
  'better-sqlite3': 'sqlite',
  mongodb: 'mongodb',
  mongoose: 'mongodb',
  redis: 'redis',
  ioredis: 'redis',
  prisma: 'prisma',
  '@prisma/client': 'prisma',
  django: 'django',
  react: 'react',
  astro: 'astro',
  'discord.js': 'discordjs',
  discordjs: 'discordjs',
};

/** A dependency name -> its technology slug, only for packages we know: `pg` -> `postgres`. */
export function packageTech(name: string): string | undefined {
  return TECH_ALIASES[name.trim().toLowerCase()];
}

/** Lowercase, trim, and collapse separators: `  Next.js  ` -> `next.js`. */
function clean(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** One technology name -> its slug: `next` -> `nextjs`, `PostgreSQL` -> `postgres`. */
export function techSlug(value: string): string {
  const key = clean(value);
  return TECH_ALIASES[key] ?? key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/**
 * A stack as given by an agent -> technology slugs. Accepts arrays and
 * compound values: `["Next.js + Postgres"]`, `["nextjs-postgres"]`, `["next", "pg"]`.
 */
export function techSlugs(stack: readonly string[] | undefined): string[] {
  const slugs = new Set<string>();
  for (const value of stack ?? []) {
    const whole = clean(value);
    if (TECH_ALIASES[whole]) {
      slugs.add(TECH_ALIASES[whole]);
      continue;
    }
    for (const part of whole.split(/[\s,+/]+|-(?=[a-z])/)) {
      if (part) slugs.add(techSlug(part));
    }
  }
  slugs.delete('');
  return [...slugs].sort();
}

/**
 * The technologies a card is written for, from its id, named like `techSlugs`
 * names a project's stack: `auth/nextjs-postgres` -> nextjs, postgres, and
 * `outbound-http/node` -> nodejs.
 */
export function cardTechs(id: string): string[] {
  const stack = id.split('/')[1] ?? '';
  return stack === 'any' ? [] : stack.split('-').filter(Boolean).map(techSlug);
}

/** Frameworks that run on Node.js: a project using one also has `nodejs`. */
const RUNS_ON_NODE: ReadonlySet<string> = new Set([
  'nextjs',
  'express',
  'astro',
  'discordjs',
  'fastify',
  'nestjs',
  'koa',
]);

/** A project's technologies plus the ones they imply (Express implies Node.js). */
function projectTechs(stack: readonly string[]): Set<string> {
  const have = new Set(stack);
  if (stack.some((tech) => RUNS_ON_NODE.has(tech))) have.add('nodejs');
  return have;
}

/** True when the project's stack has every technology the card is written for. */
export function stackFits(id: string, stack: readonly string[]): boolean {
  const have = projectTechs(stack);
  return cardTechs(id).every((tech) => have.has(tech));
}

/** How many of the card's technologies the project has. */
export function stackOverlap(id: string, stack: readonly string[]): number {
  const have = projectTechs(stack);
  return cardTechs(id).filter((tech) => have.has(tech)).length;
}

const slugify = (value: string) =>
  clean(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Topics a free-text feature names, best first. Matches the topic slug, the topic
 * written as words ("rate limiting"), and the keywords above, as whole words.
 */
export function topicsForFeature(feature: string, topics: readonly string[]): string[] {
  const text = ` ${clean(feature).replace(/[^a-z0-9.@/+ -]+/g, ' ')} `;
  const slug = slugify(feature);
  const scores = new Map<string, number>();
  for (const topic of topics) {
    if (slug === topic) {
      scores.set(topic, 100);
      continue;
    }
    const phrases = [topic, topic.replace(/-/g, ' '), ...(TOPIC_KEYWORDS[topic] ?? [])];
    let best = 0;
    for (const phrase of phrases) {
      if (text.includes(` ${phrase} `)) best = Math.max(best, phrase.length);
    }
    if (best > 0) scores.set(topic, best);
  }
  return [...scores].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([topic]) => topic);
}
