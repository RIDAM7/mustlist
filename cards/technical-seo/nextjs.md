---
id: technical-seo/nextjs
title: Technical SEO for a Next.js App Router site
topic: technical-seo
stack: [nextjs, typescript]
summary: >-
  Set metadataBase once; give each indexable page its own title, description,
  canonical and og:image in generateMetadata. Serve robots.ts and a tagged,
  cached sitemap from one loader, escape JSON-LD, fail CI on bad metadata, ping
  IndexNow from production only.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [marketing-site, content-site, e-commerce, docs-site, saas-public-pages]
  not_for: [pages-router-only-app, app-without-public-pages]
related: [technical-seo/astro, caching/nextjs-postgres, security-headers/nextjs]

checklist:
  - id: metadata-base
    lens: data
    level: must
    text: "Set `metadataBase` in the root layout from one production-origin constant, and derive canonical, og:url and og:image URLs from it."
    why: Relative metadata URLs without metadataBase fail the build or resolve against a deployment or dev-server origin.
  - id: canonical-per-page
    lens: data
    level: must
    text: "Set `alternates.canonical` in each page's `generateMetadata`: absolute, no query string, no trailing slash. Never set it in a layout."
    why: Child segments inherit layout metadata, so a canonical in a layout points every page that sets none at one URL.
  - id: unique-title-description
    lens: ux
    level: must
    text: "Give every indexable page its own title (60 characters or less after `title.template` is applied) and description (160 or less), with no fallback to the site description."
    why: Google truncates long titles and snippets; identical descriptions across pages are not useful in results.
  - id: og-image-complete
    lens: ux
    level: must
    text: "Resolve an absolute og:image with width, height and alt on every indexable page; prefer `opengraph-image` files, which emit size and type and add a content hash to static images."
  - id: noindex-crawlable
    lens: ux
    level: must
    text: "Mark internal search, filtered lists, cart and account pages `robots: { index: false, follow: true }`, keep them out of the sitemap, and do not disallow them in robots.txt."
    why: Google can only obey a noindex it can fetch; a robots.txt block hides it.
  - id: robots-ai-groups
    lens: security
    level: must
    text: "In `app/robots.ts`, repeat the `*` disallow list in every named crawler group (Googlebot, AI crawlers); a bot you block gets `Disallow: /` instead."
    why: Under RFC 9309 a crawler that matches a named group ignores the * group entirely.
  - id: preview-disallow
    lens: security
    level: must
    text: "Make `robots.ts` return `Disallow: /` for all agents unless the deployment is production (for example `VERCEL_ENV === 'production'`)."
  - id: sitemap-cached-tagged
    lens: performance
    level: must
    text: "Load sitemap URLs with one query in a `use cache` function with `cacheTag` and `cacheLife`; catalog webhooks call `revalidateTag(tag, 'max')` after verifying the signature."
    why: With Cache Components, a sitemap that reads uncached data runs on every crawler request.
  - id: sitemap-fail-loud
    lens: data
    level: must
    text: "Let upstream errors throw in the sitemap loader; never catch them and return an empty list."
    why: A thrown revalidation keeps serving the last good data; an empty list is cached and published.
  - id: sitemap-split-lastmod
    lens: data
    level: must
    text: "Split sitemaps at 50,000 URLs or 50 MB with `generateSitemaps` and a sitemap index route, and set `lastModified` from each record's own update time."
    why: sitemaps.org limits; Google uses lastmod only when it is consistently accurate.
  - id: json-ld-escaped
    lens: security
    level: must
    text: "Render JSON-LD in a plain script tag from `JSON.stringify(data)` with every `<` escaped as `\\u003c`, with stable `@id` values, describing only content visible on the page."
  - id: ci-metadata-gate
    lens: ux
    level: must
    text: "In CI, crawl the production build from its sitemap and fail on long, missing or duplicate titles and descriptions, missing og:image, images without alt, unnamed SVGs, and nosnippet."
    why: nosnippet and max-snippet:0 also keep a page out of Google's AI Overviews and AI Mode.
  - id: llms-txt-route
    lens: data
    level: should
    text: "Serve `/llms.txt` from a Route Handler that reads the sitemap loader, and check in CI that every link in it is in the sitemap and indexable."
    why: Optional and unused by Google Search, so keep it cheap and consistent.
  - id: indexnow-production-only
    lens: cost
    level: should
    text: "Send IndexNow only from production, after the deploy is live and from catalog webhooks: changed URLs only, up to 10,000 per request, failures kept in a queue for retry."

