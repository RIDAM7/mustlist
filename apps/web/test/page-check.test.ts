import { describe, expect, it } from 'vitest';
import { checkPages } from '@/lib/page-check';
import { cardPageTitle, pageMetadata, stackDescription, topicDescription } from '@/lib/seo';
import { LIBRARY_URL } from '@/lib/site';

const url = `${LIBRARY_URL}/auth`;

function page(overrides: Record<string, string> = {}, extra = '') {
  const meta: Record<string, string> = {
    description: 'Auth, built properly.',
    robots: 'max-image-preview:large',
    'og:title': 'Auth',
    'og:description': 'Auth, built properly.',
    'og:type': 'website',
    'og:url': url,
    'og:site_name': 'Mustlist',
    'og:image': `${LIBRARY_URL}/og-image.png`,
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': 'Mustlist',
    'twitter:card': 'summary_large_image',
    ...overrides,
  };
  const tags = Object.entries(meta).map(([name, content]) =>
    name.startsWith('og:')
      ? `<meta property="${name}" content="${content}"/>`
      : `<meta name="${name}" content="${content}"/>`,
  );
  return `<title>${overrides.title ?? 'Auth | Mustlist'}</title>${tags.join('')}<link rel="canonical" href="${url}"/>${extra}`;
}

const check = (html: string, sitemap = [url]) => checkPages([{ path: '/auth', html }], sitemap);
const jsonLd = (data: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

describe('checkPages', () => {
  it('passes a complete page', () => {
    expect(check(page({}, jsonLd({ url, author: { url: 'https://ridamagrawal.com' } })))).toEqual(
      [],
    );
  });

  it.each([
    ['a long title', page({ title: 'x'.repeat(61) }), 'title is 61'],
    ['a long description', page({ description: 'x'.repeat(161) }), 'description is 161'],
    ['no description', page({ description: '' }), 'no description'],
    ['another og:url', page({ 'og:url': `${url}/` }), 'og:url is'],
    ['a missing share tag', page({ 'og:image:alt': '' }), 'no og:image:alt'],
    ['a second canonical', page({}, `<link rel="canonical" href="${url}/"/>`), 'canonical is'],
    ['noindex', page({ robots: 'noindex, follow' }), 'carries noindex'],
    ['a snippet cap', page({ robots: 'max-snippet:50' }), 'carries max-snippet:50'],
    ['nosnippet for one crawler', page({ googlebot: 'nosnippet' }), 'carries nosnippet'],
    ['a section cut from snippets', page({}, '<p data-nosnippet="">x</p>'), 'data-nosnippet'],
    ['a stale JSON-LD URL', page({}, jsonLd({ item: `${url}/gone` })), 'JSON-LD names'],
    ['a slashed link', page({}, '<a href="/library/auth/">Auth</a>'), 'trailing slash'],
  ])('fails %s', (_, html, message) => {
    expect(check(html)).toEqual([expect.stringContaining(message)]);
  });

  it('counts characters as shown, not as escaped', () => {
    expect(check(page({ title: `${'x'.repeat(59)}&amp;` }))).toEqual([]);
  });

  it('allows an unlimited snippet and text about nosnippet', () => {
    expect(check(page({ robots: 'max-snippet:-1' }, '<p>data-nosnippet and noindex</p>'))).toEqual(
      [],
    );
  });

  it('fails pages that share a title or description', () => {
    const twin = page().replaceAll(url, `${url}-2`);
    const problems = checkPages(
      [
        { path: '/auth', html: page() },
        { path: '/auth-2', html: twin },
      ],
      [url, `${url}-2`],
    );
    expect(problems).toEqual([
      expect.stringContaining('/auth-2: same title as /auth'),
      expect.stringContaining('/auth-2: same description as /auth'),
    ]);
  });

  it('fails when the sitemap and the pages disagree', () => {
    expect(check(page(), [`${url}/old`])).toEqual([
      '/auth: not in the sitemap',
      `sitemap: lists ${url}/old, not an indexable page`,
    ]);
  });
});

describe('page metadata', () => {
  it('names the page the same way in its canonical and og:url', () => {
    const meta = pageMetadata({ path: '/auth', title: 'Auth | Mustlist', description: 'Auth.' });
    expect(meta.alternates?.canonical).toBe(url);
    expect(meta.openGraph).toMatchObject({ url, title: 'Auth', siteName: 'Mustlist' });
  });

  it('falls back to the topic and stack when a card title is too long to show', () => {
    const card = {
      id: 'slash-commands/discordjs',
      topic: 'slash-commands',
      status: 'verified' as const,
    };
    expect(cardPageTitle({ ...card, title: 'x'.repeat(61) })).toBe(
      'Discord slash commands for discord.js | Mustlist',
    );
    expect(cardPageTitle({ ...card, title: 'x'.repeat(60) })).toBe('x'.repeat(60));
  });

  it('describes hubs by what they hold', () => {
    expect(topicDescription('auth', ['nextjs-postgres', 'any'])).toContain(
      'for Next.js + Postgres and any stack.',
    );
    expect(stackDescription('express', ['auth', 'caching', 'search', 'plan-limits'])).toContain(
      'Auth, Caching, Search and more.',
    );
  });
});
