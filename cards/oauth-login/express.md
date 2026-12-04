---
id: oauth-login/express
title: Sign in with Google, GitHub or Discord on an Express API
topic: oauth-login
stack: [express, node, typescript]
summary: >-
  Use a maintained OAuth/OIDC client with state, S256 PKCE and a nonce kept in a
  server-side session. Key users on the provider's user id, trust only verified
  emails, link accounts only while signed in, and set an HttpOnly session cookie
  from the API. Never put tokens in URLs.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [web-app, saas, spa-with-separate-api]
  not_for: [native-app-only, enterprise-saml-sso, machine-to-machine-api]
related: [auth/nextjs-postgres, rate-limiting/nextjs-postgres, security-headers/nextjs, roles-permissions/express-postgres, multi-tenancy/express-postgres]

checklist:
  - id: state-pkce-nonce
    lens: security
    level: must
    text: "Per attempt, create a random state, an S256 PKCE verifier and (for OIDC) a nonce in the server-side session; check all three on the callback, then delete them."
    why: RFC 9700 requires CSRF protection bound to the browser and recommends PKCE for every client against code injection.
  - id: exact-redirect-uri
    lens: security
    level: must
    text: Register one exact callback URL per environment (no wildcards) and build redirect_uri from config, never from the Host header.
    why: RFC 9700 requires exact matching; a Host-derived URL breaks behind proxies or can be spoofed.
  - id: validate-id-token
    lens: security
    level: must
    text: Validate the ID token's iss, aud, exp and nonce; also verify its signature when it reaches you from a browser instead of the token endpoint.
    why: OIDC Core 3.1.3.7 lets TLS replace the signature check only for tokens fetched directly from the token endpoint.
  - id: provider-user-id
    lens: data
    level: must
    text: Identify users by provider plus the provider's user id (OIDC iss+sub, GitHub numeric id, Discord id) under a unique constraint, never by email or username.
    why: OIDC Core 5.7 says only iss+sub is stable; emails get reassigned and GitHub logins can be renamed.
  - id: verified-email-only
    lens: security
    level: must
    text: "Use a provider email only when the provider marks it verified (Google `email_verified`, GitHub `/user/emails` `verified`, Discord `verified`)."
    why: Linking on an unverified email lets anyone who types your address into a provider take over your account.
  - id: explicit-linking
    lens: security
    level: must
    text: Link another provider only from a signed-in session; store the user id in the flow state and reject the callback unless the same session finishes it.
  - id: session-cookie
    lens: security
    level: must
    text: After the callback, regenerate the session id, then set an HttpOnly, Secure, SameSite=Lax cookie from the API. Never put an app token in a URL or localStorage.
    why: A new id stops session fixation; URLs leak through history, logs and Referer.
  - id: server-side-status
    lens: security
    level: must
    text: Load the user's status and role on the server for every request (server-side session, or a token version check) so bans and role changes apply at once.
  - id: safe-return-to
    lens: security
    level: must
    text: Keep returnTo in the flow state and accept it only if it resolves to the frontend's own origin; otherwise redirect to the home page.
    why: Clients must not expose open redirectors (RFC 9700 sec. 2.1).
  - id: generic-errors
    lens: ux
    level: must
    text: Log provider and exchange errors on the server; show the user a generic message with a retry, and treat error=access_denied as a cancel.
  - id: exchange-timeout
    lens: performance
    level: must
    text: Set a timeout of about 10 seconds on discovery, code exchange and user-info calls, and run discovery once at startup.
  - id: startup-secrets
    lens: security
    level: must
    text: Refuse to start when the session or JWT secret or the client secret is missing, short or a placeholder; load them from the environment, never from code.
  - id: minimal-scopes
    lens: security
    level: should
    text: "Request identity scopes only (Google `openid email profile`, GitHub `read:user user:email`, Discord `identify email`); keep provider tokens only if you call their API."
  - id: logout-post
    lens: security
    level: must
    text: Log out with a POST that destroys the server-side session and clears the cookie.
  - id: origin-check
    lens: security
    level: should
    text: On cookie-authenticated state-changing routes, check Origin against an allowlist; for a cross-origin frontend, allow credentials only for exact origins.
    why: SameSite does not separate sibling subdomains of one site.