decisions:
  - id: noindex-scope
    question: Which public pages should stay out of search results?
    options:
      - { id: utility-pages, label: "Internal search, filtered lists, cart and account pages (noindex, still crawlable)" }
      - { id: errors-only, label: "Only error pages and pages behind sign-in" }
    default: utility-pages
  - id: ai-crawlers
    question: Which AI crawlers may fetch the site? AI training crawlers and AI search or answer bots use separate user agents.
    options:
      - { id: allow-all, label: "All: training crawlers and search or answer bots" }
      - { id: answers-only, label: "Search and answer bots only; block GPTBot, ClaudeBot, Google-Extended, Applebot-Extended" }
      - { id: block-all, label: "None (the site will not be cited in those AI answers)" }
  - id: sitemap-source
    question: How do the URLs in your sitemap change?
    options:
      - { id: on-deploy, label: "Only when you deploy (content lives in the repo)", points_to: file-conventions }
      - { id: between-deploys, label: "Between deploys, from a CMS or catalog with webhooks", points_to: file-conventions }
      - { id: very-large, label: "More than 50,000 URLs, or you need a sitemap index", points_to: sitemap-route-handlers }
    default: between-deploys
  - id: indexnow
    question: Should changed URLs be sent to IndexNow (Bing, Yandex and other participating engines; Google is not listed)?
    options:
      - { id: use-indexnow, label: "Yes, from production only" }
      - { id: skip-indexnow, label: "No, sitemaps are enough" }
    default: use-indexnow
  - id: schema-types
    question: Which schema.org types describe your main pages?
    options:
      - { id: product, label: "Product with Offer and AggregateRating (store)" }
      - { id: article, label: "Article or BlogPosting (content)" }
      - { id: org-only, label: "Organization and WebSite only" }
  - id: ci-gate
    question: Should metadata problems fail CI?
    options:
      - { id: fail-build, label: "Yes, fail the build" }
      - { id: warn-only, label: "Warn only, while legacy pages are fixed" }
    default: fail-build

options:
  - id: file-conventions
    name: Metadata API with robots.ts, sitemap.ts and a cached loader
    best_fit_when:
      - Fewer than 50,000 URLs, or a few sitemap files you can list in robots.txt
      - URLs come from the repo or from a catalog that sends webhooks
    avoid_when:
      - You need a sitemap index file or custom XML namespaces
    tradeoffs:
      - generateSitemaps splits files but writes no index
      - With Cache Components, uncached reads run on every crawler request unless wrapped in use cache
  - id: sitemap-route-handlers
    name: Route Handlers for a sitemap index and child sitemaps
    best_fit_when:
      - Large catalogs that need a sitemap index
      - You want full control of XML, headers and cache tags
    avoid_when:
      - A single sitemap.ts file is enough
    tradeoffs:
      - You write XML escaping, splitting and the index yourself
  - id: post-build-generator
    name: Post-build sitemap generator package
    examples: [next-sitemap]
    best_fit_when:
      - Fully static sites whose URLs change only on deploy
    avoid_when:
      - Catalog or CMS URLs change between deploys
    tradeoffs:
      - Output is fixed at build time, so new URLs wait for the next deploy
      - A second place that defines robots rules
recommended: file-conventions

