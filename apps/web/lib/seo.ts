import type { Metadata } from 'next';
import { MAINTAINER, NPM_URL, PUBLIC_STATUSES, type Status } from '@mustlist/schema/constants';
import type { CardIndexEntry, CardJSON } from '@mustlist/schema/types';
import { stackTitle, topicTitle } from '@mustlist/schema/site';
import { SEARCH_HEADS } from './search-heads';
import { LIBRARY_URL, LICENSE_CONTENT_URL, REPO_URL, SITE_NAME, SITE_PITCH } from './site';
import { stackName, topicName } from './topics';

/** Only verified and stale cards may be indexed; drafts and proposals are `noindex, follow`. */
export function isIndexable(status: Status): boolean {
  return PUBLIC_STATUSES.includes(status);
}

/** Pages that are always indexable. */
export const INFO_PAGES = ['about', 'how-it-works', 'connect', 'stacks', 'activity'] as const;

export type IndexablePage =
  | { kind: 'home'; path: '' }
  | { kind: 'info'; path: string; page: (typeof INFO_PAGES)[number] }
  | { kind: 'topic'; path: string; topic: string }
  | { kind: 'stack'; path: string; stack: string }
  | { kind: 'card'; path: string; id: string; lastModified: string | null };

/**
 * Every page under /library that search engines may index, in sitemap order. `path`
 * is relative to /library ('' is the home page). Cards appear once they are verified
 * (or stale); topic and stack hubs appear once they contain such a card. The sitemap
 * and the IndexNow ping both read this, so they always agree.
 */
export function indexablePages(index: readonly CardIndexEntry[]): IndexablePage[] {
  const cards = index.filter((card) => isIndexable(card.status));
  const topics = [...new Set(cards.map((card) => card.topic))].sort();
  const stacks = [...new Set(cards.map((card) => card.id.split('/')[1] ?? ''))].sort();
  return [
    { kind: 'home', path: '' },
    ...INFO_PAGES.map((page) => ({ kind: 'info' as const, path: `/${page}`, page })),
    ...topics.map((topic) => ({ kind: 'topic' as const, path: `/${topic}`, topic })),
    ...stacks.map((stack) => ({ kind: 'stack' as const, path: `/stacks/${stack}`, stack })),
    ...cards.map((card) => ({
      kind: 'card' as const,
      path: `/${card.id}`,
      id: card.id,
      lastModified: card.last_verified,
    })),
  ];
}

export function robotsFor(indexable: boolean): Metadata['robots'] {
  // `index, follow` is the default; large image previews are not, and Discover needs them.
  return indexable ? { 'max-image-preview': 'large' } : { index: false, follow: true };
}

/** Cut text at a word boundary so it fits `max` characters. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 0)).replace(/[\s,.;:]+$/, '')}…`;
}

/** The most characters a search result shows of a title and of a description. */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 160;

/** The card people see when a library link is shared (`public/og-image.png`). */
const SHARE_IMAGE = {
  url: `${LIBRARY_URL}/og-image.png`,
  width: 1200,
  height: 630,
  alt: `${SITE_NAME}. ${SITE_PITCH}`,
};

/**
 * The head of an indexable page. Next.js replaces a parent's `openGraph` whole rather
 * than merging it, so every page builds its full set here and none can miss a tag.
 */
export function pageMetadata(page: {
  /** Relative to /library: '' for the home page, else '/about'. */
  path: string;
  title: string;
  description: string;
  /** The title on a share card, where the site name has its own line. */
  shareTitle?: string;
  /** Set on a card: when it was last verified, as its JSON-LD and the sitemap say. */
  article?: { lastVerified: string | null };
  indexable?: boolean;
}): Metadata {
  const url = `${LIBRARY_URL}${page.path}`;
  const { description } = page;
  const title = page.shareTitle ?? page.title.replace(` | ${SITE_NAME}`, '');
  return {
    title: { absolute: page.title },
    description,
    alternates: { canonical: url },
    robots: robotsFor(page.indexable ?? true),
    openGraph: {
      ...(page.article
        ? { type: 'article', modifiedTime: page.article.lastVerified ?? undefined }
        : { type: 'website' }),
      title,
      description,
      url,
      siteName: SITE_NAME,
      images: [SHARE_IMAGE],
    },
    twitter: { card: 'summary_large_image', title, description, images: [SHARE_IMAGE] },
  };
}

