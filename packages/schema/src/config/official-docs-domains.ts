/**
 * Official documentation sources that a version entry's `docs` link may point to.
 *
 * - A domain entry (`stripe.com`) matches that host and its subdomains, so it also
 *   allows `docs.stripe.com`.
 * - A repository entry (`github.com/porsager/postgres`) is for projects whose only
 *   official docs are their repository README. It matches that exact host and that
 *   path or anything below it, never the rest of the host: `github.com` itself is
 *   never allowed.
 *
 * To add an entry: append it here (lowercase, no protocol) in the same pull request
 * as the card that needs it, and link the project's homepage in the PR so a reviewer
 * can confirm the source is official.
 */
export const OFFICIAL_DOCS_DOMAINS: readonly string[] = [
  'aistudio.google.com/docs',
  'astro.build',
  'authjs.dev',
  'better-auth.com',
  'bullmq.io',
  'croner.56k.guru',
  'developer.mozilla.org',
  'developers.openai.com',
  'discord.js.org',
  'docs.aws.amazon.com',
  'docs.ollama.com',
  'expressjs.com',
  'github.com/brianc/node-pg-copy-streams',
  'github.com/panva/openid-client',
  'github.com/porsager/postgres',
  'github.com/websockets/ws',
  'inngest.com',
  'mikemcl.github.io/decimal.js',
  'mongodb.com',
  'mongoosejs.com',
  'neon.com',
  'nextjs.org',
  'node-postgres.com',
  'nodejs.org',
  'nodemailer.com',
  'orm.drizzle.team',
  'passportjs.org',
  'pdfkit.org',
  'pgboss.io',
  'platform.claude.com/docs',
  'playwright.dev',
  'pptr.dev',
  'postgresql.org',
  'prisma.io',
  'razorpay.com',
  'react.dev',
  'react.email',
  'redis.io',
  'resend.com',
  'salsita.github.io/node-pg-migrate',
  'socket.io',
  'stripe.com',
  'upstash.com',
  'vercel.com',
  'worker.graphile.org',
  'zod.dev',
];

/** True when `url` is an https URL on the official docs allowlist. */
export function isOfficialDocsUrl(
  url: string,
  domains: readonly string[] = OFFICIAL_DOCS_DOMAINS,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.toLowerCase();
  return domains.some((entry) => {
    const slash = entry.indexOf('/');
    if (slash === -1) return host === entry || host.endsWith(`.${entry}`);
    const prefix = entry.slice(slash);
    return (
      host === entry.slice(0, slash) &&
      (path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}#`))
    );
  });
}
