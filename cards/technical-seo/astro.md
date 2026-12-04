---
id: technical-seo/astro
title: Technical SEO for a static Astro site
topic: technical-seo
stack: [astro, typescript]
summary: >-
  One BaseHead owns all metadata: required description, absolute canonical from
  a required site, no query or trailing slash. Use @astrojs/sitemap with filter
  and per-entry lastmod, escape JSON-LD, check dist after build, ping IndexNow
  once the deploy is live.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [blog, content-site, docs-site, marketing-site, portfolio]
  not_for: [mostly-on-demand-astro-app, app-without-public-pages]
related: [technical-seo/nextjs]

checklist:
  - id: site-required
    lens: data
    level: must
    text: "Set `site` to the https production origin in astro.config, fail the build when it is missing, and derive every absolute URL from `Astro.site`."
    why: Astro builds sitemap and canonical URLs from site; without it there is no absolute origin.
  - id: one-base-head
    lens: data
    level: must
    text: "Render all page metadata from one BaseHead component whose props type requires `title` and `description`, with no fallback to the site description."
    why: One source stops conflicting tags; a fallback turns missing copy into duplicate descriptions.
  - id: canonical-normalised
    lens: data
    level: must
    text: "Build canonical and og:url from `Astro.url.pathname` against `Astro.site`, dropping the query string, `.html` and any trailing slash."
  - id: trailing-slash-never
    lens: ux
    level: must
    text: "Set `trailingSlash: 'never'` with `build.format: 'file'`, and make the host serve extensionless URLs and redirect slashed ones (on Vercel: `cleanUrls`, `trailingSlash: false`)."
    why: Astro applies trailingSlash only in dev and to on-demand pages; the host decides for prerendered files.
  - id: og-image-absolute
    lens: ux
    level: must
    text: "Emit an absolute og:image with og:image:width, og:image:height and og:image:alt, using a 1200x630 PNG prerendered per article by an endpoint."
  - id: share-image-hash
    lens: ux
    level: should
    text: "Add `?v=` and a content hash to the default share image URL, and fail the post-build check when the hash no longer matches the file."
    why: Share previews are cached by image URL, so a new file at the same URL keeps showing the old image.
  - id: robots-meta-non-defaults
    lens: ux
    level: should
    text: "Emit a robots meta tag only for non-defaults such as `noindex`; never `nosnippet` or `max-snippet:0` on pages meant to appear in AI answers."
    why: Google treats index, follow as the default; nosnippet also keeps a page out of AI Overviews and AI Mode.
  - id: noindex-crawlable
    lens: ux
    level: must
    text: "Keep noindex pages crawlable (not disallowed in robots.txt) and remove them from the sitemap with the integration's `filter`."
    why: A robots.txt block hides the noindex from Google, and the integration does not drop noindex pages itself.
  - id: lastmod-from-entry
    lens: data
    level: must
    text: "Set each sitemap entry's `lastmod` in `serialize` from that entry's updated date, else its published date, never from the build time."
    why: Google uses lastmod only when it is consistently accurate; a build date changes on every deploy.
  - id: robots-endpoint
    lens: security
    level: must
    text: "Generate robots.txt from a `robots.txt.ts` endpoint: named AI crawler groups repeat the `*` disallows, Sitemap points at sitemap-index.xml, and non-production builds disallow all."
    why: Under RFC 9309 a crawler that matches a named group ignores the * group entirely.
  - id: json-ld-escaped
    lens: security
    level: must
    text: "Pass JSON-LD to `set:html` only as `JSON.stringify(data)` with every `<` escaped as `\\u003c`, with stable `@id` values built from the canonical URL."
    why: set:html is not escaped, so a closing script tag in a title would end the tag.
  - id: drafts-never-built
    lens: security
    level: must
    text: "Filter draft entries out of `getStaticPaths`, the sitemap, llms.txt and feeds, instead of publishing them with noindex."
  - id: llms-txt-endpoint
    lens: data
    level: should
    text: "Generate llms.txt at build from the content collection in an endpoint, sorted and without noindex entries, and check that every link is in the sitemap."
    why: Optional and unused by Google Search, so generate it rather than hand-edit it.
  - id: post-build-check
    lens: ux
    level: must
    text: "After build, parse every HTML file in dist and fail on long or duplicate titles and descriptions, missing canonical or og:image, images without alt, and a stale share-image hash."
  - id: indexnow-after-live
    lens: cost
    level: should
    text: "Send IndexNow from a post-deploy job only after the host reports the production deploy live, for changed URLs that return 200 without noindex; keep unsent URLs for the next run."