versions:
  - package: next
    range: ">=16.0.0 <17.0.0"
    notes:
      - "`sitemap()` receives the `generateSitemaps` id as `Promise<string>`: use `Number(await props.id)`. Child files are served at `/…/sitemap/[id].xml` and Next.js writes no sitemap index."
      - "With `cacheComponents`, `sitemap.ts`, `robots.ts` and Route Handlers prerender only if they read no uncached data: move queries into a `use cache` helper with `cacheTag`. `revalidateTag` needs a second argument."
      - "`generateMetadata` with runtime or uncached reads defers to request time, which is a build error on an otherwise static page: add `use cache`. Inside `use cache`, return `metadataBase` as a string."
      - "Metadata streams after the page shell for JavaScript-running bots; HTML-limited bots (`htmlLimitedBots`) wait for it. `robots.ts` rules accept `other` for non-standard directives from 16.3."
    docs: https://nextjs.org/docs/app/api-reference/functions/generate-metadata
    context7: https://context7.com/vercel/next.js
  - package: next
    range: ">=15.0.0 <16.0.0"
    notes:
      - "`sitemap({ id })` receives the id directly; metadata streaming starts in 15.2."
      - "`use cache` is experimental: cache sitemap data with `unstable_cache` and tags, and call `revalidateTag(tag)` with one argument."
    docs: https://nextjs.org/docs/15/app/api-reference/functions/generate-sitemaps
    context7: https://context7.com/vercel/next.js

verify:
  - id: canonical-self
    lens: data
    type: integration
    check: Every URL in the sitemap returns 200 without noindex, and its canonical equals its own absolute URL with no query string or trailing slash.
  - id: noindex-visible
    lens: ux
    type: integration
    check: Each noindex page type returns a robots noindex meta tag, is absent from the sitemap, and is allowed by robots.txt for Googlebot and every named AI crawler.
  - id: robots-groups-match
    lens: security
    type: unit
    check: In the production robots.txt, every named user-agent group has the same disallow list as the * group, except groups blocked with Disallow /.
  - id: preview-blocked
    lens: security
    type: integration
    check: A preview build serves robots.txt with Disallow / for all agents and sends no IndexNow request.
  - id: json-ld-escape
    lens: security
    type: unit
    check: A product whose name contains a closing script tag renders JSON-LD that parses as JSON, contains no < character, and adds no extra script element to the page.
  - id: sitemap-upstream-failure
    lens: data
    type: integration
    check: When the catalog API fails during sitemap revalidation, the sitemap keeps serving the last good URL list, not an empty one.
  - id: sitemap-split
    lens: data
    type: unit
    check: With 50,001 records the sitemaps split into two child files listed in the sitemap index, and each entry's lastmod equals its record's update time.
  - id: webhook-refresh
    lens: performance
    type: integration
    check: After a signed catalog webhook adds a product, the next sitemap request lists it without a redeploy; an unsigned webhook call is rejected.
  - id: metadata-gate
    lens: ux
    type: scan
    check: The CI check fails on fixture pages with a 61-character title, a duplicate description, no og:image, an image without alt, an SVG without a name, and nosnippet.
  - id: llms-txt-consistent
    lens: data
    type: integration
    check: Every link in /llms.txt is listed in the sitemap and returns 200 without noindex.
  - id: indexnow-retry
    lens: cost
    type: integration
    check: An IndexNow request that fails with 429 or 5xx leaves its URLs queued for the next run, and unchanged URLs are never resent.

