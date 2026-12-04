---
id: ssrf-safe-fetch/node
title: Fetch user-supplied URLs in Node.js without SSRF
topic: ssrf-safe-fetch
stack: [node, undici, typescript]
summary: >-
  Check every resolved IP inside the socket's own DNS lookup on a dedicated
  undici Agent or http agent, allow only public addresses, http(s) and ports
  80/443, follow redirects by hand with re-checks, cap time and decompressed
  size, and return only the fields you need.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [link-previews, url-importers, site-checkers, user-configured-webhooks, ai-agent-fetch-tools]
  not_for: [fixed-first-party-api-calls, browser-side-fetch]
related: [outbound-http/node, rate-limiting/nextjs-postgres, caching/nextjs-postgres]

checklist:
  - id: url-shape
    lens: security
    level: must
    text: Parse with new URL(); accept only http and https, no username or password, and ports 80 and 443 unless the feature needs another listed port.
    why: Any port on a public host makes the fetcher a port scanner; other schemes reach files or local services.
  - id: public-ip-only
    lens: security
    level: must
    text: Refuse every block in the IANA IPv4 and IPv6 special-purpose registries, 224.0.0.0/4, and any IPv6 address outside 2000::/3.
    why: One list covers private, loopback, link-local (cloud metadata), shared, benchmarking, documentation and mapped ranges.
  - id: check-in-lookup
    lens: security
    level: must
    text: "Check addresses inside the socket's own lookup (`lookup` for node:http, `new Agent({ connect: { lookup } })` for undici) and fail if any answer is not public."
    why: The address checked is the address connected to, which defeats DNS rebinding.
  - id: ip-literal-check
    lens: security
    level: must
    text: Check IP-literal hosts yourself before connecting (strip the IPv6 brackets first), because Node does not call lookup for them.
  - id: dedicated-agent
    lens: security
    level: must
    text: "Use a dedicated agent for user URLs (`agent: false` per node:http request, or a separate undici Agent), never the global one."
    why: Pooled sockets opened without the guard must not be reused.
  - id: manual-redirects
    lens: security
    level: must
    text: Follow redirects by hand, at most 5, re-running the URL checks on every Location, and refuse any https to http downgrade.
  - id: one-deadline
    lens: performance
    level: must
    text: Apply one deadline of about 10 seconds from DNS lookup to the last body byte with AbortSignal.timeout().
  - id: body-cap
    lens: performance
    level: must
    text: Cap the body at about 3 MB counted after decompression while streaming, and truncate HTML at the cap instead of failing.
    why: A small gzip body can expand to gigabytes.
  - id: minimal-response
    lens: security
    level: must
    text: Return only what the feature needs (title, description, status) and a few generic error codes; never the raw body, upstream headers or socket errors.
    why: Echoed bodies and error details turn blind SSRF into data theft and port scanning.
  - id: no-credentials-forwarded
    lens: security
    level: must
    text: Send no cookies, API keys or user auth headers to user URLs, and drop Authorization on any redirect to another origin.
  - id: abuse-limits
    lens: security
    level: must
    text: Require sign-in or a server token, rate-limit per user and IP with a limiter that fails closed, cap request bodies, and cap global concurrency.
  - id: cache-single-flight
    lens: performance
    level: should
    text: Cache results by normalized URL, check the cache before the rate limit, and share one in-flight request per URL.
  - id: saved-url-recheck
    lens: security
    level: must
    text: Validate saved URLs such as webhooks when they are saved and again on every send; prefer a host allowlist for known partners.
  - id: network-egress
    lens: security
    level: should
    text: Run the fetcher where it cannot reach internal services (egress proxy or isolated network), and require IMDSv2 on AWS.
    why: OWASP recommends network controls and IMDSv2 as defence in depth if the code check has a bug.

