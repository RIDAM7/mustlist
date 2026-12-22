/**
 * Runs after `next build` (package.json `build`) and fails it when an indexable page
 * would ship with a fault search engines or share cards would show (lib/page-check).
 * It reads the HTML that was built, not the code that should have built it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { getIndex } from '@/lib/data';
import { checkPages } from '@/lib/page-check';
import { indexablePages } from '@/lib/seo';

const SERVER = '.next/server';

/**
 * Built files by public name (`auth/nextjs-postgres.html`). A plain build keeps them in
 * `app/`; with a deployment adapter, as on Vercel, Next.js moves them to
 * `route-cache/<kind>/<hash of the route>/$/`.
 */
const files = new Map(
  readdirSync(SERVER, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .flatMap((file) => {
      const name = file.match(/^(?:app|route-cache\/[^/]+\/[^/]+\/\$)\/(.+\.(?:html|body))$/)?.[1];
      return name ? [[name, file] as const] : [];
    }),
);

function read(name: string): string {
  const file = files.get(name);
  if (!file) throw new Error(`check-pages: the build has no ${name} in ${SERVER}`);
  return readFileSync(`${SERVER}/${file}`, 'utf8');
}

const pages = indexablePages(getIndex()).map(({ path }) => ({
  path,
  html: read(`${path.slice(1) || 'index'}.html`),
}));
const sitemap = [...read('sitemap.xml.body').matchAll(/<loc>([^<]+)<\/loc>/g)].map(
  ([, loc]) => loc ?? '',
);

const problems = checkPages(pages, sitemap);
if (problems.length > 0) {
  console.error(`check-pages: ${problems.length} fault(s) in the built pages\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`check-pages: ${pages.length} indexable pages, no faults`);
