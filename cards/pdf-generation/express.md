---
id: pdf-generation/express
title: Invoice, receipt and report PDFs from an Express API
topic: pdf-generation
stack: [express, pdfkit, node, typescript]
summary: >-
  Render PDFs with pdfkit from the stored, tenant-scoped document, behind a
  login or a short-lived signed link. Embed a Unicode font, repeat table headers
  on every page, settle on errors, offload long reports, and send no-store
  headers with a safe filename.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data]
applies_when:
  app_types: [saas, b2b-saas, web-app, api, point-of-sale]
  not_for: [client-side-only-pdf-viewers, filling-third-party-pdf-forms]
related:
  - invoice-totals/express-postgres
  - multi-tenancy/express-postgres
  - roles-permissions/express-postgres
  - dates-and-timezones/express-postgres
  - background-jobs/nextjs-postgres
  - file-uploads/nextjs-s3

checklist:
  - id: session-and-tenant
    lens: security
    level: must
    text: Require a session and load the document by tenant and id with the same permission as its screen; answer another tenant's id with the same 404 as a missing one.
  - id: expiring-links
    lens: security
    level: must
    text: Never serve PDFs through permanent or guessable share tokens; use login-only access, or links that sign the document id and an expiry with HMAC and are checked with timingSafeEqual.
    why: A share token is a bearer credential; one that never expires works for anyone who ever saw it.
  - id: response-headers
    lens: security
    level: must
    text: "Send `Content-Type: application/pdf`, `Cache-Control: no-store` and an inline or attachment Content-Disposition whose filename comes from server values, encoded as `res.attachment` does."
  - id: chrome-locked-down
    lens: security
    level: must
    text: With headless Chrome, escape every value in templates, block all network requests except your bundled assets, and keep the Chrome sandbox on.
    why: Injected markup in a page Chrome renders can fetch internal URLs into the PDF.
  - id: render-from-snapshot
    lens: data
    level: must
    text: Render from the stored, issued snapshot (lines, prices, tax split, seller and buyer details); never recompute totals or re-sanitize lines at render time.
    why: A reprint must match the document the customer received.
  - id: store-on-issue
    lens: data
    level: should
    text: When the PDF itself is the record (tax invoices, statements), store its bytes once at issue with a SHA-256 in the row, and serve those bytes for every reprint.
  - id: one-renderer
    lens: data
    level: should
    text: Keep one renderer per document type, shared by download, email attachment and reprint, using the shared money and business-time-zone date helpers.
  - id: unicode-font
    lens: ux
    level: must
    text: Embed a TTF or OTF font (for example an OFL-licensed Noto family) that covers every script your data can hold, and use it for all text, numbers included.
    why: pdfkit's 14 standard fonts use WinAnsi encoding, so Hindi, Arabic or CJK text can't be drawn with them.
  - id: paginate-tables
    lens: ux
    level: must
    text: Paginate long tables with the column header repeated on every page and totals kept with the last rows; print "Page x of y" after layout.
  - id: footer-inside-page
    lens: ux
    level: should
    text: "Draw footers and page numbers with an explicit height and `lineBreak: false` (or a zero bottom margin while drawing), so rounding can't push them onto a blank extra page."
  - id: print-settings
    lens: ux
    level: should
    text: Store validated print settings per tenant (paper incl. 80 mm thermal, orientation, margins, optional columns), and always print subtotal, tax and total whatever columns are hidden.
  - id: settle-on-error
    lens: performance
    level: must
    text: "Reject the render on both thrown errors and the document's 'error' event, so a failed render ends in a 500 instead of a request that hangs."
  - id: offload-large
    lens: performance
    level: must
    text: Render few-page documents in the request; move long reports and batches to a worker thread or background job that stores the file and notifies the user.
    why: pdfkit layout is synchronous JavaScript, so a long render blocks every other request on the process.
  - id: local-assets
    lens: performance
    level: must
    text: Load fonts into memory once at startup, and read logos and QR codes from the database or storage before drawing; never fetch URLs mid-render.