decisions:
  - id: callers
    question: Who can trigger a fetch?
    options:
      - { id: signed-in-users, label: "Signed-in users" }
      - { id: anonymous-public, label: "Anyone, without signing in" }
      - { id: server-only, label: "Only our own servers, with a service token" }
    default: signed-in-users
  - id: destinations
    question: Which destinations must be reachable?
    options:
      - { id: any-public-site, label: "Any public website", points_to: guarded-lookup }
      - { id: known-hosts, label: "A known list of partner hosts", points_to: host-allowlist }
    default: any-public-site
  - id: redirects
    question: Should redirects be followed?
    options:
      - { id: follow-checked, label: "Yes, by hand, at most 5, no https to http" }
      - { id: no-redirects, label: "No, treat a redirect as the result" }
    default: follow-checked
  - id: limits
    question: What size and time limits fit the feature?
    options:
      - { id: preview-limits, label: "About 3 MB and 10 seconds (previews, checks, agent tools)" }
      - { id: import-limits, label: "Larger imports, streamed to storage with explicit caps" }
    default: preview-limits
  - id: caching
    question: Can results be cached and shared between users?
    options:
      - { id: shared-cache, label: "Yes, cache by URL and dedupe in-flight requests" }
      - { id: per-user, label: "No, results are per user" }
    default: shared-cache
  - id: network
    question: Can the server reach internal services or a cloud metadata endpoint?
    options:
      - { id: reaches-internal, label: "Yes, or not sure" }
      - { id: isolated, label: "No, it runs in an isolated network", points_to: egress-proxy }
    default: reaches-internal

options:
  - id: guarded-lookup
    name: Guarded DNS lookup on a dedicated HTTP agent
    examples: ["undici Agent with connect.lookup", "request-filtering-agent (node:http agents)"]
    best_fit_when:
      - Users may enter any public URL (previews, importers, site checkers, agent tools)
      - The server can also reach private networks or cloud metadata
    avoid_when:
      - Destinations are a short known list
    tradeoffs:
      - You maintain the blocked ranges from the IANA registries
      - A slow DNS answer still occupies a libuv threadpool thread
  - id: host-allowlist
    name: Host allowlist plus the IP check
    best_fit_when:
      - Webhooks or imports go only to known partner hosts
    avoid_when:
      - Users must reach arbitrary sites
    tradeoffs:
      - Each new partner needs a configuration change
  - id: egress-proxy
    name: Egress proxy or isolated network
    examples: [Smokescreen, "a fetch worker in a network with no private routes"]
    best_fit_when:
      - Several services make outbound calls, or the infrastructure is high value
    avoid_when:
      - A single small app with nobody to run the proxy
    tradeoffs:
      - An extra hop and another service to operate
      - Still apply scheme, port, size and time limits in the app
recommended: guarded-lookup

versions:
  - package: node
    range: ">=22.0.0"
    notes:
      - "With `autoSelectFamily` (default true since v20) a custom `lookup` gets `all: true` and must return an array; check every address."
      - "`net.connect` skips `lookup` for IP-literal hosts. `new URL()` turns `2130706433` and `0x7f.1` into 127.0.0.1 and keeps brackets on IPv6 hostnames."
      - "`net.BlockList` holds subnets for both families; IPv4 rules also match IPv4-mapped IPv6 checked with type 'ipv6'."
      - "The `http.request` `timeout` option only emits an event; abort with `signal`."
    docs: https://nodejs.org/api/net.html
  - package: undici
    range: ">=7.0.0 <9.0.0"
    notes:
      - "`connect` options (including `lookup`) are passed to `net.connect` and `tls.connect`; pass the Agent to fetch as `dispatcher`."
      - "`redirect: 'manual'` returns the real 3xx response with its Location header; the default follows up to 20 redirects."
      - "fetch decompresses gzip, deflate and br (zstd where Node supports it) before you read the stream."
      - "8.x needs Node 22.19+ (7.x: 20.18.1+). headersTimeout and bodyTimeout default to 300 s."
    docs: https://undici.nodejs.org/#/docs/api/Agent