sources:
  - { title: "Next.js generateMetadata (metadataBase, merging, streaming, Cache Components)", url: "https://nextjs.org/docs/app/api-reference/functions/generate-metadata" }
  - { title: Next.js robots.txt file convention, url: "https://nextjs.org/docs/app/api-reference/file-conventions/metadata/robots" }
  - { title: Next.js sitemap.xml file convention, url: "https://nextjs.org/docs/app/api-reference/file-conventions/metadata/sitemap" }
  - { title: Next.js generateSitemaps, url: "https://nextjs.org/docs/app/api-reference/functions/generate-sitemaps" }
  - { title: Next.js opengraph-image and twitter-image, url: "https://nextjs.org/docs/app/api-reference/file-conventions/metadata/opengraph-image" }
  - { title: Next.js JSON-LD guide (escape < in JSON-LD), url: "https://nextjs.org/docs/app/guides/json-ld" }
  - { title: "Next.js route.js (GET handlers with Cache Components)", url: "https://nextjs.org/docs/app/api-reference/file-conventions/route" }
  - { title: "Next.js ISR guide (errors keep the last good data)", url: "https://nextjs.org/docs/app/guides/incremental-static-regeneration" }
  - { title: Next.js Version 16 upgrade guide (async sitemap id), url: "https://nextjs.org/docs/app/guides/upgrading/version-16" }
  - { title: "Google: Block indexing with noindex (robots.txt hides noindex)", url: "https://developers.google.com/search/docs/crawling-indexing/block-indexing" }
  - { title: "Google: Consolidate duplicate URLs (canonical)", url: "https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls" }
  - { title: "Google: Build and submit a sitemap (lastmod, priority ignored)", url: "https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap" }
  - { title: "Google: Robots meta tag (nosnippet and AI Overviews)", url: "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag" }
  - { title: "Google: AI features and your website", url: "https://developers.google.com/search/docs/appearance/ai-features" }
  - { title: "Google: Google-Extended token", url: "https://developers.google.com/crawling/docs/google-extended" }
  - { title: "Google: Title links", url: "https://developers.google.com/search/docs/appearance/title-link" }
  - { title: "Google: Snippets and meta descriptions", url: "https://developers.google.com/search/docs/appearance/snippet" }
  - { title: "Google: Structured data general guidelines", url: "https://developers.google.com/search/docs/appearance/structured-data/sd-policies" }
  - { title: "Google: Product snippet structured data", url: "https://developers.google.com/search/docs/appearance/structured-data/product-snippet" }
  - { title: "RFC 9309: Robots Exclusion Protocol", url: "https://www.rfc-editor.org/rfc/rfc9309.html" }
  - { title: "sitemaps.org protocol (50,000 URLs, 50 MB, lastmod)", url: "https://www.sitemaps.org/protocol.html" }
  - { title: OpenAI crawlers, url: "https://developers.openai.com/api/docs/bots" }
  - { title: Anthropic crawlers, url: "https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler" }
  - { title: Perplexity crawlers, url: "https://docs.perplexity.ai/guides/bots" }
  - { title: About Applebot (Applebot-Extended), url: "https://support.apple.com/en-us/119829" }
  - { title: IndexNow documentation, url: "https://www.indexnow.org/documentation" }
  - { title: IndexNow FAQ (participating engines), url: "https://www.indexnow.org/faq" }
  - { title: llms.txt proposal, url: "https://llmstxt.org/" }
  - { title: The Open Graph protocol, url: "https://ogp.me/" }
  - { title: Vercel system environment variables (VERCEL_ENV), url: "https://vercel.com/docs/environment-variables/system-environment-variables" }
---

## Why this approach

Next.js renders metadata, robots.txt and sitemaps from typed file conventions, so use them and keep one source of truth: a production origin in `metadataBase`, per-page `generateMetadata`, and one cached loader that feeds the sitemap, llms.txt and IndexNow. With Cache Components the loader runs in `use cache` with a tag, so crawler hits don't reach the database and catalog webhooks refresh it in seconds. Write Route Handlers for the sitemap when you need a sitemap index or custom XML, because `generateSitemaps` splits files but writes no index. Avoid post-build generators when URLs change between deploys.

## Lenses

### Security

Robots.txt is a public request, not access control: user-initiated fetchers such as ChatGPT-User and Perplexity-User may ignore it, so private pages need authentication. A named group replaces the `*` group for that bot, so an AI bot group without the disallows opens API and admin paths to it:

```ts
import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site' // production origin, also used for metadataBase

const PRIVATE = ['/api/', '/admin/']
const AI_BOTS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot']

export default function robots(): MetadataRoute.Robots {
  // VERCEL_ENV on Vercel; elsewhere use your host's flag, or production gets blocked too.
  if (process.env.VERCEL_ENV !== 'production') return { rules: { userAgent: '*', disallow: '/' } }
  return {
    rules: [{ userAgent: '*', disallow: PRIVATE }, { userAgent: AI_BOTS, disallow: PRIVATE }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
```

