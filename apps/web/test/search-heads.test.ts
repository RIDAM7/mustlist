import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SEARCH_HEADS } from '@/lib/search-heads';
import { cardPageDescription, cardPageTitle, DESCRIPTION_MAX, TITLE_MAX } from '@/lib/seo';

const CARDS = join(import.meta.dirname, '../../../cards');
const heads = Object.entries(SEARCH_HEADS);
const card = (id: string) => ({
  id,
  topic: id.split('/')[0] ?? '',
  title: 'The card’s own title',
  summary: 'The card’s own summary.',
  status: 'verified' as const,
});

describe('search heads', () => {
  it.each(heads)('%s is a card, and its head fits a search result whole', (id, head) => {
    expect(existsSync(join(CARDS, `${id}.md`))).toBe(true);
    expect(head.title.length).toBeLessThanOrEqual(TITLE_MAX);
    expect(head.description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(head.description).toMatch(/[^…]\.$/);
  });

  it('gives no two cards the same words', () => {
    expect(new Set(heads.map(([, head]) => head.title)).size).toBe(heads.length);
    expect(new Set(heads.map(([, head]) => head.description)).size).toBe(heads.length);
  });

  it('adds the site name only when the title still fits', () => {
    expect(cardPageTitle(card('file-uploads/nextjs-s3'))).toBe(
      'Next.js file upload to S3 with presigned URLs | Mustlist',
    );
    expect(cardPageTitle(card('ssrf-safe-fetch/node'))).toBe(
      'SSRF prevention in Node.js: fetch user URLs safely',
    );
  });

  it('leaves a card without one its own title and summary', () => {
    expect(cardPageTitle(card('search/express'))).toBe(
      'The card’s own title — verified best practices | Mustlist',
    );
    expect(cardPageDescription(card('search/express'))).toBe('The card’s own summary.');
  });
});