decisions:
  - id: session-transport
    question: How will clients stay signed in?
    options:
      - { id: cookie-session, label: "HttpOnly session cookie set by the API (web frontends)", points_to: library-session }
      - { id: bearer-token, label: "Short-lived bearer token (native or third-party clients)" }
    default: cookie-session
  - id: frontend-site
    question: Are the frontend and API on the same site (one registrable domain, such as app.example.com and api.example.com)?
    options:
      - { id: same-site, label: "Yes, same registrable domain" }
      - { id: cross-site, label: "No, different domains or two hosts on a shared hosting suffix" }
    default: same-site
  - id: account-linking
    question: How should a provider sign-in attach to an existing account?
    options:
      - { id: explicit-link, label: "Only by linking from settings while signed in" }
      - { id: verified-auto-link, label: "Automatically when both sides have the same verified email" }
      - { id: separate-accounts, label: "Never; each provider is its own account" }
    default: explicit-link
  - id: revocation
    question: How quickly must bans, role changes and logout take effect?
    options:
      - { id: immediately, label: "On the next request", points_to: library-session }
      - { id: within-minutes, label: "Within a token lifetime of a few minutes" }
    default: immediately
  - id: scopes
    question: Do you need the provider's API on the user's behalf, beyond sign-in?
    options:
      - { id: identity-only, label: "No, identity and email only" }
      - { id: provider-api, label: "Yes, store encrypted provider tokens" }
    default: identity-only
  - id: existing-auth
    question: Does the app already have its own users table and sessions?
    options:
      - { id: has-auth, label: "Yes, add social sign-in to it", points_to: library-session }
      - { id: new-app, label: "No, starting fresh", points_to: auth-framework }
    default: has-auth

options:
  - id: library-session
    name: OAuth/OIDC client library + server-side session
    examples: [openid-client, "passport with state and pkce enabled"]
    best_fit_when:
      - You own the users table and want a small, auditable flow
      - Web frontends talk to the API with a cookie
    avoid_when:
      - You also need email/password, MFA and account settings built for you
    tradeoffs:
      - You write the linking rules, session store and user upsert yourself
      - One integration per provider; GitHub and Discord are OAuth only, not OIDC
  - id: auth-framework
    name: Self-hosted auth framework
    examples: [Better Auth]
    best_fit_when:
      - A new app that wants social, email and linking in one package
    avoid_when:
      - An existing user model and session scheme you must keep
    tradeoffs:
      - Its tables and defaults become yours; review its linking settings
  - id: managed-provider
    name: Managed auth provider
    examples: [Auth0, Clerk, WorkOS, Supabase Auth]
    best_fit_when:
      - You need SSO or MFA soon and prefer paying per user
    avoid_when:
      - Per-user pricing or data residency rules out a vendor
    tradeoffs:
      - Vendor lock-in; the API still has to verify the provider's session or token
  - id: hand-written
    name: Hand-written flow with fetch
    best_fit_when:
      - Learning, or a provider no library supports, with a security reviewer
    avoid_when:
      - Most production apps
    tradeoffs:
      - You own state, PKCE, nonce, token validation and every fix
recommended: library-session

