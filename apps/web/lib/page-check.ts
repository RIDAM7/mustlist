import { DESCRIPTION_MAX, TITLE_MAX } from './seo';
import { LIBRARY_URL } from './site';

/** One indexable page as built: its path under /library ('' is the home page) and its HTML. */
export interface BuiltPage {
  path: string;
  html: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" };
const decode = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: string) => ENTITIES[name] ?? '');

const attribute = (tag: string, name: string) => {
  const value = tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  return value === undefined ? undefined : decode(value);
};

/** Directives that keep a page out of results, or limit how much of it may be quoted. */
function restrictions(robots: string): string[] {
  return robots
    .toLowerCase()
    .split(',')
    .map((part) => part.trim())
    .filter(
      (part) =>
        /^(none|noindex|nosnippet|noarchive|nocache)$/.test(part) ||
        (part.startsWith('max-snippet') && !/^max-snippet\s*:\s*-1$/.test(part)),
    );
}

/** Every `url`, `@id` and `item` in a JSON-LD node, at any depth. */
function addresses(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(addresses);
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string'
      ? ['url', '@id', 'item', 'mainEntityOfPage'].includes(key)
        ? [value]
        : []
      : addresses(value),
  );
}

function headOf(html: string) {
  // Only real tags: a card's text may show `<meta ...>` as an example, but escaped.
  const metas = [...html.matchAll(/<meta\b[^>]*>/g)].map(([tag]) => tag);
  const meta = (name: string) =>
    metas
      .filter((tag) => (attribute(tag, 'name') ?? attribute(tag, 'property')) === name)
      .map((tag) => attribute(tag, 'content') ?? '');
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1];
  return {
    title: title === undefined ? undefined : decode(title),
    meta,
    crawlerRules: metas
      .filter((tag) => /^robots$|bot$/.test(attribute(tag, 'name')?.toLowerCase() ?? ''))
      .map((tag) => attribute(tag, 'content') ?? ''),
    canonicals: [...html.matchAll(/<link\b[^>]*\srel="canonical"[^>]*>/g)].map(([tag]) =>
      attribute(tag, 'href'),
    ),
  };
}

const REQUIRED = [
  'og:title',
  'og:description',
  'og:type',
  'og:site_name',
  'og:image',
  'og:image:width',
  'og:image:height',
  'og:image:alt',
  'twitter:card',
];

/**
 * What is wrong with the built pages, as one line per fault. Every indexable page needs a
 * title and a description that fit a search result and that no other page has, a full set
 * of share tags, and one address: the canonical, og:url, the sitemap, the JSON-LD and the
 * links to it must be the same string. None may limit how it is indexed or quoted.
 */
export function checkPages(pages: readonly BuiltPage[], sitemap: readonly string[]): string[] {
  const problems: string[] = [];
  const served = new Set(pages.map((page) => `${LIBRARY_URL}${page.path}`));
  const seen = { title: new Map<string, string>(), description: new Map<string, string>() };

  for (const { path, html } of pages) {
    const url = `${LIBRARY_URL}${path}`;
    const fault = (text: string) => problems.push(`${path || '/'}: ${text}`);
    const { title, meta, canonicals, crawlerRules } = headOf(html);
    const description = meta('description')[0];

    for (const [kind, text, max] of [
      ['title', title, TITLE_MAX],
      ['description', description, DESCRIPTION_MAX],
    ] as const) {
      if (!text) {
        fault(`no ${kind}`);
        continue;
      }
      if (text.length > max) fault(`${kind} is ${text.length} characters, over ${max}: ${text}`);
      const twin = seen[kind].get(text);
      if (twin !== undefined) fault(`same ${kind} as ${twin || '/'}: ${text}`);
      seen[kind].set(text, path);
    }

    if (canonicals.length !== 1 || canonicals[0] !== url) {
      fault(`canonical is ${canonicals.join(', ') || 'missing'}, not ${url}`);
    }
    if (meta('og:url')[0] !== url) fault(`og:url is ${meta('og:url')[0] ?? 'missing'}, not ${url}`);
    if (!sitemap.includes(url)) fault('not in the sitemap');
    for (const name of REQUIRED) if (!meta(name)[0]) fault(`no ${name}`);

    for (const rule of crawlerRules.flatMap(restrictions)) fault(`robots meta carries ${rule}`);
    if (/<[a-z][^>]*\sdata-nosnippet\b/.test(html)) fault('carries data-nosnippet');

    for (const [, json] of html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
    )) {
      for (const address of addresses(JSON.parse(json ?? ''))) {
        const target = address.replace(/#.*$/, '');
        // Other addresses are the portfolio's (the maintainer's node) or another site's.
        const ours = target === LIBRARY_URL || target.startsWith(`${LIBRARY_URL}/`);
        if (ours && !served.has(target)) fault(`JSON-LD names ${address}, not an indexable page`);
      }
    }

    const slashed = html.match(/<a\b[^>]*\shref="(\/library(?:\/[^"?#]*)?\/)["?#]/)?.[1];
    if (slashed) fault(`links to ${slashed}, with a trailing slash`);
  }

  for (const loc of sitemap) {
    if (!served.has(loc)) problems.push(`sitemap: lists ${loc}, not an indexable page`);
  }
  return problems;
}