/** "a, b and c" from the first `max` items, or "a, b, c and more" when there are others. */
function listOf(items: string[], max: number): string {
  const shown = items.slice(0, max);
  if (items.length > max) return `${shown.join(', ')} and more`;
  return shown.length < 2
    ? shown.join('')
    : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

export function topicDescription(topic: string, stacks: string[]): string {
  return truncate(
    `${topicName(topic)}, built properly by your AI coding agent: must-haves, decisions, options and checks for ${listOf(stacks.map(stackName), 2)}.`,
    DESCRIPTION_MAX,
  );
}

export function stackDescription(stack: string, topics: string[]): string {
  return truncate(
    `Must-haves, decisions and checks for AI agents building with ${stackName(stack)}: ${listOf(topics.map(topicName), 3)}.`,
    DESCRIPTION_MAX,
  );
}

/**
 * A card's page title: its search title when it has one, with `| Mustlist` when that fits.
 * Otherwise the first of these that fits a search result: `{title} — verified best
 * practices | Mustlist` for reviewed cards, `{title} | Mustlist`, `{title}`, then the topic
 * and stack by name. Unreviewed cards never claim to be verified.
 */
export function cardPageTitle(card: Pick<CardJSON, 'id' | 'topic' | 'title' | 'status'>): string {
  const search = SEARCH_HEADS[card.id]?.title;
  const candidates = search
    ? [`${search} | ${SITE_NAME}`, search]
    : isIndexable(card.status)
      ? [`${card.title} — verified best practices | ${SITE_NAME}`, `${card.title} | ${SITE_NAME}`]
      : [`${card.title} | ${SITE_NAME}`];
  const byName = `${topicName(card.topic)} for ${stackTitle(card.id.split('/')[1] ?? '')}`;
  candidates.push(card.title, `${byName} | ${SITE_NAME}`);
  return candidates.find((title) => title.length <= TITLE_MAX) ?? byName;
}

/** A card's meta description: its search description, else its summary cut to fit. */
export function cardPageDescription(card: Pick<CardJSON, 'id' | 'summary'>): string {
  return SEARCH_HEADS[card.id]?.description ?? truncate(card.summary, 155);
}

/** Mustlist's own node. Every page names it as publisher by this `@id`; the home page describes it. */
export const LIBRARY_ORG_ID = `${LIBRARY_URL}#organization`;
const LIBRARY_SITE_ID = `${LIBRARY_URL}#website`;

const publisherRef = {
  '@type': 'Organization',
  '@id': LIBRARY_ORG_ID,
  name: SITE_NAME,
  url: LIBRARY_URL,
};

const maintainerRef = {
  '@type': 'Person',
  '@id': MAINTAINER.personId,
  name: MAINTAINER.name,
  url: MAINTAINER.url,
};

/** A card author: the maintainer's Person node, or a contributor's GitHub profile. */
export function authorJsonLd(handle: string) {
  return handle.toLowerCase() === MAINTAINER.github.toLowerCase()
    ? maintainerRef
    : { '@type': 'Person', name: handle, url: `https://github.com/${handle}` };
}

/** Mustlist as an entity: what it is, where else it lives, and who made it. */
export function libraryOrganizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    ...publisherRef,
    description: SITE_PITCH,
    sameAs: [REPO_URL, NPM_URL],
    founder: maintainerRef,
  };
}

/** Serialise JSON-LD safely for a <script> tag (escape `<` as recommended by Next.js). */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\' + 'u003c');
}

export function breadcrumbJsonLd(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function cardBreadcrumbs(card: Pick<CardJSON, 'id' | 'topic'>) {
  const stack = card.id.split('/')[1] ?? '';
  return [
    { name: 'Library', url: LIBRARY_URL },
    { name: topicTitle(card.topic), url: `${LIBRARY_URL}/${card.topic}` },
    { name: stackTitle(stack), url: `${LIBRARY_URL}/${card.id}` },
  ];
}

export function techArticleJsonLd(card: CardJSON) {
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: card.title,
    description: card.summary,
    url: `${LIBRARY_URL}/${card.id}`,
    mainEntityOfPage: `${LIBRARY_URL}/${card.id}`,
    author: card.authors.map(authorJsonLd),
    ...(card.last_verified ? { dateModified: card.last_verified } : {}),
    about: [topicTitle(card.topic), ...card.stack.map((slug) => stackTitle(slug))].map((name) => ({
      '@type': 'Thing',
      name,
    })),
    version: card.card_version,
    isAccessibleForFree: true,
    license: LICENSE_CONTENT_URL,
    publisher: publisherRef,
  };
}

export function collectionJsonLd(
  name: string,
  url: string,
  cards: { title: string; id: string }[],
) {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name,
    url,
    // The library is a website of its own under /library. The domain's home page names its
    // own WebSite (the portfolio), so this one must not claim the domain root's URL.
    isPartOf: {
      '@type': 'WebSite',
      '@id': LIBRARY_SITE_ID,
      name: SITE_NAME,
      url: LIBRARY_URL,
      publisher: { '@id': LIBRARY_ORG_ID },
    },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: cards.map((card, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: card.title,
        url: `${LIBRARY_URL}/${card.id}`,
      })),
    },
  };
}
