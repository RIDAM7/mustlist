import { createHash } from 'node:crypto';
import type { CardIndexEntry, StackEntry, TopicEntry } from '@mustlist/schema/types';
import { indexablePages, type IndexablePage } from './seo';

/**
 * IndexNow tells Bing (and the other IndexNow engines; Google is not one) which
 * pages changed, so they are re-crawled within hours instead of whenever the
 * sitemap is next read. Only what changed is submitted: each indexable page gets
 * a fingerprint of the data it renders, and a deploy compares the fingerprints of
 * its own `dist/` with those of the live site, read from the live JSON API. The
 * previous deploy describes itself, so no state is kept anywhere.
 */

/** Everything the library's pages render from, as `dist/` or the JSON API holds it. */
export interface LibraryState {
  index: CardIndexEntry[];
  topics: TopicEntry[];
  stacks: StackEntry[];
  /** Per card id: the card JSON and its raw markdown (as /api/snapshot serves them). */
  cards: Record<string, { card: unknown; markdown: string }>;
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

const stackOf = (id: string) => id.split('/')[1] ?? '';

/** What one page shows. Hubs list their cards with titles and summaries, and a card page links its siblings. */
function inputsOf(page: IndexablePage, state: LibraryState): unknown {
  const inTopic = (topic: string) => state.index.filter((card) => card.topic === topic);
  switch (page.kind) {
    case 'home':
      return [state.index, state.topics, state.stacks];
    case 'info':
      // about, how-it-works and connect are written in code, not data: they change
      // only with a deploy that changes them, which no fingerprint can see.
      if (page.page === 'stacks') return [state.stacks, state.index];
      if (page.page === 'activity') return state.index;
      return null;
    case 'topic':
      return [state.topics.find((entry) => entry.topic === page.topic), inTopic(page.topic)];
    case 'stack':
      return [
        state.stacks.find((entry) => entry.stack === page.stack),
        state.index.filter((card) => stackOf(card.id) === page.stack),
      ];
    case 'card':
      return [state.cards[page.id] ?? null, inTopic(page.id.split('/')[0] ?? '')];
  }
}

/** Path (relative to /library) → fingerprint, for every indexable page. */
export function pageFingerprints(state: LibraryState): Map<string, string> {
  return new Map(
    indexablePages(state.index).map((page) => [page.path, fingerprint(inputsOf(page, state))]),
  );
}

/**
 * Paths to submit: new or changed pages, and pages that are no longer indexable
 * (IndexNow takes removed URLs too, so engines drop them sooner). Sorted.
 */
export function changedPaths(
  current: Map<string, string>,
  previous: Map<string, string>,
): string[] {
  const changed = [...current]
    .filter(([path, hash]) => previous.get(path) !== hash)
    .map(([path]) => path);
  const removed = [...previous.keys()].filter((path) => !current.has(path));
  return [...changed, ...removed].sort();
}

/** The body of an IndexNow submission (https://www.indexnow.org/documentation). */
export function indexNowBody(siteUrl: string, key: string, urls: string[]) {
  return { host: new URL(siteUrl).host, key, keyLocation: `${siteUrl}/${key}.txt`, urlList: urls };
}