decisions:
  - id: noindex-scope
    question: Which public pages should stay out of search results?
    options:
      - { id: archive-pages, label: "Tag, pagination and internal search pages (noindex, still crawlable)" }
      - { id: index-all, label: "Every public page is indexable" }
    default: archive-pages
  - id: ai-crawlers
    question: Which AI crawlers may fetch the site? AI training crawlers and AI search or answer bots use separate user agents.
    options:
      - { id: allow-all, label: "All: training crawlers and search or answer bots" }
      - { id: answers-only, label: "Search and answer bots only; block GPTBot, ClaudeBot, Google-Extended, Applebot-Extended" }
      - { id: block-all, label: "None (the site will not be cited in those AI answers)" }
  - id: trailing-slash
    question: Which URL form is canonical?
    options:
      - { id: no-slash, label: "No trailing slash: trailingSlash 'never', build.format 'file'" }
      - { id: with-slash, label: "Trailing slash: trailingSlash 'always', build.format 'directory'" }
    default: no-slash
  - id: indexnow
    question: Should changed URLs be sent to IndexNow (Bing, Yandex and other participating engines; Google is not listed)?
    options:
      - { id: use-indexnow, label: "Yes, from a post-deploy job in production" }
      - { id: skip-indexnow, label: "No, sitemaps are enough" }
    default: use-indexnow
  - id: schema-types
    question: Which schema.org types describe your pages?
    options:
      - { id: article, label: "BlogPosting or Article with a Person or Organization author" }
      - { id: docs, label: "TechArticle or WebPage (documentation)" }
      - { id: org-only, label: "Organization or Person and WebSite only" }
  - id: ci-gate
    question: Should metadata problems fail the build?
    options:
      - { id: fail-build, label: "Yes, the post-build check fails the build" }
      - { id: warn-only, label: "Warn only, while old content is fixed" }
    default: fail-build

options:
  - id: base-head-integration
    name: One BaseHead, @astrojs/sitemap and build-time endpoints
    best_fit_when:
      - Static or mostly static output
      - Content lives in content collections
    avoid_when:
      - Most pages render on demand from a database; the integration skips dynamic on-demand routes
    tradeoffs:
      - astro.config cannot read content collections, so a small module reads the content files for lastmod and noindex
      - The canonical helper and the sitemap must agree on URL form
  - id: sitemap-endpoint
    name: Hand-written sitemap endpoint from content collections
    best_fit_when:
      - You want lastmod and noindex straight from getCollection
      - On-demand routes that the integration cannot list
    avoid_when:
      - The integration's filter and serialize already cover your pages
    tradeoffs:
      - You write XML escaping, splitting at 50,000 URLs and the index yourself
  - id: seo-component-package
    name: Community SEO head component
    examples: [astro-seo]
    best_fit_when:
      - Small sites that want typed head props quickly
    avoid_when:
      - You need the type to require a description with no fallback
    tradeoffs:
      - Another dependency between you and the head tags
      - Canonical and trailing-slash policy is still yours to enforce
recommended: base-head-integration

versions:
  - package: astro
    range: ">=7.0.0 <8.0.0"
    notes:
      - "`trailingSlash` (default `'ignore'`) governs only the dev server and on-demand pages (301 in production); prerendered pages follow the host. Pair `'never'` with `build.format: 'file'`, where `Astro.url.pathname` ends in `.html`."
      - "Endpoints named with an extension (`robots.txt.ts`, `og/[slug].png.ts`) run at build time in static output and never get a trailing slash."
      - "`set:html` is not escaped. A script tag with any attribute besides `src` is treated as `is:inline`, so an ld+json tag is emitted as written."
      - "Collections live in `src/content.config.ts` with `z` from `astro/zod`; `getCollection` order is not deterministic, so sort before writing llms.txt or feeds."
    docs: https://docs.astro.build/en/reference/configuration-reference/
  - package: "@astrojs/sitemap"
    range: ">=3.7.0 <4.0.0"
    notes:
      - "Needs `site`; writes `sitemap-index.xml` and `sitemap-N.xml` files split at `entryLimit` (default 45,000). It adds nothing to robots.txt or the head."
      - "`filter` receives full URLs and noindex pages are not excluded for you. The `lastmod` option stamps one date on every URL; set per-page dates in `serialize`."
      - "Dynamic on-demand routes are skipped (add them with `customPages`); `trailingSlash: 'never'` is honoured; `chunks` (3.7) splits files by section."
    docs: https://docs.astro.build/en/guides/integrations-guide/sitemap/

