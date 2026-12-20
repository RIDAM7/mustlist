/**
 * Google Analytics 4 (D-027), beside Vercel Web Analytics (D-025), which stays the headcount:
 * cookieless and not stopped by ad blockers. GA4 adds where readers come from (search, links, AI
 * assistants) and what they do. The two will differ, because blockers stop GA4 for some visitors.
 *
 * The library is ridamagrawal.com/library, so it reports into the portfolio's property: "Portfolio"
 * (554347737) in the owner's "Ridam" Analytics account, web stream "ridamagrawal.com". The
 * Measurement ID is in every GA4 site's HTML and grants nothing, so it is a constant, not an env var.
 * The portfolio's tag (its src/components/Analytics.astro) uses the same ID, consent and internal
 * flag, and ridamagrawal.com/privacy describes both.
 */
export const GA4_ID = 'G-X6SJKRPY1Z';

/**
 * Only the public address writes into the property. The vercel.app copy, previews and localhost
 * never do. The browser sees ridamagrawal.com even though the request reached this project
 * through the portfolio's routing rule.
 */
export const GA4_HOST = 'ridamagrawal.com';

/**
 * Consent: analytics cookies are on by default and off in the European Economic Area (EU 27,
 * Iceland, Liechtenstein, Norway), the UK and Switzerland, where consent comes first. Advertising
 * signals are off everywhere. No banner, because no analytics cookie is set where one would need
 * consent. (Denied for everyone records nothing: the portfolio's property read "No data received"
 * until 2026-12-21 for exactly that.)
 */
// One code per line would run to 34 lines.
// prettier-ignore
export const CONSENT_REQUIRED_REGIONS = [
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV',
  'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH',
] as const;

/**
 * `?internal=1` marks this browser as the owner's, `?internal=0` unmarks it. The same key as the
 * portfolio's, and the same origin, so one mark covers the whole domain. A marked browser loads
 * no GA4 tag at all (components/ga4.tsx says why).
 */
export const INTERNAL_KEY = 'ra.internal';

type FlagStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Reads, and updates from the URL, whether this browser is marked as internal. */
export function readInternalFlag(search: string, storage: FlagStorage | null): boolean {
  const value = new URLSearchParams(search).get('internal');
  try {
    if (value === '1') storage?.setItem(INTERNAL_KEY, '1');
    else if (value === '0') storage?.removeItem(INTERNAL_KEY);
    return storage?.getItem(INTERNAL_KEY) === '1';
  } catch {
    return value === '1'; // storage blocked: honour the URL for this page only
  }
}

type Gtag = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

/**
 * Sends a GA4 event when the tag is on the page; a no-op everywhere else (development, the
 * vercel.app copy, a marked browser, a blocker). Event names are GA4's snake_case.
 */
export function trackEvent(name: string, params: Record<string, string | number> = {}): void {
  if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
    window.gtag('event', name, params);
  }
}

/**
 * The key event: "Copy for my agent" on a card, the one action that means the library was used.
 * Marked as a key event in GA4, counted once per session, with no value.
 */
export const COPY_FOR_AGENT_EVENT = 'copy_for_agent';
