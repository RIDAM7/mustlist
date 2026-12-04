import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findMarkdownFiles, readCards } from '../src/files';
import { validateCards } from '../src/validate';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

describe('cards/', () => {
  // Validates every card in the repo, so it grows with the library: the
  // default 5 s timeout failed at 38 cards when the whole suite ran in parallel.
  it('has no validation errors', { timeout: 30_000 }, () => {
    const inputs = readCards(repoRoot, findMarkdownFiles(repoRoot, 'cards'));
    expect(inputs.length).toBeGreaterThan(0);
    const errors = validateCards(inputs).filter((item) => item.severity === 'error');
    expect(errors).toEqual([]);
  });
});