verify:
  - id: canonical-self
    lens: data
    type: integration
    check: Every URL in the sitemaps returns 200 without noindex, and its canonical and og:url equal that exact URL with no trailing slash, query string or .html.
  - id: slash-redirect
    lens: ux
    type: integration
    check: On the production host, /about/ and /about.html redirect permanently to /about, which returns 200.
  - id: noindex-filtered
    lens: ux
    type: integration
    check: Pages with noindex are absent from the sitemaps and allowed by robots.txt for Googlebot and every named AI crawler.
  - id: robots-groups-match
    lens: security
    type: unit
    check: In the production robots.txt, every named user-agent group has the same disallow list as the * group, except groups blocked with Disallow /; a non-production build disallows all.
  - id: json-ld-escape
    lens: security
    type: unit
    check: An article whose title contains a closing script tag builds JSON-LD that parses as JSON, contains no < character, and adds no extra script element to the page.
  - id: lastmod-stable
    lens: data
    type: unit
    check: Each sitemap lastmod equals its entry's updated or published date, and two builds of unchanged content produce identical sitemaps.
  - id: drafts-absent
    lens: security
    type: integration
    check: A draft entry has no file in dist and appears in neither the sitemaps nor llms.txt.
  - id: post-build-gate
    lens: ux
    type: scan
    check: The post-build check fails on fixture pages with a 61-character title, a duplicate description, no og:image, an image without alt, and a replaced default share image with the old hash.
  - id: llms-txt-consistent
    lens: data
    type: integration
    check: Every link in llms.txt is in the sitemaps, and entries appear in the same order across builds.
  - id: og-images-built
    lens: performance
    type: integration
    check: Every article's og:image URL serves a prerendered 1200x630 PNG whose size matches the declared og:image:width and og:image:height.
  - id: indexnow-after-live
    lens: cost
    type: integration
    check: The IndexNow job sends nothing until the production deployment is live, submits only changed URLs, and keeps URLs from a failed request for the next run.

sources:
  - { title: "Astro configuration reference (site, trailingSlash, build.format)", url: "https://docs.astro.build/en/reference/configuration-reference/" }
  - { title: "@astrojs/sitemap integration guide", url: "https://docs.astro.build/en/guides/integrations-guide/sitemap/" }
  - { title: "@astrojs/sitemap source (trailingSlash, filter, status pages)", url: "https://github.com/withastro/astro/blob/main/packages/integrations/sitemap/src/index.ts" }
  - { title: Astro endpoints, url: "https://docs.astro.build/en/guides/endpoints/" }
  - { title: "Astro template directives (set:html, is:inline)", url: "https://docs.astro.build/en/reference/directives-reference/" }
  - { title: Astro content collections, url: "https://docs.astro.build/en/guides/content-collections/" }
  - { title: Upgrade to Astro v7, url: "https://docs.astro.build/en/guides/upgrade-to/v7/" }
  - { title: "Vercel vercel.json (trailingSlash, cleanUrls)", url: "https://vercel.com/docs/project-configuration/vercel-json" }
  - { title: "Google: Block indexing with noindex (robots.txt hides noindex)", url: "https://developers.google.com/search/docs/crawling-indexing/block-indexing" }
  - { title: "Google: Consolidate duplicate URLs (canonical)", url: "https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls" }
  - { title: "Google: Build and submit a sitemap (lastmod, priority ignored)", url: "https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap" }
  - { title: "Google: Robots meta tag (defaults, nosnippet and AI Overviews)", url: "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag" }
  - { title: "Google: AI features and your website", url: "https://developers.google.com/search/docs/appearance/ai-features" }
  - { title: "Google: Google-Extended token", url: "https://developers.google.com/crawling/docs/google-extended" }
  - { title: "Google: Title links", url: "https://developers.google.com/search/docs/appearance/title-link" }
  - { title: "Google: Snippets and meta descriptions", url: "https://developers.google.com/search/docs/appearance/snippet" }
  - { title: "Google: Structured data general guidelines", url: "https://developers.google.com/search/docs/appearance/structured-data/sd-policies" }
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
  - { title: "LinkedIn: Share image requirements", url: "https://www.linkedin.com/help/linkedin/answer/a521928" }
---

## Why this approach

On a static Astro site every SEO signal is fixed at build time, so the cheapest correct setup is one BaseHead component that owns all metadata, a required `site` for absolute URLs, @astrojs/sitemap with `filter` and per-page `lastmod`, and endpoints that build robots.txt, llms.txt and OG images from the same content. A post-build check over `dist` catches what the types miss. Write your own sitemap endpoint when you would rather read dates with `getCollection` than from files in astro.config, or must list on-demand routes. SEO component packages save typing but don't enforce your canonical or description rules.

