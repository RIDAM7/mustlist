import type { MetadataRoute } from 'next';
import { getIndex } from '@/lib/data';
import { indexablePages } from '@/lib/seo';
import { LIBRARY_URL } from '@/lib/site';

/**
 * /library/sitemap.xml: indexable pages only (lib/seo `indexablePages`). Cards appear
 * once they are verified (or stale), with lastModified = last_verified; topic and
 * stack hubs appear once they contain such a card.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return indexablePages(getIndex()).map((page) => ({
    url: `${LIBRARY_URL}${page.path}`,
    ...(page.kind === 'card' && page.lastModified ? { lastModified: page.lastModified } : {}),
  }));
}
