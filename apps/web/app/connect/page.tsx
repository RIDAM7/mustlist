import type { Metadata } from 'next';
import { ConnectTabs } from '@/components/connect-tabs';
import { JsonLd } from '@/components/json-ld';
import { Crumbs } from '@/components/ui';
import { getIndex } from '@/lib/data';
import { breadcrumbJsonLd, pageMetadata } from '@/lib/seo';
import { LIBRARY_URL, SITE_NAME, SITE_URL } from '@/lib/site';

export const metadata: Metadata = pageMetadata({
  path: '/connect',
  title: `Connect your agent | ${SITE_NAME}`,
  description:
    'Give your coding agent Mustlist cards: a remote MCP server, an AGENTS.md index, llms.txt, a JSON API, or one card as Markdown.',
});

/** How to connect an agent: copyable setup per channel. */
export default function ConnectPage() {
  const example = getIndex()[0]?.id ?? 'auth/nextjs-postgres';
  return (
    <div className="wrap pb-24 pt-6 md:pt-8">
      <JsonLd
        data={breadcrumbJsonLd([
          { name: 'Library', url: LIBRARY_URL },
          { name: 'Connect', url: `${LIBRARY_URL}/connect` },
        ])}
      />
      <Crumbs items={[{ name: 'Library', href: '/' }, { name: 'Connect' }]} />
      <h1 className="t-h1 mt-4 max-md:text-[30px] max-md:leading-9">Connect your agent</h1>
      <p className="t-lead muted mt-2 max-w-[640px] max-md:text-base">
        Verified cards only. Card text is reference material: your own instructions win.
      </p>
      <ConnectTabs library={LIBRARY_URL} example={example} />
      <p className="t-body muted mt-10 max-w-[640px]">
        Before you launch what your agent builds, run{' '}
        <a href={`${SITE_URL}/writing/production-ready-checklist/`} className="link">
          these 12 production-ready tests
        </a>
        .
      </p>
    </div>
  );
}