## Lenses

### Security

Robots.txt is a public request, not access control: user-initiated fetchers such as ChatGPT-User and Perplexity-User may ignore it, so unpublished content must not be built at all. A named crawler group replaces the `*` group for that bot, so each group repeats the disallows. `set:html` writes its value unescaped, so the JSON-LD helper escapes `<`:

```ts
// src/seo/json-ld.ts: BaseHead passes the result to set:html on an ld+json script tag
export function jsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, '\\u003c') // a title cannot close the tag
}
```

The ld+json tag has a `type` attribute, so Astro leaves it inline and unprocessed. The IndexNow key file is public by design; put nothing else in it.

### Performance & latency

Static output means metadata, sitemaps and robots.txt cost nothing per request. The cost moves into the build: rendering one OG PNG per article (for example with satori and resvg) is usually the slowest step, so render at 1200x630, load fonts once for all images, and keep files under the 5 MB some networks accept. Run the post-build check over the HTML files in `dist` instead of starting a browser.

### UX flows

If BaseHead appends the site name to titles, the 60-character budget includes it. Write each description for its page; the props type has no default. Visitors share whatever URL they land on, so every form must resolve to one canonical:

```ts
// src/seo/canonical.ts: BaseHead uses it for canonical and og:url
export function canonical(pathname: string, site: URL | undefined): string {
  if (!site) throw new Error('Set site in astro.config')
  // File output gives /about.html: drop index.html, .html and trailing slashes.
  const path = pathname.replace(/(\/index)?\.html$/, '').replace(/\/+$/, '')
  return new URL(path || '/', site).href // pathname only, so no query string
}
```

A robots tag appears only when a page differs from the default, usually `noindex` on tag archives, pagination and internal search. `nosnippet` and `max-snippet:0` also keep pages out of Google's AI Overviews and AI Mode. Every share image needs alt text and its real width and height. The sitemap integration skips 404 and 500 pages for you.

### Data model

Give the collection schema a required `description`, `pubDate`, an optional `updatedDate`, `noindex` and `draft` flags, and a hero image with required alt text. astro.config cannot read collections, so a small module reads the same files to build the noindex set and the URL-to-date map:

```ts
// astro.config.ts
import { defineConfig } from 'astro/config'
import sitemap from '@astrojs/sitemap'
import { lastmodByUrl, noindexUrls } from './src/seo/index-data' // reads the content files

export default defineConfig({
  site: 'https://www.example.com',
  trailingSlash: 'never',
  build: { format: 'file' },
  integrations: [sitemap({
    filter: (url) => !noindexUrls.has(url), // full URLs, same form as the canonical
    serialize: (item) => ({ ...item, lastmod: lastmodByUrl.get(item.url) }),
  })],
})
```

Use stable `@id` values, such as the canonical URL plus `#article` and the site URL plus `#organization`, so every page references one publisher.

### Cost

Static hosting serves every SEO file from the CDN, so the main costs are build minutes for OG images and the post-build check. Rendering OG images on demand instead turns each scraper fetch into a function invocation. IndexNow is free, but engines answer 429 to repeated submissions: diff the new sitemap's lastmod values against the last submitted state and send only changes, up to 10,000 URLs per request.

## Common mistakes

- Using the integration's `lastmod` option, which stamps one date on every URL.
- Using `Astro.url.href` as the canonical: it carries query strings on on-demand pages and `.html` with file output.
- Hard-coding `og:locale`, or guessing `og:type` from the image path instead of the page's content type.
- Pointing robots.txt at `sitemap-0.xml` instead of `sitemap-index.xml`, so files added past `entryLimit` are never found.
- Pinging IndexNow from an `astro:build:done` hook, which runs before the deploy is live and on preview builds too.
- Blocking Google-Extended to leave AI Overviews; it controls Gemini training and grounding, not Search features.
- Tuning `priority` and `changefreq`: Google ignores both.

## Notes for reviewers

- That astro.config cannot import `astro:content` comes from a community write-up; confirm on Astro 7.
- Confirm that static Astro output on Vercel with `cleanUrls` and `trailingSlash: false` serves /about and redirects /about/ and /about.html, and that the sitemap URLs come out in the same form with `build.format: 'file'`.
- LinkedIn's help pages give image limits but not the cache period; third-party guides say about 7 days.
- Google is not in the IndexNow FAQ's list of participating engines; no Google page says it ignores IndexNow.
- The 60 and 160 character budgets are house limits; Google sets no hard limit and truncates by width.
