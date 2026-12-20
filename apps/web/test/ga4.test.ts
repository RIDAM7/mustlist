import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONSENT_REQUIRED_REGIONS,
  GA4_HOST,
  GA4_ID,
  INTERNAL_KEY,
  readInternalFlag,
  trackEvent,
} from '@/lib/ga4';

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

describe('readInternalFlag', () => {
  it('marks the browser on ?internal=1 and remembers it', () => {
    const storage = memoryStorage();
    expect(readInternalFlag('?internal=1', storage)).toBe(true);
    expect(storage.map.get(INTERNAL_KEY)).toBe('1');
    expect(readInternalFlag('', storage)).toBe(true);
  });

  it('unmarks it on ?internal=0', () => {
    const storage = memoryStorage({ [INTERNAL_KEY]: '1' });
    expect(readInternalFlag('?internal=0', storage)).toBe(false);
    expect(storage.map.has(INTERNAL_KEY)).toBe(false);
  });

  it('treats an unmarked browser, or no storage, as external', () => {
    expect(readInternalFlag('?tab=mcp', memoryStorage())).toBe(false);
    expect(readInternalFlag('', null)).toBe(false);
  });

  it('honours the URL alone when storage throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readInternalFlag('?internal=1', throwing)).toBe(true);
    expect(readInternalFlag('', throwing)).toBe(false);
  });

  it('shares the portfolio key, so one mark covers the domain', () => {
    expect(INTERNAL_KEY).toBe('ra.internal');
  });
});

describe('GA4 settings', () => {
  it('reports into the portfolio property, from the public host only', () => {
    expect(GA4_ID).toBe('G-X6SJKRPY1Z');
    expect(GA4_HOST).toBe('ridamagrawal.com');
  });

  it('denies analytics storage in the EEA, the UK and Switzerland: 32 regions', () => {
    expect(new Set(CONSENT_REQUIRED_REGIONS).size).toBe(32);
    for (const region of ['DE', 'FR', 'IS', 'LI', 'NO', 'GB', 'CH']) {
      expect(CONSENT_REQUIRED_REGIONS).toContain(region);
    }
    expect(CONSENT_REQUIRED_REGIONS).not.toContain('IN');
    expect(CONSENT_REQUIRED_REGIONS).not.toContain('US');
  });
});

describe('trackEvent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('does nothing when the tag is not on the page', () => {
    vi.stubGlobal('window', {});
    expect(() => trackEvent('copy_for_agent', { card_id: 'auth/nextjs-postgres' })).not.toThrow();
  });

  it('sends a GA4 event when it is', () => {
    const gtag = vi.fn();
    vi.stubGlobal('window', { gtag });
    trackEvent('copy_for_agent', { card_id: 'auth/nextjs-postgres' });
    expect(gtag).toHaveBeenCalledWith('event', 'copy_for_agent', {
      card_id: 'auth/nextjs-postgres',
    });
  });
});

describe('startGoogleAnalytics', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A browser on `hostname` that has loaded and painted, with an optional internal mark. */
  function stubBrowser(hostname: string, search = '', marked = false) {
    const storage = memoryStorage(marked ? { [INTERNAL_KEY]: '1' } : {});
    const appended: string[] = [];
    const win: Partial<Window> & Record<string, unknown> = {
      location: { hostname, search } as Location,
      localStorage: storage as unknown as Storage,
      addEventListener: vi.fn(),
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', {
      readyState: 'complete',
      createElement: () => ({}),
      head: { appendChild: (el: { src: string }) => appended.push(el.src) },
    });
    vi.stubGlobal(
      'PerformanceObserver',
      class {
        constructor(private cb: (list: unknown, o: unknown) => void) {}
        observe() {
          this.cb({ getEntriesByName: () => [{}] }, this);
        }
        disconnect() {}
      },
    );
    return { win, appended, storage };
  }

  const calls = (win: { dataLayer?: unknown[] }) =>
    (win.dataLayer ?? []).map((args) => Array.from(args as ArrayLike<unknown>));

  it('loads on ridamagrawal.com with the regional consent default, after paint and load', async () => {
    const { startGoogleAnalytics } = await import('@/components/ga4');
    const { win, appended } = stubBrowser('ridamagrawal.com');
    expect(startGoogleAnalytics()).toBe(true);
    const sent = calls(win);
    expect(sent.map((c) => c.slice(0, 2).join(' '))).toEqual([
      'consent default',
      'consent default',
      'set ads_data_redaction',
      `js ${String(sent[3]?.[1])}`,
      `config ${GA4_ID}`,
    ]);
    expect(sent[0]?.[2]).toMatchObject({ analytics_storage: 'granted', ad_storage: 'denied' });
    expect(sent[1]?.[2]).toMatchObject({
      analytics_storage: 'denied',
      region: [...CONSENT_REQUIRED_REGIONS],
    });
    expect(sent[4]?.[2]).toEqual({
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    expect(appended).toEqual([`https://www.googletagmanager.com/gtag/js?id=${GA4_ID}`]);
  });

  it('loads nothing on the vercel.app copy, a preview or localhost', async () => {
    const { startGoogleAnalytics } = await import('@/components/ga4');
    for (const host of ['mustlist-opal.vercel.app', 'mustlist-git-x.vercel.app', 'localhost']) {
      const { win, appended } = stubBrowser(host);
      expect(startGoogleAnalytics()).toBe(false);
      expect(win.dataLayer).toBeUndefined();
      expect(appended).toEqual([]);
    }
  });

  it('loads nothing in a marked browser, and marks one from ?internal=1', async () => {
    const { startGoogleAnalytics } = await import('@/components/ga4');
    const marked = stubBrowser('ridamagrawal.com', '', true);
    expect(startGoogleAnalytics()).toBe(false);
    expect(marked.win.dataLayer).toBeUndefined();

    const marking = stubBrowser('ridamagrawal.com', '?internal=1');
    expect(startGoogleAnalytics()).toBe(false);
    expect(marking.storage.map.get(INTERNAL_KEY)).toBe('1');
  });
});
