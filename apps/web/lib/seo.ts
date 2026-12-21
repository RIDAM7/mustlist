import type { Metadata } from 'next';
import { MAINTAINER, NPM_URL, PUBLIC_STATUSES, type Status } from '@mustlist/schema/constants';
import type { CardIndexEntry, CardJSON } from '@mustlist/schema/types';
import { stackTitle, topicTitle } from '@mustlist/schema/site';
import { LIBRARY_URL, LICENSE_CONTENT_URL, REPO_URL, SITE_NAME, SITE_PITCH } from './site';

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
  return indexable ? { index: true, follow: true } : { index: false, follow: true };
}

/** Cut text at a word boundary so it fits `max` characters. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 0)).replace(/[\s,.;:]+$/, '')}…`;
}

/**
 * `{title} — verified best practices | Mustlist` for reviewed cards, trimmed to stay
 * near 60 characters. Unreviewed cards never claim to be verified.
 */
export function cardPageTitle(card: Pick<CardJSON, 'title' | 'status'>): string {
  const candidates = isIndexable(card.status)
    ? [`${card.title} — verified best practices | ${SITE_NAME}`, `${card.title} | ${SITE_NAME}`]
    : [`${card.title} | ${SITE_NAME}`];
  return candidates.find((title) => title.length <= 60) ?? card.title;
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