decisions:
  - id: renderer
    question: How should the PDF be drawn?
    options:
      - { id: programmatic, label: "In code with pdfkit (fixed layouts: invoices, receipts, statements)", points_to: pdfkit-in-process }
      - { id: html-templates, label: "From HTML and CSS templates printed by headless Chrome", points_to: headless-chrome }
      - { id: user-prints, label: "Users print the web page; no PDF file is needed", points_to: browser-print-css }
    default: programmatic
  - id: scripts
    question: Will documents contain text beyond Western European languages?
    options:
      - { id: latin-only, label: "No: English and Western European languages only" }
      - { id: indic-cjk, label: "Yes: Hindi or other Indic scripts, or CJK (embed fonts and test shaping)" }
      - { id: rtl, label: "Yes: Arabic, Hebrew or other right-to-left text", points_to: headless-chrome }
  - id: render-timing
    question: Render on each request, or store an immutable PDF when the document is issued?
    options:
      - { id: on-demand, label: "On each request, from the stored snapshot" }
      - { id: store-at-issue, label: "Once at issue, stored in object storage and served as is" }
    default: on-demand
  - id: sharing
    question: Who can open a document's PDF?
    options:
      - { id: login-only, label: "Only signed-in users of that tenant" }
      - { id: signed-links, label: "Also customers through links that expire" }
    default: login-only
  - id: paper
    question: Which paper sizes do you print?
    options:
      - { id: office-sizes, label: "A4 or Letter (and A5)" }
      - { id: thermal, label: "80 mm or 58 mm thermal receipts too" }
      - { id: per-tenant, label: "Each tenant picks its own" }
  - id: size
    question: How long can one document get?
    options:
      - { id: few-pages, label: "A few pages (invoices, receipts)" }
      - { id: long-reports, label: "Hundreds of pages, or batches of documents" }
    default: few-pages

options:
  - id: pdfkit-in-process
    name: Draw with pdfkit in the API process
    best_fit_when:
      - Fixed layouts such as invoices, receipts and statements
      - Small servers or containers with no browser
    avoid_when:
      - Designers own the layout in HTML and CSS
      - Right-to-left text, or complex scripts that must shape perfectly
    tradeoffs:
      - You position, measure and paginate everything in code
      - Rendering is synchronous JavaScript on the event loop
  - id: headless-chrome
    name: HTML templates printed by headless Chrome
    examples: [Puppeteer, Playwright]
    best_fit_when:
      - Layouts reuse web templates, charts or CSS
      - Any script or right-to-left text must render correctly
    avoid_when:
      - Tight memory, or serverless functions with small size limits
    tradeoffs:
      - A browser process to run, patch, sandbox and keep warm
      - Injected markup can fetch URLs unless you block requests
  - id: browser-print-css
    name: Print stylesheet on the web page
    best_fit_when:
      - Users only print from the screen
    avoid_when:
      - You email, archive or store the PDF
    tradeoffs:
      - Output depends on the user's browser and print settings
      - No server copy of what was printed
recommended: pdfkit-in-process

versions:
  - package: pdfkit
    range: ">=0.17.0 <1.0.0"
    notes:
      - "The 14 standard fonts use WinAnsi encoding; `registerFont` a TTF or OTF (path or bytes) for other scripts. PDF/A output needs embedded fonts."
      - "`doc.table()` arrived in 0.17.0; its `headerRows` option, which repeats header rows on each new page, needs 0.21.0."
      - "0.19.0+ needs Node 20+; 0.20.0 removed the virtual file system (pass font and image bytes directly) and uses Uint8Array internally."
      - "Text past the bottom margin adds a page; `bufferPages: true` with `switchToPage()` lets you stamp page numbers after layout."
    docs: https://pdfkit.org/docs/getting_started.html
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Rejections in async handlers reach the error handler, but an error after the response has started makes Express close the connection: build small PDFs fully before sending."
      - "`res.attachment(name)` sets Content-Disposition via the content-disposition package and the type from the extension; `res.send(buffer)` otherwise defaults to application/octet-stream."
    docs: https://expressjs.com/en/guide/error-handling.html
  - package: puppeteer
    range: ">=25.0.0 <27.0.0"
    notes:
      - "`page.pdf()` resolves to a Uint8Array and uses print media; `printBackground` defaults to false, `tagged` to true, `timeout` to 30 s."
      - "25+ is ESM-only and needs Node 22.12+. Running Chrome with `--no-sandbox` is strongly discouraged; run as a non-root user instead."
    docs: https://pptr.dev/api/puppeteer.pdfoptions
  - package: playwright
    range: ">=1.0.0 <2.0.0"
    notes:
      - "`page.pdf()` works only in headless Chromium; WebKit and Firefox throw."
    docs: https://playwright.dev/docs/api/class-page#page-pdf