JSON-LD built with plain `JSON.stringify` lets a product name containing a closing script tag end the tag and inject markup. Verify the signature on catalog webhooks before they revalidate tags or queue IndexNow URLs.

### Performance & latency

Fetch every sitemap URL in one query inside a `use cache` function, never one request per category. Without it, Cache Components runs `sitemap.ts` on every crawler request:

```ts
import type { MetadataRoute } from 'next'
import { cacheLife, cacheTag } from 'next/cache'

async function sitemapEntries(): Promise<MetadataRoute.Sitemap> {
  'use cache'
  cacheTag('sitemap') // catalog webhooks call revalidateTag('sitemap', 'max')
  cacheLife('days')
  const products = await catalog.listIndexable() // one query; errors throw, never return []
  return products.map((p) => ({ url: `${SITE_URL}/p/${p.slug}`, lastModified: p.updatedAt.toISOString() }))
}

export default function sitemap() { return sitemapEntries() }
```

Keep `generateMetadata` cacheable as well: HTML-limited bots wait for it before any bytes arrive. Prefer static `opengraph-image` files or images generated at build time over rendering one per request.

### UX flows

Search results and share cards are the first screen many visitors see. A `title.template` in the root layout lets pages set short, unique titles; write each description for its page. Utility pages stay crawlable with noindex so Google can read the tag. `nosnippet` and `max-snippet:0` also remove a page from Google's AI Overviews and AI Mode, so the CI check rejects them on indexable pages. Give every share image alt text through `opengraph-image.alt.txt` or the `alt` export.

### Data model

Each indexable record needs a stable slug, an `updatedAt` that changes only on meaningful edits (it becomes `lastmod`), an image with alt text, and optional title and description overrides. The sitemap, llms.txt and IndexNow read the same loader, so they never disagree about which URLs exist. Give JSON-LD entities stable `@id` values, such as the canonical URL plus `#product`, so pages can reference one Organization, and keep `AggregateRating` equal to the ratings shown on the page:

```tsx
export function JsonLd({ data }: { data: object }) {
  // Escape < so no string in the data can close the script tag.
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
}
```

### Cost

A cached sitemap costs one query per revalidation instead of one per crawler fetch. Keep pending IndexNow URLs in a table or queue and send only changed URLs, up to 10,000 per request; retry from that store instead of resending the sitemap. Engines answer 429 when you submit too often. Dynamic `opengraph-image` routes cost a function invocation per uncached fetch.

## Common mistakes

- Setting only part of `openGraph` in a page: metadata merges shallowly, so the layout's images and description disappear.
- Hard-coding `og:locale` for every page, or guessing `og:type` from the image path instead of the page's content type.
- Submitting `/sitemap.xml` after moving to `generateSitemaps`, which serves only child files and no index.
- Listing redirected, noindex or non-canonical URLs in the sitemap.
- Tuning `priority` and `changeFrequency`: Google ignores both.
- Blocking Google-Extended to leave AI Overviews; it controls Gemini training and grounding, not Search features.
- Calling IndexNow from `next build`, which runs before the deployment is live and on preview builds too.
- Loading JSON-LD with `next/script`; it is data, so the docs use a native script tag.
- A README that names a different sitemap data source than the code uses, so fixes land in the wrong loader.

## Notes for reviewers

- Google is not in the IndexNow FAQ's list of participating engines; no Google page says it ignores IndexNow.
- The 60 and 160 character budgets are house limits; Google sets no hard limit and truncates by width.
- That `sitemap.ts` follows the Cache Components rules for GET Route Handlers is inferred from the route and generateMetadata docs.
- No `sitemapindex` output exists in the Next.js 16.4 package; recheck on new minors.
- "A failed revalidation keeps the last good data" is stated in the ISR guide; confirm it holds for `use cache` entries invalidated by tag.
- Vercel already sends `X-Robots-Tag: noindex` on preview deployments; a disallow-all robots.txt hides that header from crawlers. Decide whether previews should rely on deployment protection instead.
- AI crawler names were checked against each vendor's page on 2026-12-05; Google's crawler page also mentions a planned shared AI-training token.
