import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_URL, REPO_URL } from '@mustlist/schema/constants';
import { libraryUrl } from '@mustlist/schema/site';
import { SERVER_VERSION } from '../src/server';

/** The MCP Registry listing (/server.json), published by .github/workflows/registry.yml. */
const listing = JSON.parse(readFileSync(new URL('../../../server.json', import.meta.url), 'utf8'));

describe('the MCP Registry listing', () => {
  it('lists the version the server reports', () => {
    expect(listing.version).toBe(SERVER_VERSION);
  });

  it('points at the live remote endpoint and the repository', () => {
    expect(listing.remotes).toEqual([
      { type: 'streamable-http', url: libraryUrl(DEFAULT_SITE_URL, '/mcp') },
    ]);
    expect(listing.repository.url).toBe(REPO_URL);
  });

  it("keeps the description within the registry's 100 characters", () => {
    expect(listing.description.length).toBeLessThanOrEqual(100);
  });
});