verify:
  - id: requires-session
    lens: security
    type: integration
    check: Without a session the PDF route returns 401; signed in as tenant A, tenant B's document id returns the same 404 as an unknown id, with no PDF bytes.
  - id: link-expires
    lens: security
    type: integration
    check: A signed link works before its expiry and fails after it, with a changed document id, or with a changed signature.
  - id: safe-headers
    lens: security
    type: integration
    check: "The response has Content-Type application/pdf and Cache-Control no-store, and a customer name containing quotes, slashes or a line break yields a valid Content-Disposition header."
  - id: chrome-blocks-network
    lens: security
    type: integration
    check: With headless Chrome, a field containing an image tag that points at an internal address makes no network request and prints as text.
  - id: render-error-500
    lens: performance
    type: integration
    check: A forced drawing or font error returns a 500 within a second instead of hanging, and the next request succeeds.
  - id: event-loop-free
    lens: performance
    type: integration
    check: While a 300-page report renders, a health-check request on the same process answers within 200 ms.
  - id: unicode-round-trip
    lens: ux
    type: unit
    check: A document with Latin, Devanagari and the other scripts you support shows no missing glyphs, and text extracted from the PDF matches the source strings.
  - id: pagination
    lens: ux
    type: unit
    check: A 120-line invoice repeats the column header on every page, shows totals once on the last page, numbers pages "x of y" correctly, and has no blank page.
  - id: thermal-width
    lens: ux
    type: unit
    check: An 80 mm receipt has a page width of about 226.77 pt and a height that fits its content.
  - id: reprint-identical
    lens: data
    type: integration
    check: Changing a product's name, price or tax rate after issue does not change the reprinted PDF's lines or totals.

