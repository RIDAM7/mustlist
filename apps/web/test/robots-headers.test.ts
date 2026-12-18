import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { PROXY_HEADER } from '@mustlist/schema/constants';
// The matcher Next.js itself uses for `has` and `missing`, so the test follows its rules.
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination';
import nextConfig from '../next.config';

/** The X-Robots-Tag values next.config adds to a page request with these headers. */
async function robotsTagsFor(headers: Record<string, string>): Promise<string[]> {
  const rules = (await nextConfig.headers?.()) ?? [];
  const req = { headers } as unknown as IncomingMessage;
  return rules
    .filter((rule) => matchHas(req, {}, rule.has, rule.missing) !== false)
    .flatMap((rule) => rule.headers)
    .filter((header) => header.key.toLowerCase() === 'x-robots-tag')
    .map((header) => header.value);
}

describe('X-Robots-Tag on the deployment host', () => {
  it('marks direct visits to the vercel.app copy noindex', async () => {
    expect(await robotsTagsFor({ host: 'mustlist-opal.vercel.app' })).toEqual(['noindex']);
    expect(await robotsTagsFor({ host: 'mustlist-git-main-team.vercel.app' })).toEqual(['noindex']);
  });

  it('leaves requests that came through ridamagrawal.com indexable', async () => {
    // The routing rule proxies to the vercel.app host, so the Host is the same as a direct visit.
    const proxied = { host: 'mustlist-opal.vercel.app', [PROXY_HEADER]: 'ridamagrawal.com' };
    expect(await robotsTagsFor(proxied)).toEqual([]);
  });

  it('never touches other hosts', async () => {
    expect(await robotsTagsFor({ host: 'ridamagrawal.com' })).toEqual([]);
    expect(await robotsTagsFor({ host: 'localhost:3000' })).toEqual([]);
    // The host pattern is anchored: a lookalike domain is not the deployment host.
    expect(await robotsTagsFor({ host: 'vercel.app.example.com' })).toEqual([]);
  });
});
