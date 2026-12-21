import { describe, expect, it } from 'vitest';
import type { CardIndexEntry } from '@mustlist/schema/types';
import { changedPaths, indexNowBody, pageFingerprints, type LibraryState } from '@/lib/indexnow';
import { indexablePages } from '@/lib/seo';

const entry = (
  id: string,
  status: CardIndexEntry['status'],
  summary = 'Do it well.',
): CardIndexEntry => {
  const [topic = ''] = id.split('/');
  return {
    id,
    title: id,
    topic,
    stack: ['postgres'],
    summary,
    status,
    last_verified: status === 'draft' ? null : '2026-12-01',
    card_version: '1.0.0',
    url: `https://ridamagrawal.com/library/${id}`,
  };
};

function state(index: CardIndexEntry[]): LibraryState {
  const ids = index.map((card) => card.id);
  return {
    index,
    topics: [...new Set(index.map((card) => card.topic))].map((topic) => ({
      topic,
      cards: ids.filter((id) => id.startsWith(`${topic}/`)),
    })),
    stacks: [...new Set(ids.map((id) => id.split('/')[1] ?? ''))].map((stack) => ({
      stack,
      cards: ids.filter((id) => id.endsWith(`/${stack}`)),
    })),
    cards: Object.fromEntries(
      index.map((card) => [card.id, { card, markdown: `# ${card.title}` }]),
    ),
  };
}

const base = [
  entry('auth/nextjs-postgres', 'verified'),
  entry('caching/nextjs-postgres', 'verified'),
  entry('caching/node', 'stale'),
  entry('rate-limiting/express', 'draft'),
];

describe('indexable pages', () => {
  it('lists the home, info pages, hubs with a public card, and public cards, in sitemap order', () => {
    expect(indexablePages(base).map((page) => page.path)).toEqual([
      '',
      '/about',
      '/how-it-works',
      '/connect',
      '/stacks',
      '/activity',
      '/auth',
      '/caching',
      '/stacks/nextjs-postgres',
      '/stacks/node',
      '/auth/nextjs-postgres',
      '/caching/nextjs-postgres',
      '/caching/node',
    ]);
  });
});

describe('IndexNow fingerprints', () => {
  it('fingerprints every indexable page, and the same data the same way', () => {
    const current = pageFingerprints(state(base));
    expect([...current.keys()]).toEqual(indexablePages(base).map((page) => page.path));
    expect(changedPaths(current, pageFingerprints(state(base)))).toEqual([]);
  });

  it("marks a card's page and the pages that list it when its summary changes", () => {
    const edited = base.map((card) =>
      card.id === 'caching/node' ? entry('caching/node', 'stale', 'Do it better.') : card,
    );
    expect(changedPaths(pageFingerprints(state(edited)), pageFingerprints(state(base)))).toEqual([
      '',
      '/activity',
      '/caching',
      '/caching/nextjs-postgres',
      '/caching/node',
      '/stacks',
      '/stacks/node',
    ]);
  });

  it("marks only the card's own page when just its body changes", () => {
    const edited = state(base);
    edited.cards['auth/nextjs-postgres'] = { card: base[0], markdown: '# Rewritten' };
    expect(changedPaths(pageFingerprints(edited), pageFingerprints(state(base)))).toEqual([
      '/auth/nextjs-postgres',
    ]);
  });

  it('submits a newly verified card with its new hubs, and a card that went back to draft', () => {
    const promoted = base.map((card) =>
      card.id === 'rate-limiting/express' ? entry('rate-limiting/express', 'verified') : card,
    );
    const submitted = changedPaths(
      pageFingerprints(state(promoted)),
      pageFingerprints(state(base)),
    );
    expect(submitted).toEqual(
      expect.arrayContaining(['/rate-limiting', '/rate-limiting/express', '/stacks/express']),
    );

    const demoted = changedPaths(pageFingerprints(state(base)), pageFingerprints(state(promoted)));
    expect(demoted).toEqual(
      expect.arrayContaining(['/rate-limiting', '/rate-limiting/express', '/stacks/express']),
    );
  });

  it('never marks the pages written in code', () => {
    const edited = base.map((card) => ({ ...card, summary: 'Everything changed.' }));
    const submitted = changedPaths(pageFingerprints(state(edited)), pageFingerprints(state(base)));
    expect(submitted).not.toContain('/about');
    expect(submitted).not.toContain('/how-it-works');
    expect(submitted).not.toContain('/connect');
  });
});

describe('IndexNow request', () => {
  it('names the host and the key file at the domain root', () => {
    expect(
      indexNowBody('https://ridamagrawal.com', 'abc123', ['https://ridamagrawal.com/library/auth']),
    ).toEqual({
      host: 'ridamagrawal.com',
      key: 'abc123',
      keyLocation: 'https://ridamagrawal.com/abc123.txt',
      urlList: ['https://ridamagrawal.com/library/auth'],
    });
  });
});
