---
id: web-analytics/astro
title: Web analytics and conversions on an Astro marketing site
topic: web-analytics
stack: [astro, vercel, google-analytics]
summary: >-
  Count visits and conversions with cookieless analytics. Add GA4 only for
  Ads, attribution or Search Console: Consent Mode v2 defaults before config,
  analytics denied in the EEA, UK and Switzerland until a banner grants it,
  and gtag.js loaded after first paint.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [marketing-site, landing-page, portfolio, blog]
  not_for: [logged-in-product-analytics, session-replay-or-heatmaps]
related: [contact-form/astro-postgres, technical-seo/astro, security-headers/nextjs]

checklist:
  - id: production-only
    lens: data
    level: must
    text: Load analytics only when `import.meta.env.PROD` is true and an ID is set, and set the ID only for the production environment, so dev, preview and test builds send nothing.
    why: Preview deployments are production builds too; test traffic would inflate counts.
  - id: consent-default-first
    lens: security
    level: must
    text: With GA4, queue `gtag('consent', 'default', ...)` before `config` on every page, denying ad_storage, ad_user_data and ad_personalization unless you run ads with consent.
    why: Google ignores consent defaults that arrive after measurement commands.
  - id: region-default
    lens: security
    level: must
    text: Add a second default with `region` (ISO 3166-2 codes) that denies analytics_storage in the EEA, UK and Switzerland; keep that list in one commented, reviewed constant.
    why: The more specific region default wins there; Google's EU user consent policy covers those regions.
  - id: consent-banner
    lens: ux
    level: must
    text: If you want EEA, UK or Swiss data, show a banner with equally prominent Accept and Reject that calls `gtag('consent', 'update', ...)`, saves the choice, and reopens from the footer.
    why: Without a way to grant consent, those visitors are never measured.
  - id: reapply-choice
    lens: security
    level: must
    text: On every later page, apply the saved choice with a consent `update` before `config`, so Reject stays rejected and Accept stays accepted.
  - id: ads-redaction
    lens: security
    level: should
    text: Set `ads_data_redaction` to true, and drop `anonymize_ip`, which does nothing in GA4.
    why: GA4 does not log or store IP addresses.
  - id: defer-gtag
    lens: performance
    level: must
    text: Inject gtag.js only after both the `load` event and first-contentful-paint, with a preconnect to its host; never put it in the head, where it competes with the LCP resource.
    why: LCP suffers from bandwidth contention and INP from main-thread work during load (web.dev).
  - id: document-lost-visits
    lens: data
    level: should
    text: Record that visits ending before load and first paint are missing from GA4, and size that gap against the cookieless counts before trusting GA4 totals.
  - id: cookieless-once
    lens: performance
    level: should
    text: Add the cookieless script once, in the base layout (on Vercel, the `Analytics` component from `@vercel/analytics/astro`, not the adapter's legacy `webAnalytics` option).
  - id: internal-flag
    lens: data
    level: should
    text: "Flag your own visits with `?internal=1` saved in localStorage (in try/catch) and send `gtag('set', { traffic_type: 'internal' })`; test the GA4 data filter before activating it."
    why: An active data filter removes matching data permanently.
  - id: confirmed-conversion
    lens: data
    level: must
    text: Count a conversion as the thank-you page view reached by redirect after a stored submission, or a `generate_lead` event after the server confirms, and mark it as a key event.
    why: Click-based events also count failed and invalid submissions.
  - id: hidden-thank-you
    lens: data
    level: should
    text: Mark the thank-you page noindex and keep it out of the sitemap and navigation, so direct visits rarely inflate conversions.
  - id: guard-calls
    lens: ux
    level: must
    text: Guard every analytics call (check that `gtag` exists, or push to the queue) so blocked or unloaded scripts never throw or block links and form submits.
  - id: no-personal-data
    lens: security
    level: must
    text: Never send names, emails, message text or personal query parameters to analytics; redact URLs before sending (`beforeSend` for Vercel, `page_location` for GA4).

decisions:
  - id: tools
    question: What do you need beyond page views, referrers and thank-you page counts?
    options:
      - { id: counts-only, label: "Nothing more: counts, top pages, referrers and conversions as page views", points_to: cookieless-only }
      - { id: ads-attribution, label: "Google Ads conversions, attribution or Search Console linking", points_to: cookieless-plus-ga4 }
      - { id: many-tags, label: "Several marketing tags that non-developers manage", points_to: ga4-tag-manager }
    default: counts-only
  - id: consent-regions
    question: How should GA4 handle consent by region?
    options:
      - { id: region-banner, label: "Deny analytics in the EEA, UK and Switzerland until a banner grants it; grant elsewhere" }
      - { id: region-no-banner, label: "Deny there with no banner, accepting no GA4 data from those regions" }
      - { id: deny-everywhere, label: "Deny everywhere until the banner grants it" }
    default: region-banner
  - id: load-timing
    question: When should gtag.js load?
    options:
      - { id: after-paint, label: "After load and first contentful paint, losing some very short visits" }
      - { id: on-load, label: "At the load event, counting more visits at some INP risk" }
      - { id: early-head, label: "Async in the head: most complete counts, competes with LCP" }
    default: after-paint
  - id: internal-traffic
    question: How will you exclude your own and your team's visits?
    options:
      - { id: url-flag, label: "A ?internal=1 flag kept in localStorage and sent as traffic_type" }
      - { id: ip-rules, label: "GA4 internal-traffic IP rules (only for fixed office IPs)" }
      - { id: no-exclusion, label: "Not at all (small sites will be skewed)" }
    default: url-flag
  - id: conversion
    question: What counts as a conversion?
    options:
      - { id: thank-you-view, label: "A thank-you page view reached by redirect after a stored submission" }
      - { id: confirmed-event, label: "A generate_lead event sent after the server confirms (JavaScript path only)" }
      - { id: outbound-clicks, label: "Clicks on email, phone or booking links (intent, not leads)" }
    default: thank-you-view

options:
  - id: cookieless-only
    name: Cookieless platform analytics only
    examples: [Vercel Web Analytics, Plausible, Cloudflare Web Analytics]
    best_fit_when:
      - You need visits, top pages, referrers and thank-you page counts
      - You want the lightest consent burden and little script cost
    avoid_when:
      - You run Google Ads and need conversion import or audiences
      - You need user-level attribution across sessions
    tradeoffs:
      - No user journeys or ads integration
      - On Vercel, custom events need Pro and UTM reports need Web Analytics Plus
  - id: cookieless-plus-ga4
    name: Cookieless analytics plus GA4 with Consent Mode v2
    examples: [Vercel Web Analytics, Google Analytics 4]
    best_fit_when:
      - You need Ads conversion import, attribution or Search Console linking
      - You can run a consent banner for EEA, UK and Swiss visitors
    avoid_when:
      - Nobody will maintain the banner, region list and consent settings
    tradeoffs:
      - The two tools never agree (consent, blockers and deferred loading differ)
      - EEA, UK and Swiss data comes only from visitors who accept
  - id: ga4-tag-manager
    name: GA4 through Google Tag Manager with a consent platform
    examples: [Google Tag Manager, a Google-certified CMP]
    best_fit_when:
      - Marketers add and change many tags without deploys
    avoid_when:
      - One hand-written snippet would do
    tradeoffs:
      - Larger containers correlate with worse INP (web.dev)
      - Tag changes skip code review
recommended: cookieless-only

versions:
  - package: astro
    range: ">=7.0.0 <8.0.0"
    notes:
      - "Processed `script` tags are bundled as modules and can read `import.meta.env.PUBLIC_*`; `is:inline` scripts are emitted as written, without imports or TypeScript."
      - "`import.meta.env` values are replaced at build time, so the GA4 ID is baked into each build: set it per environment in the host."
    docs: https://docs.astro.build/en/guides/client-side-scripts/
  - package: "@vercel/analytics"
    range: ">=2.0.0 <3.0.0"
    notes:
      - "Import `Analytics` from `@vercel/analytics/astro` in the base layout; the adapter's `webAnalytics` option is only for 1.3.x and earlier."
      - "Enable Web Analytics for the project first; v2 builds its script and intake URLs from a seed generated at build time."
      - "In Astro, redact or drop events with a global `webAnalyticsBeforeSend(event)` function; returning null sends nothing."
    docs: https://vercel.com/docs/analytics/package

verify:
  - id: non-production-silent
    lens: data
    type: e2e
    check: A dev server, a preview deployment and a production build without an ID make no requests to analytics hosts.
  - id: consent-order
    lens: security
    type: e2e
    check: On every page, the dataLayer holds both consent defaults, and the saved choice's update if any, before `config`, and gtag.js is requested only after them.
  - id: region-denied
    lens: security
    type: manual
    check: Tag Assistant shows analytics_storage denied for a visit from an EEA country until Accept and granted after it, while the ad signals stay denied throughout.
  - id: reject-persists
    lens: ux
    type: e2e
    check: After Reject, later page views keep analytics_storage denied; the footer link reopens the banner, and Accept updates consent without a reload.
  - id: deferred-load
    lens: performance
    type: e2e
    check: gtag.js is requested only after the load event and the first-contentful-paint entry, and never appears in the LCP request chain.
  - id: vitals-no-regression
    lens: performance
    type: manual
    check: Lab and field LCP and INP for the main pages are no worse than in a build without analytics.
  - id: internal-flag-sent
    lens: data
    type: unit
    check: After a visit with ?internal=1, later pages send traffic_type internal; when localStorage throws, pages still load and send no flag.
  - id: blocked-scripts-safe
    lens: ux
    type: e2e
    check: With analytics hosts blocked, tracked links and the contact form still work and the console shows no errors.
  - id: one-conversion
    lens: data
    type: e2e
    check: One successful submission yields one thank-you page view or one generate_lead event; a rejected submission yields neither.
  - id: no-personal-data-sent
    lens: security
    type: e2e
    check: Analytics requests captured while submitting the form contain no name, email, message text or personal query parameters.

sources:
  - { title: "Google tag platform: Set up consent mode", url: "https://developers.google.com/tag-platform/security/guides/consent" }
  - { title: "Google tag platform: Consent mode overview (basic and advanced)", url: "https://developers.google.com/tag-platform/security/concepts/consent-mode" }
  - { title: "Google: EU user consent policy", url: "https://www.google.com/about/company/user-consent-policy/" }
  - { title: "Google Analytics: Behavioral modeling for consent mode", url: "https://support.google.com/analytics/answer/11161109" }
  - { title: "Google Analytics: IP masking (not needed in GA4)", url: "https://support.google.com/analytics/answer/2763052" }
  - { title: "Google Analytics: Define internal traffic", url: "https://support.google.com/analytics/answer/10104470" }
  - { title: "Google Analytics: Data filters", url: "https://support.google.com/analytics/answer/10108813" }
  - { title: "Google Analytics: Key events", url: "https://support.google.com/analytics/answer/13128484" }
  - { title: "GA4 developer guide: Set parameters for all events (gtag set)", url: "https://developers.google.com/analytics/devguides/collection/ga4/event-parameters?client_type=gtag" }
  - { title: "GA4 developer guide: Recommended events (generate_lead)", url: "https://developers.google.com/analytics/devguides/collection/ga4/reference/events?client_type=gtag#generate_lead" }
  - { title: "GA4 developer guide: Measure page views", url: "https://developers.google.com/analytics/devguides/collection/ga4/views?client_type=gtag" }
  - { title: "web.dev: Best practices for tags and tag managers", url: "https://web.dev/articles/tag-best-practices" }
  - { title: "web.dev: Best practices for cookie notices", url: "https://web.dev/articles/cookie-notice-best-practices" }
  - { title: "MDN: PerformancePaintTiming", url: "https://developer.mozilla.org/en-US/docs/Web/API/PerformancePaintTiming" }
  - { title: "MDN: rel=preconnect", url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/preconnect" }
  - { title: "Vercel Web Analytics: Overview (how visitors are determined)", url: "https://vercel.com/docs/analytics" }
  - { title: "Vercel Web Analytics: Quickstart", url: "https://vercel.com/docs/analytics/quickstart" }
  - { title: "Vercel Web Analytics: Package configuration", url: "https://vercel.com/docs/analytics/package" }
  - { title: "Vercel Web Analytics: Privacy and compliance", url: "https://vercel.com/docs/analytics/privacy-policy" }
  - { title: "Vercel Web Analytics: Pricing", url: "https://vercel.com/docs/analytics/limits-and-pricing" }
  - { title: "Astro: Scripts and event handling", url: "https://docs.astro.build/en/guides/client-side-scripts/" }
  - { title: "Astro: Vercel adapter (webAnalytics)", url: "https://docs.astro.build/en/guides/integrations-guide/vercel/" }
---

## Why this approach

Cookieless platform analytics covers what most marketing sites act on: visits, top pages, referrers, and conversions counted as thank-you page views, from a first-party script that uses no cookies. Add GA4 when you need Google Ads conversions, attribution or Search Console data, and then do it with Consent Mode v2: defaults before `config`, analytics denied by region until a banner grants it, and gtag.js loaded after first paint. Use Google Tag Manager with a consent platform only when non-developers manage many tags, and accept the INP cost of a heavier container.

## Lenses

### Security

Google's EU user consent policy covers the EEA, the UK and Switzerland. Consent defaults must reach the dataLayer before `config` or `event`, or they are ignored. For visitors in a listed region the more specific default wins, so give it every signal the global default sets.

```js
window.dataLayer = window.dataLayer || [];
window.gtag = function gtag() { window.dataLayer.push(arguments); };
const ads = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
gtag('consent', 'default', { ...ads, analytics_storage: 'granted' });
gtag('consent', 'default', { ...ads, analytics_storage: 'denied', region: CONSENT_REGIONS });
const saved = readSavedChoice(); // 'granted' | 'denied' | null, localStorage in try/catch
if (saved) gtag('consent', 'update', { analytics_storage: saved });
gtag('set', 'ads_data_redaction', true);
if (isInternalVisit()) gtag('set', { traffic_type: 'internal' });
gtag('js', new Date());
gtag('config', GA_ID);
```

Vercel Web Analytics uses no cookies and identifies visitors by a request hash that resets daily; confirm for your jurisdiction whether that needs consent.

### Performance & latency

gtag.js waits for both `load` and first-contentful-paint, so it never competes with the LCP resource; preconnect to its host so the late request is quick.

```js
const painted = new Promise((resolve) => {
  new PerformanceObserver((list, observer) => {
    if (list.getEntriesByName('first-contentful-paint').length) { observer.disconnect(); resolve(); }
  }).observe({ type: 'paint', buffered: true });
});
const loaded = document.readyState === 'complete'
  ? Promise.resolve()
  : new Promise((resolve) => addEventListener('load', resolve, { once: true }));
Promise.all([painted, loaded]).then(() => {
  const script = Object.assign(document.createElement('script'), { async: true });
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
  document.head.append(script);
});
```

The trade-off: visits that end before then are not counted. The cookieless script is first-party and can load with the page.

### UX flows

Make the banner a fixed overlay, not a block that pushes content down: web.dev calls cookie notices a very common source of layout shift. Keep the Accept handler light and let the browser paint before loading anything, because a heavy Accept click is a common INP problem. Give Accept and Reject equal weight, make both reachable by keyboard, and add a footer link that reopens the choice. A prerendered page cannot tell where a visitor is, so show the banner to everyone; outside the listed regions the default already counts visitors, and Reject still applies.

### Data model

Mark the conversion as a GA4 key event: either `generate_lead` or an event created from page views of the thank-you path. Spam that gets a silent success also lands on the thank-you page; bots that run no JavaScript fire no GA4 hit, and Vercel drops bot user agents. Test internal-traffic filters in the Testing state first: active data filters drop data permanently. The cookieless numbers and GA4 never match; treat the cookieless count as the baseline and GA4 as the source for attribution.

### Cost

Vercel Web Analytics on Hobby includes 50,000 events a month and pauses collection after a short grace period; Pro charges $0.03 per 1,000 events. Custom events need Pro and UTM reports need Web Analytics Plus ($10 a month), so a thank-you page view is the cheapest conversion. Standard GA4 is free; a consent platform may not be.

## Common mistakes

- Denying analytics_storage for everyone with no banner: GA4 reports almost nothing, because denied events are only modelled once the property has 1,000 daily consented users.
- Adding a manual `page_view` event next to `config`, which already sends one, so every page counts twice.
- Declaring `function gtag` inside a processed (module) script, where it is not global, so other scripts' calls throw.
- Loading the consent banner through a tag manager, which delays it (web.dev).
- Relying on GA4 IP rules for a remote team whose addresses change.
- Copying the region list into several files, so the banner and the consent default drift apart.

## Notes for reviewers

- Check whether a region-scoped consent default overrides only the keys it sets or the whole default; the snippet sets every key in both defaults to be safe.
- Granting analytics_storage by default outside the EEA, UK and Switzerland may still need consent under other laws; the consent-regions decision covers this, but confirm the default.
- Confirm that a cookieless, hash-based tool needs no consent under ePrivacy rules in your target countries; the vendor says it aligns with regulator guidance but does not say "no banner needed".
- The modelling thresholds come from the GA4 help article: 1,000 events a day with analytics_storage denied for 7 days, and 1,000 daily consented users on 7 of the previous 28 days.
- "After load and first paint" is a field pattern, not a Google recommendation; web.dev advises firing non-essential tags after window load.
- Confirm that a GA4 event created from `page_view` on the thank-you path can be marked as a key event; the key events article covers creating and marking events but not that case.
