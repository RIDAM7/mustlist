'use client';

import { useEffect } from 'react';
import { CONSENT_REQUIRED_REGIONS, GA4_HOST, GA4_ID, readInternalFlag } from '@/lib/ga4';

/**
 * Runs `load` once the page has loaded and first painted, so the 190KB tag never competes with the
 * first paint. Waiting for `load` alone is not enough when the first paint comes after it.
 */
function afterFirstPaintAndLoad(load: () => void): void {
  let painted = false;
  let loaded = document.readyState === 'complete';
  let done = false;
  const go = () => {
    if (done || !painted || !loaded) return;
    done = true;
    load();
  };
  try {
    const observer = new PerformanceObserver((list) => {
      if (list.getEntriesByName('first-contentful-paint').length > 0) {
        painted = true;
        observer.disconnect();
        go();
      }
    });
    observer.observe({ type: 'paint', buffered: true });
  } catch {
    painted = true; // no paint timing: fall back to load alone
  }
  if (!loaded) {
    window.addEventListener(
      'load',
      () => {
        loaded = true;
        go();
      },
      { once: true },
    );
  }
  go();
}

/**
 * Starts GA4 on ridamagrawal.com/library, and nowhere else (lib/ga4.ts has the property and the
 * consent). Returns whether it did, so the tests can drive it with a stubbed browser.
 */
export function startGoogleAnalytics(): boolean {
  if (window.location.hostname !== GA4_HOST || window.gtag) return false;

  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    /* blocked */
  }
  // The owner's browsers (?internal=1) never load the tag, so none of those visits reach the
  // property. Tagging them with traffic_type instead did not hold on carmadz.com (2026-11-08):
  // the page_view sent on load went out without it.
  if (readInternalFlag(window.location.search, storage)) return false;

  const dataLayer = (window.dataLayer = window.dataLayer ?? []);
  // gtag.js reads the arguments object itself, not an array.
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    dataLayer.push(arguments);
  };
  const gtag = window.gtag;

  const ads = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  gtag('consent', 'default', { ...ads, analytics_storage: 'granted' });
  gtag('consent', 'default', {
    ...ads,
    analytics_storage: 'denied',
    region: [...CONSENT_REQUIRED_REGIONS],
  });
  gtag('set', 'ads_data_redaction', true);
  gtag('js', new Date());
  gtag('config', GA4_ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });

  afterFirstPaintAndLoad(() => {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA4_ID}`;
    document.head.appendChild(script);
  });
  return true;
}

/**
 * Mounted once in the root layout, so GA4 starts once per visit. Client-side navigations reach GA4
 * as page views through the stream's "page changes based on browser history events" setting, which
 * must stay on.
 */
export function GoogleAnalytics() {
  useEffect(() => {
    startGoogleAnalytics();
  }, []);

  return null;
}