sources:
  - { title: "PDFKit: Getting started (streams, pages, bufferPages, PDF/A)", url: "https://pdfkit.org/docs/getting_started.html" }
  - { title: "PDFKit: Text (fonts, height, measuring)", url: "https://pdfkit.org/docs/text.html" }
  - { title: "PDFKit: Tables (headerRows)", url: "https://pdfkit.org/docs/table.html" }
  - { title: "PDFKit changelog", url: "https://github.com/foliojs/pdfkit/blob/master/CHANGELOG.md" }
  - { title: "PDFKit source: standard fonts use WinAnsiEncoding", url: "https://github.com/foliojs/pdfkit/blob/master/lib/font/standard.js" }
  - { title: "fontkit README (OpenType layout and shapers)", url: "https://github.com/foliojs/fontkit" }
  - { title: "Express 5: Response (res.attachment, res.send)", url: "https://expressjs.com/en/5x/api/response/" }
  - { title: "Express: Error handling", url: "https://expressjs.com/en/guide/error-handling.html" }
  - { title: "MDN: Content-Disposition", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Disposition" }
  - { title: "MDN: Cache-Control", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control" }
  - { title: "Node.js: Don't block the event loop", url: "https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop" }
  - { title: "Node.js: Worker threads", url: "https://nodejs.org/api/worker_threads.html" }
  - { title: "Node.js: crypto.timingSafeEqual", url: "https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b" }
  - { title: "Puppeteer: PDFOptions", url: "https://pptr.dev/api/puppeteer.pdfoptions" }
  - { title: "Puppeteer: Page.pdf", url: "https://pptr.dev/api/puppeteer.page.pdf" }
  - { title: "Puppeteer: Troubleshooting (sandbox)", url: "https://pptr.dev/troubleshooting" }
  - { title: "Puppeteer: Request interception", url: "https://pptr.dev/guides/network-interception" }
  - { title: "Playwright: page.pdf", url: "https://playwright.dev/docs/api/class-page#page-pdf" }
  - { title: OWASP Server-Side Request Forgery Prevention Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html" }
  - { title: OWASP Insecure Direct Object Reference Prevention Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html" }
  - { title: "SIL Open Font License FAQ (embedding fonts in documents)", url: "https://openfontlicense.org/ofl-faq/" }
---

## Why this approach

pdfkit draws PDFs inside the API process with no browser, so an invoice renders quickly on a small server, from the same tenant-scoped query that guards its screen. You place every element yourself, which suits fixed layouts such as invoices, receipts and statements, at the cost of measuring and paginating tables (helped by `doc.table()` in recent versions). Choose HTML printed by headless Chrome when designers own the layout, you need charts, or right-to-left and complex scripts must shape perfectly; budget for a browser process and lock it down. A print stylesheet is enough when users only print from the screen and no file is emailed or archived.

## Lenses

### Security

A PDF route is a data export: check the session, load the document by tenant and id with the permission that guards its screen, and refuse other tenants' ids with the same 404. Shareable links are bearer credentials, so sign the document id and an expiry (minutes to a few days) with an HMAC key from your secret store, compare signatures with `crypto.timingSafeEqual`, and never issue permanent `?share=` tokens. Build the filename from server values such as the document number and let `res.attachment` encode it; `Cache-Control: no-store` keeps invoices out of shared caches. With headless Chrome, injected markup is the risk: escape every value, abort every request that isn't one of your bundled assets, and keep the sandbox, which Puppeteer strongly advises.

### Performance & latency

pdfkit layout is synchronous, so a long report blocks every request on that process; send long reports and batches to a background job that stores the file. Load fonts once at startup and pass the bytes to `registerFont`. A render must settle, even on failure:

```ts
export function renderPdf(draw: (doc: PDFKit.PDFDocument) => void, options: PDFKit.PDFDocumentOptions) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument(options);
    const chunks: Uint8Array[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject); // without this, a failed render never settles
    try { draw(doc); doc.end(); } catch (err) { reject(err); }
  });
}
// in the route, after the tenant-scoped lookup of the issued invoice:
const pdf = await renderPdf((doc) => drawInvoice(doc, invoice, settings), { size: settings.paper, bufferPages: true });
res.set('Cache-Control', 'no-store').attachment(`invoice-${invoice.number}.pdf`).send(pdf);
```

### UX flows

Open previews inline and downloads as attachments, named after the document number. Repeat the column header on every page and keep totals with the last rows. With `bufferPages: true`, stamp "Page x of y" after layout. An 80 mm thermal receipt is about 226.77 pt wide; measure its content with `heightOfString` and size the page to fit instead of printing A4. Test every script you support with real data: fontkit shapes embedded fonts, but check Indic conjuncts by eye. Puppeteer tags PDFs for screen readers by default; pdfkit needs `tagged: true` plus structure elements.

### Data model

Issued documents keep their own snapshot: the line fields the invoice-totals card stores at issue, plus descriptions and the seller's and buyer's names, addresses and tax ids as issued. The renderer reads only that snapshot and the tenant's print settings, so a product rename or price change never alters a reprint. When the file itself is the record, store it at issue in object storage under a server-generated key, keep its SHA-256 in the document row, and serve those bytes; corrections become new documents such as credit notes. Keep print settings in a table per tenant with checked values (paper, orientation, margins, visible columns).

## Common mistakes

- No `'error'` handler on the document, so a pdfkit failure hangs the request instead of returning 500.
- Rendering hundreds of pages on the request path, blocking every other request.
- Re-running stored lines through a sanitizer or price lookup at render time, so a reprint differs from what was sent.
- Missing legally required invoice fields such as the seller's tax id or the tax breakdown.
- Several near-duplicate PDF routes, each with its own date and money helpers.
- A never-expiring share token that serves any document's PDF without a login.
- Built-in Helvetica for names and addresses in Indic or other non-Latin scripts.
- Fetching logos or QR codes over HTTP in the middle of a render.

## Notes for reviewers

- pdfkit embeds fonts through fontkit, which ships Arabic, Indic and Universal shapers; no source confirms pdfkit renders Devanagari conjuncts correctly or does bidi reordering, so the card says to test and points right-to-left text to headless Chrome.
- "Text below the bottom margin adds a page" comes from the PDFKit docs; the blank-page footer fix (explicit height, line breaks off) is field practice and GitHub-issue lore, not documented.
- `doc.table()` `headerRows` shipped in pdfkit 0.21.0 on 2026-11-19; its exact page-break behaviour (whether a row splits across pages) is not documented.
- Passing font bytes to `registerFont` is inferred from `font()` accepting a Buffer and the 0.20.0 note to pass binary data directly.
- Playwright's Chromium-only PDF support is confirmed by its MCP docs and a reported error message; the `page.pdf` API section itself was not read in full.