versions:
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Rejected promises from async handlers reach the error middleware: make it log details and show a generic sign-in error."
      - "`req.query` is a read-only getter using the simple parser: repeated keys become arrays, so require `code`, `state` and `returnTo` to be strings."
      - "Behind a proxy, set `trust proxy` to the real hop count so `req.secure` and Secure cookies work."
    docs: https://expressjs.com/en/guide/migrating-5.html
  - package: express-session
    range: ">=1.18.0 <2.0.0"
    notes:
      - "Defaults are `secure: false`, no SameSite and MemoryStore: set `secure` and `sameSite: 'lax'`, and use a Postgres or Redis store."
      - "A SameSite=Strict cookie is not sent on the provider's redirect back, so the callback finds no flow state."
      - "`regenerate()` and `destroy()` take callbacks; read the flow state before regenerating."
    docs: https://expressjs.com/en/resources/middleware/session.html
  - package: openid-client
    range: ">=6.0.0 <7.0.0"
    notes:
      - "ESM, Node 20+. `authorizationCodeGrant` checks state, nonce and PKCE and the ID token's iss, aud and exp."
      - "It derives `redirect_uri` from the URL you pass: build it from your configured origin plus `req.originalUrl`."
      - "HTTP timeout defaults to 30 s; pass `timeout` to `discovery()` to lower it for later calls too."
    docs: https://github.com/panva/openid-client/blob/main/docs/README.md
  - package: passport
    range: ">=0.6.0 <1.0.0"
    notes:
      - "`req.login()` regenerates the session since 0.6.0; `req.logout()` needs a callback."
      - "OAuth2 strategies need `state: true` (session-stored state); `pkce: true` uses S256 and requires it. A per-call `callbackURL` must also be registered."
    docs: https://www.passportjs.org/concepts/authentication/sessions/

verify:
  - id: state-rejected
    lens: security
    type: integration
    check: A callback with a missing, wrong, reused or other-browser state returns an error and creates no session.
  - id: pkce-s256
    lens: security
    type: integration
    check: The authorization URL carries code_challenge_method=S256 and a nonce, and the token request sends the matching code_verifier.
  - id: id-token-claims
    lens: security
    type: unit
    check: With a mocked token endpoint, an ID token with a wrong nonce, iss or aud, or an expired exp, is rejected.
  - id: unverified-email-no-link
    lens: security
    type: integration
    check: A provider login whose email is unverified, and matches an existing account, neither signs in to nor links that account.
  - id: link-bound-to-session
    lens: security
    type: integration
    check: A link flow started by user A and completed in user B's browser links nothing and changes neither account.
  - id: cookie-not-url
    lens: security
    type: integration
    check: After login no Location header or page contains an app token; the cookie is HttpOnly, SameSite=Lax, Secure in production, with a new session id.
  - id: ban-applies-now
    lens: security
    type: integration
    check: After a user is banned or loses a role, their next API request with the existing cookie is refused or sees the new role.
  - id: return-to-allowlist
    lens: security
    type: unit
    check: "returnTo values //evil.example, a leading slash then a backslash, an absolute https URL on another host and javascript:alert(1) all redirect to the home page."
  - id: provider-error-hidden
    lens: ux
    type: integration
    check: A token endpoint error or timeout shows a generic error page with a retry, and the response contains no provider error text.
  - id: weak-secret-refused
    lens: security
    type: unit
    check: The app refuses to start with an empty, short or placeholder session secret.
  - id: logout-invalidates
    lens: security
    type: integration
    check: After logout, a request that replays the old session cookie is treated as signed out.

