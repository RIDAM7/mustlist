/**
 * IndexNow ping, run after `next build` by apps/web/vercel.json's buildCommand:
 * submits the /library pages this deploy changes, compared with the live site
 * (lib/indexnow). Run it from apps/web (`pnpm --filter @mustlist/web indexnow`).
 *
 * Pings only from a Vercel production build with INDEXNOW_KEY set (the key the
 * domain's root hosts at /<key>.txt, ridamagrawal.com's portfolio here). Anywhere
 * else, including a fork's deploy, it prints what it would submit. If the live
 * site can't be read, every indexable page is submitted: over-submitting once beats
 * silently never submitting again.
 *
 * Never fails the build: a search ping is not worth blocking a deploy over.
 */
import type { CardJSON, CardIndexEntry, StackEntry, TopicEntry } from '@mustlist/schema/types';
import { getCard, getIndex, getRawMarkdown, getStacks, getTopics } from '@/lib/data';
import { changedPaths, indexNowBody, pageFingerprints, type LibraryState } from '@/lib/indexnow';
import { LIBRARY_URL, SITE_URL } from '@/lib/site';

const log = (message: string) => console.log(`indexnow: ${message}`);

function localState(): LibraryState {
  const index = getIndex();
  return {
    index,
    topics: getTopics(),
    stacks: getStacks(),
    cards: Object.fromEntries(
      index.map(({ id }) => [
        id,
        { card: getCard(id) ?? null, markdown: getRawMarkdown(id) ?? '' },
      ]),
    ),
  };
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${LIBRARY_URL}${path}`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${LIBRARY_URL}${path} answered ${res.status}`);
  return (await res.json()) as T;
}

async function liveState(): Promise<LibraryState> {
  const [index, topics, stacks, snapshot] = await Promise.all([
    getJson<CardIndexEntry[]>('/api/index'),
    getJson<TopicEntry[]>('/api/topics'),
    getJson<StackEntry[]>('/api/stacks'),
    getJson<{ cards: (CardJSON | null)[]; markdown: Record<string, string> }>('/api/snapshot'),
  ]);
  const cards = Object.fromEntries(
    index.map(({ id }) => [
      id,
      {
        card: snapshot.cards.find((card) => card?.id === id) ?? null,
        markdown: snapshot.markdown[id] ?? '',
      },
    ]),
  );
  return { index, topics, stacks, cards };
}

async function main() {
  const current = pageFingerprints(localState());
  let paths: string[];
  try {
    paths = changedPaths(current, pageFingerprints(await liveState()));
    log(`compared with the live site: ${paths.length} of ${current.size} page(s) changed`);
  } catch (err) {
    paths = [...current.keys()];
    log(
      `couldn't read the live site (${(err as Error).message}), so submitting all ${paths.length}`,
    );
  }
  if (paths.length === 0) return;

  const urls = paths.map((path) => `${LIBRARY_URL}${path}`);
  const key = process.env.INDEXNOW_KEY?.trim();
  if (process.env.VERCEL_ENV !== 'production' || !key) {
    log(`not a production build with INDEXNOW_KEY, not pinging. Would submit: ${urls.join(', ')}`);
    return;
  }

  const keyFile = await fetch(`${SITE_URL}/${key}.txt`, { signal: AbortSignal.timeout(10000) });
  if (!keyFile.ok || !(await keyFile.text()).includes(key)) {
    log(`${SITE_URL}/${key}.txt does not serve the key (${keyFile.status}), not pinging`);
    return;
  }

  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(indexNowBody(SITE_URL, key, urls)),
    signal: AbortSignal.timeout(15000),
  });
  log(`submitted ${urls.length} URL(s), status ${res.status}`);
}

main().catch((err: unknown) => {
  log(`failed, deploy continues: ${(err as Error).message}`);
});