verify:
  - id: blocked-ranges
    lens: security
    type: unit
    check: "isPublicIp rejects 127.0.0.1, 10.0.0.1, 100.64.0.1, 169.254.169.254, 192.0.0.1, 198.18.0.1, 203.0.113.1, 224.0.0.1, ::1, fc00::1, fe80::1, fd00:ec2::254, ::ffff:127.0.0.1, 2001:db8::1 and 2002:7f00:1::1, and accepts a public IPv4 and a 2000::/3 address."
  - id: url-shapes
    lens: security
    type: unit
    check: "file, data, ftp and gopher schemes, URLs with credentials, ports other than 80 and 443, and the hosts 2130706433, 0x7f.1 and [::1] are rejected before any connection."
  - id: dns-rebinding
    lens: security
    type: integration
    check: With a test resolver that answers a public address and then 127.0.0.1, or both in one answer, no connection reaches a local test server.
  - id: redirect-rechecked
    lens: security
    type: integration
    check: A test server redirecting to a loopback address, from https to http, or six times in a row, is refused.
  - id: auth-not-forwarded
    lens: security
    type: integration
    check: A redirect to another origin arrives without Authorization or Cookie headers.
  - id: gzip-bomb
    lens: performance
    type: integration
    check: A gzip response that expands past the cap is cut off at the cap without buffering the rest, and a truncated HTML page still yields a title.
  - id: slow-server
    lens: performance
    type: integration
    check: A server that sends one byte per second is aborted at the deadline, including mid-body.
  - id: error-opacity
    lens: security
    type: integration
    check: Blocked, refused and unreachable targets return the same generic error shape, with no IP address, port or socket error text.
  - id: rate-limit-fails-closed
    lens: security
    type: integration
    check: Requests over the limit get HTTP 429, and when the limiter's store is down requests are refused.
  - id: webhook-recheck
    lens: security
    type: integration
    check: A saved webhook whose host later resolves to a private address is not called.
  - id: offline-tests
    lens: security
    type: manual
    check: The test suite passes with outbound internet access disabled.

