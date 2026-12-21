import { describe, expect, it } from 'vitest';
import { MAINTAINER, NPM_URL, REPO_URL } from '@mustlist/schema/constants';
import {
  authorJsonLd,
  collectionJsonLd,
  LIBRARY_ORG_ID,
  libraryOrganizationJsonLd,
} from '@/lib/seo';
import { LIBRARY_URL, SITE_URL } from '@/lib/site';

describe('structured data: who made the library', () => {
  it("names the maintainer's cards by the portfolio's Person node, whatever the handle's case", () => {
    for (const handle of [MAINTAINER.github, MAINTAINER.github.toLowerCase()]) {
      expect(authorJsonLd(handle)).toEqual({
        '@type': 'Person',
        '@id': MAINTAINER.personId,
        name: MAINTAINER.name,
        url: MAINTAINER.url,
      });
    }
  });

  it("names other authors by their GitHub profile, with no claim on the maintainer's node", () => {
    expect(authorJsonLd('ada-l')).toEqual({
      '@type': 'Person',
      name: 'ada-l',
      url: 'https://github.com/ada-l',
    });
  });

  it('describes Mustlist once, with its other homes and its founder', () => {
    const org = libraryOrganizationJsonLd();
    expect(org['@id']).toBe(LIBRARY_ORG_ID);
    expect(org.url).toBe(LIBRARY_URL);
    expect(org.sameAs).toEqual([REPO_URL, NPM_URL]);
    expect(org.founder['@id']).toBe(MAINTAINER.personId);
  });

  it("never claims the domain root's WebSite, which the portfolio names", () => {
    const page = collectionJsonLd('Caching', `${LIBRARY_URL}/caching`, []);
    expect(page.isPartOf.url).toBe(LIBRARY_URL);
    expect(page.isPartOf.url).not.toBe(SITE_URL);
    expect(page.isPartOf.publisher['@id']).toBe(LIBRARY_ORG_ID);
  });
});