sources:
  - { title: "RFC 9700: Best Current Practice for OAuth 2.0 Security (BCP 240, January 2025)", url: "https://www.rfc-editor.org/rfc/rfc9700.html" }
  - { title: "RFC 6749: The OAuth 2.0 Authorization Framework", url: "https://www.rfc-editor.org/rfc/rfc6749.html" }
  - { title: "RFC 7636: Proof Key for Code Exchange (PKCE)", url: "https://www.rfc-editor.org/rfc/rfc7636.html" }
  - { title: "OpenID Connect Core 1.0 (ID token validation 3.1.3.7, claim stability 5.7)", url: "https://openid.net/specs/openid-connect-core-1_0.html" }
  - { title: "RFC 8725: JSON Web Token Best Current Practices", url: "https://www.rfc-editor.org/rfc/rfc8725.html" }
  - { title: OWASP OAuth 2.0 Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/OAuth2_Cheat_Sheet.html" }
  - { title: OWASP Session Management Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html" }
  - { title: OWASP Unvalidated Redirects and Forwards Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html" }
  - { title: OWASP Cross-Site Request Forgery Prevention Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html" }
  - { title: "Google: OpenID Connect (ID token validation, sub vs email)", url: "https://developers.google.com/identity/openid-connect/openid-connect" }
  - { title: "GitHub: Authorizing OAuth apps (state, PKCE, redirect URLs)", url: "https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps" }
  - { title: "GitHub: Scopes for OAuth apps", url: "https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps" }
  - { title: "GitHub REST: List email addresses for the authenticated user", url: "https://docs.github.com/en/rest/users/emails" }
  - { title: "Discord: OAuth2", url: "https://docs.discord.com/developers/topics/oauth2" }
  - { title: "Discord: User resource (verified field)", url: "https://docs.discord.com/developers/resources/user" }
  - { title: "Express: Migrating to Express 5", url: "https://expressjs.com/en/guide/migrating-5.html" }
  - { title: "express-session", url: "https://expressjs.com/en/resources/middleware/session.html" }
  - { title: "openid-client API reference", url: "https://github.com/panva/openid-client/blob/main/docs/README.md" }
  - { title: "openid-client: enableNonRepudiationChecks (signature checks are optional over TLS)", url: "https://github.com/panva/openid-client/blob/main/docs/functions/enableNonRepudiationChecks.md" }
  - { title: "Passport changelog (0.6.0 session regeneration)", url: "https://github.com/jaredhanson/passport/blob/master/CHANGELOG.md" }
  - { title: "passport-oauth2 strategy source (state, pkce, callbackURL)", url: "https://github.com/jaredhanson/passport-oauth2/blob/master/lib/strategy.js" }
  - { title: "MDN: Set-Cookie (SameSite, __Host- prefix)", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie" }
  - { title: "Public Suffix List", url: "https://publicsuffix.org/list/public_suffix_list.dat" }
  - { title: "WebKit: Full third-party cookie blocking (Safari 13.1)", url: "https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/" }
  - { title: "Better Auth: account linking", url: "https://www.better-auth.com/docs/concepts/users-accounts" }
  - { title: "Arctic deprecation announcement (July 2026)", url: "https://pilcrowonpaper.com/blog/18" }
---

## Why this approach

A maintained client library gets the state, PKCE, nonce and ID-token checks right; hand-written flows often skip them. Keeping the flow state and the login in a server-side session means tokens never travel in URLs or sit in JavaScript-readable storage, and a ban takes effect on the next request. Pick a self-hosted framework for a new app that also wants email sign-in and linking out of the box, a managed provider when SSO or MFA must ship soon, and short-lived bearer tokens only for native clients.

## Lenses

### Security

```ts
app.get('/auth/google/callback', async (req, res) => {
  const flow = req.session.oauth; // { state, verifier, nonce, intent, userId, returnTo }
  delete req.session.oauth; // single use
  if (!flow) return res.redirect(`${FRONTEND}/login?error=expired`);
  if (flow.intent === 'link' && req.session.userId !== flow.userId) throw new Error('link mismatch');
  const current = new URL(req.originalUrl, API_ORIGIN); // not the Host header
  const tokens = await client.authorizationCodeGrant(google, current, {
    pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce,
  });
  const c = tokens.claims()!; // iss, aud, exp and nonce already checked
  const user = await upsertIdentity('google', c.sub, c.email_verified ? c.email : null, flow);
  await regenerateSession(req); // new session id, then store only the user id
  req.session.userId = user.id;
  res.redirect(safeReturnTo(flow.returnTo));
});
```

The start route creates the values with `randomState()`, `randomPKCECodeVerifier()` and `randomNonce()`. GitHub and Discord are OAuth only: call GitHub's `/user` and `/user/emails` (use an address with `primary` and `verified`) or Discord's `/users/@me` (`verified`). If you must issue JWTs, pin `algorithms`, check `iss` and `aud`, keep them under 15 minutes, put only the user id inside, and compare a `token_version` column so bans apply.

### Performance & latency

Run discovery once at startup and reuse the configuration. A login costs one token call plus, for GitHub or Discord, one or two API calls; never retry the code exchange, because codes are single-use. Load the session with one indexed lookup per request from Postgres or Redis. Rate-limit the start and callback routes per IP.

### UX flows

Start sign-in with a top-level navigation to the API (a link or `window.location`), not `fetch`: the provider's page cannot load in an XHR. If the frontend is on another site, serve the API from a subdomain of the frontend's domain or proxy `/api` through it; a cross-site cookie needs SameSite=None and Safari blocks it anyway. The frontend passes a relative `returnTo`; the callback accepts it only when `new URL(value, FRONTEND).origin === FRONTEND`. When a provider email matches an existing account, ask the user to sign in the usual way and link from settings rather than merging silently. In settings, list linked providers, allow adding one, and block removing the last sign-in method. Show "Sign-in was cancelled" for `access_denied`.

### Data model

Keep `users` (id, case-insensitive nullable email, email_verified_at, status, role, token_version) and `user_identities` (user_id, provider, provider_user_id, email_at_link, created_at) with UNIQUE (provider, provider_user_id) and an index on user_id. For OIDC, store `iss` and `sub`; for GitHub, the numeric id. Upsert on the unique key in a transaction so a double-submitted callback cannot create two users. Store provider refresh tokens only if you call the provider's API, encrypted, with their scopes. On a ban, delete the user's sessions or bump `token_version`.

### Cost

Provider sign-in is free; the cost is session storage and a few provider calls per login. Managed providers bill per monthly active user, so price them at your expected scale before choosing.

## Common mistakes

- Using a fixed string, a value the client sent, or an org slug as `state`; app data belongs in the server-side flow record.
- Signing a link `state` (JWT or HMAC) without tying it to the browser's session, so a victim can finish an attacker's link and attach their identity to the attacker's account.
- Redirecting to the frontend with `?token=` and keeping a 7-day token in localStorage.
- Enforcing bans only with a frontend redirect while the API still accepts the old token.
- Calling JWT verify without pinning the algorithm, or putting email and name in the payload, which anyone holding the token can read.
- A "link mode" that needs a different callback URL than the registered one, so linking never works; keep one callback and carry the intent in the flow state.
- Assuming two hosts on a shared hosting suffix (two `*.vercel.app` or `*.onrender.com` apps) are same-site: these suffixes are on the Public Suffix List, so the API cookie is third-party and Safari blocks it.
- Creating a second account when a returning user picks another provider, instead of offering to link.

## Notes for reviewers

- Arctic is not listed: its author deprecated it in July 2026. passport (0.7.0, 2023) and passport-oauth2 (1.8.0, 2024) release rarely; openid-client shipped 6.9.1 in November 2026. Confirm all are still maintained.
- Discord documents S256 PKCE for the code exchange, but the reviewed page did not show the `code_challenge` request parameter; confirm. Discord's OpenID Connect support was not checked.
- Using openid-client with GitHub (no discovery document; a manual `Configuration`) was not tested.
- passport-oauth2's `state`, `pkce` and per-call `callbackURL` behaviour is confirmed from its source, not from passportjs.org.
- The 10-second exchange timeout and the 15-minute JWT lifetime are judgment calls, not sourced limits.
- Version `docs` links rely on allowlist entries for expressjs.com, passportjs.org and github.com/panva/openid-client; confirm they are the projects' official docs.