sources:
  - { title: OWASP Server-Side Request Forgery Prevention Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html" }
  - { title: IANA IPv4 Special-Purpose Address Registry, url: "https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml" }
  - { title: IANA IPv6 Special-Purpose Address Registry, url: "https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry.xhtml" }
  - { title: IANA IPv4 Multicast Address Space Registry, url: "https://www.iana.org/assignments/multicast-addresses/multicast-addresses.xhtml" }
  - { title: "Node.js net (socket.connect lookup, autoSelectFamily, BlockList)", url: "https://nodejs.org/api/net.html" }
  - { title: "Node.js http (agent, lookup, timeout, signal)", url: "https://nodejs.org/api/http.html" }
  - { title: "Node.js dns (lookup implementation considerations)", url: "https://nodejs.org/api/dns.html" }
  - { title: "Node.js CLI: UV_THREADPOOL_SIZE", url: "https://nodejs.org/api/cli.html" }
  - { title: "undici Client options (connect, headersTimeout, bodyTimeout)", url: "https://undici.nodejs.org/#/docs/api/Client" }
  - { title: "undici Connector (tls.connect options)", url: "https://undici.nodejs.org/#/docs/api/Connector" }
  - { title: "undici README (manual redirects, decompression, Node support)", url: "https://github.com/nodejs/undici/blob/main/README.md" }
  - { title: "AWS: Configure the Instance Metadata Service options (IPv6 endpoint, IMDSv2)", url: "https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-options.html" }
  - { title: WHATWG URL Standard (host parsing), url: "https://url.spec.whatwg.org/" }
  - { title: "Smokescreen egress proxy", url: "https://github.com/stripe/smokescreen" }
  - { title: "request-filtering-agent", url: "https://github.com/azu/request-filtering-agent" }
---

## Why this approach

The only check that holds up against DNS rebinding is one made on the address the socket actually connects to, so the guard lives in the socket's DNS lookup, not in a separate resolve step. A dedicated undici Agent (or `agent: false` with node:http) keeps that guard on every connection, including redirect hops, without touching the rest of the app's HTTP traffic. Use a host allowlist instead when the destinations are known, such as partner webhooks, and add an egress proxy or an isolated network when several services fetch outside URLs or the infrastructure is high value.

## Lenses

### Security

```js
import dns from 'node:dns';
import { Agent } from 'undici';

// isPublicIp(ip): false for IANA special-purpose blocks, 224.0.0.0/4 and IPv6 outside 2000::/3
function guardedLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || !addresses.every((a) => isPublicIp(a.address))) {
      return callback(Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }));
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}
export const userUrlAgent = new Agent({ connect: { lookup: guardedLookup } });
```

Fetch with `{ dispatcher: userUrlAgent, redirect: 'manual', signal }`. Build `isPublicIp` with `net.BlockList` from both IANA registries plus multicast, and inside 2000::/3 still block 2001::/23, 2001:db8::/32, 2002::/16 (6to4) and 3fff::/20. Cloud metadata (169.254.169.254, and fd00:ec2::254 on AWS) falls in these ranges. Check IP-literal hosts with the same function before calling fetch.

### Performance & latency

Pass one `AbortSignal.timeout(10_000)` as the fetch `signal` and keep reading the body under it, so lookup, connect, headers and body share one deadline. Read `res.body` chunk by chunk and stop at the cap; fetch has already decompressed the bytes (with node:http, count the output of your zlib stream). `dns.lookup` and zlib both run on libuv's threadpool (4 threads by default), so cap concurrent fetches to keep slow DNS from stalling file and crypto work. Serve cache hits first and join identical in-flight requests.

### UX flows

Validate the URL as the user types and say what is allowed: public http or https links on standard ports. Map failures to a few messages (blocked address, timed out, too large, not a web page, unreachable) without echoing IPs or socket errors. For link previews, fall back to the bare domain; a truncated page still gives a title. For webhooks, show the last delivery status and offer a test send. For site checkers, explain that private or internal addresses cannot be checked.

### Data model

Key the cache on the normalized URL (the `new URL()` form without the fragment) and store only extracted fields, status and fetched time, with a short expiry for failures. For webhooks keep url, owner, created and last-checked times and last status. Log blocked attempts with user id, host and reason, but drop query strings, which can carry tokens.

### Cost

Each fetch costs egress bandwidth, decompression and parsing CPU, and a socket. Size, time and concurrency caps bound the worst case, caching and single-flight cut repeat work, and per-user quotas stop one account from using your server as a free download proxy.

## Common mistakes

- Resolving and checking the hostname, then letting the HTTP client resolve it again: a rebinding DNS server answers with a private address the second time.
- Checking only the first DNS answer, or only A records.
- A blocklist built from RFC 1918 alone, missing 100.64.0.0/10, 198.18.0.0/15, 192.0.0.0/24, 0.0.0.0/8 and the TEST-NET ranges.
- Forgetting IPv6: `[::1]`, `::ffff:127.0.0.1` and fd00:ec2::254 all reach the host or its metadata.
- Matching URLs as strings, such as a `localhost` prefix check, when `2130706433` is also 127.0.0.1.
- Validating only the first URL and letting fetch follow up to 20 redirects, including https to http.
- Enforcing the size cap with Content-Length, which can be missing or false and counts compressed bytes.
- Tests that fetch a live website: flaky, and they never exercise hostile DNS or redirects.

## Notes for reviewers

- That undici forwards `connect.lookup` to `net.connect` and `tls.connect` is confirmed from the 8.14.1 source (`lib/core/connect.js`) and a local test with 7.x; the docs only say every `tls.connect()` option is accepted.
- Passing an Agent from the undici npm package to Node's global fetch was tested only with undici 7 on Node 22.14; importing `fetch` and `Agent` from the same undici is the safer default.
- 64:ff9b::/96 (NAT64) sits outside 2000::/3 and is refused; on IPv6-only hosts using DNS64 this also blocks IPv4-only sites.
- The 3 MB, 10 s, 5-redirect and concurrency figures are judgment calls from production use, not sourced limits.
- A timed-out `dns.lookup` keeps its threadpool thread until getaddrinfo returns; inferred from the Node docs, not stated there.
- Both IANA registries were last updated 2025-10-09; re-check before review.
