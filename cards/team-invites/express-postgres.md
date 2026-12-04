---
id: team-invites/express-postgres
title: Team invites for a multi-tenant SaaS on Express + Postgres
topic: team-invites
stack: [express, postgres, drizzle, typescript]
summary: >-
  Give each invite a 32-byte random token stored only as a SHA-256 hash, a
  7-day expiry, and the role and teams it grants. Accept in one transaction with
  a conditional update so each link works once, cap roles at what the inviter
  may grant, and never log links.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [saas, b2b-saas, internal-tool, dashboard]
  not_for: [single-user-apps, apps-with-open-sign-up-and-no-shared-workspaces]
related:
  - multi-tenancy/express-postgres
  - roles-permissions/express-postgres
  - plan-limits/express-postgres
  - auth/nextjs-postgres
  - transactional-email/nextjs-postgres
  - rate-limiting/nextjs-postgres

checklist:
  - id: hashed-token
    lens: security
    level: must
    text: Make each invite token 32 random bytes from `crypto.randomBytes`, store only its SHA-256 hash, and return the full link once, in the create or resend response.
    why: A plaintext token in the database or the invite list lets anyone who can read either accept the invite. OWASP says a fast hash suffices for random tokens.
  - id: expiry-revoke-rotate
    lens: security
    level: must
    text: Give every invite an `expires_at` (7 days by default), let admins revoke it, and make resend issue a new token so the old link stops working.
  - id: single-use-accept
    lens: data
    level: must
    text: "Accept in one transaction: claim the invite with `UPDATE ... WHERE token_hash = $1 AND status = 'pending' AND expires_at > now() RETURNING`, then create the user and memberships; no row means refuse."
    why: Marking the invite accepted after the transaction commits lets two requests join with one link.
  - id: one-pending-per-email
    lens: data
    level: must
    text: Allow one pending invite per tenant and email with a partial unique index WHERE status = 'pending', and mark that email's expired pending invites as expired before inserting a new one.
    why: Check-then-insert races, and an expired invite left 'pending' blocks re-inviting that person.
  - id: normalized-email
    lens: data
    level: must
    text: Trim and lowercase emails on write, and make users.email unique case-insensitively (a unique index on lower(email), citext or a case-insensitive collation).
  - id: grantable-roles-only
    lens: security
    level: must
    text: Let members invite only into roles and teams they may grant themselves, and hide invites for higher roles from them.
    why: Otherwise the invite permission becomes a way to create an admin.
  - id: bind-to-email
    lens: security
    level: must
    text: When a signed-in user accepts, require their verified email to equal the invite's email; otherwise refuse and offer to sign out, instead of joining the wrong account.
  - id: copied-link-not-proof
    lens: security
    level: should
    text: Record when the inviter was shown the link; accepting such an invite must not mark the new account's email verified, so verify that address separately.
    why: Otherwise an inviter can pre-create a 'verified' account for someone else's address and later accept invites sent to it (account pre-hijacking).
  - id: minimal-token-check
    lens: security
    level: must
    text: Make the public token check return only the tenant name, inviter name, role label and a masked email; never ids, permissions or other invites.
  - id: no-link-in-logs
    lens: security
    level: must
    text: Never log invite links or tokens, even when email sending is off, and set `Referrer-Policy` to `no-referrer` on the accept page.
    why: OWASP lists access tokens among data to keep out of logs, and asks for no-referrer on pages that carry a token in the URL.
  - id: safe-email-html
    lens: security
    level: must
    text: Escape inviter, team and tenant names in the email HTML, and build links from a configured base URL, never the request's Host header.
  - id: shared-rate-limits
    lens: security
    level: must
    text: Rate-limit invite creation per tenant, and token checks, accept and sign-in per IP, with counters in a store every instance shares (Postgres or Redis), not process memory.
  - id: email-best-effort
    lens: ux
    level: should
    text: Send the invite email after commit, best-effort behind a config switch, and tell the inviter whether it went out so they can copy the link instead.
  - id: conflicts-409
    lens: ux
    level: must
    text: Answer unique violations (SQLSTATE 23505) with 409 and a clear message such as "already a member" or "already invited, resend instead", never a 500.

decisions:
  - id: join-mode
    question: How do new people get into a tenant?
    options:
      - { id: invite-only, label: "Invite only: no sign-up without a valid invite", points_to: hashed-token-invites }
      - { id: verified-domain, label: "Anyone with a verified email on the tenant's verified domain joins as the lowest role", points_to: domain-join }
      - { id: invite-or-domain, label: "Both: invites, plus domain join for the verified domain" }
    default: invite-only
  - id: expiry-and-resend
    question: How long should an invite link stay valid?
    options:
      - { id: seven-days, label: "7 days; resend issues a new link" }
      - { id: two-days, label: "48 hours; resend issues a new link" }
      - { id: thirty-days, label: "30 days, for slow-moving customers; resend issues a new link" }
    default: seven-days
  - id: invite-grants
    question: What can an invite grant, and who may send one?
    options:
      - { id: grantable-roles, label: "Any role and teams the inviter may grant themselves" }
      - { id: member-only, label: "Always the default member role; admins promote later" }
      - { id: admins-any, label: "Only admins invite, into any role below owner" }
    default: grantable-roles
  - id: delivery
    question: How does the invitee get the link?
    options:
      - { id: email-and-copy, label: "Email, plus a copyable link shown once to the inviter" }
      - { id: email-only, label: "Email only; the inviter never sees the link" }
      - { id: copy-only, label: "Copyable link only; no email sending" }
    default: email-and-copy
  - id: email-match
    question: Must the accepting account's email match the invited address?
    options:
      - { id: must-match, label: "Yes: only an account with that verified email can accept" }
      - { id: any-account, label: "No: the link is a bearer pass for whoever signs in with it" }
    default: must-match

options:
  - id: hashed-token-invites
    name: Invites table with hashed single-use tokens, accepted in one transaction
    best_fit_when:
      - You own users, tenants and roles in Postgres and want invite-only sign-up
      - Invites carry a role and team memberships that the inviter is allowed to grant
    avoid_when:
      - Your auth library or provider already runs organizations and invitations for you
    tradeoffs:
      - You build resend, revoke, expiry and the accept page yourself
      - A lost link means a resend, because only the hash is stored
  - id: auth-library-invites
    name: Invitations from your auth library's organization feature
    examples: [Better Auth organization plugin]
    best_fit_when:
      - The library already manages your sessions, organizations and roles
    avoid_when:
      - You need team assignments, role limits or audit rules it doesn't enforce
    tradeoffs:
      - The link may carry the invitation id as the secret; check its expiry, email-match and verification settings
  - id: managed-provider-invites
    name: Organization invitations from a managed auth provider
    examples: [Clerk, WorkOS]
    best_fit_when:
      - You already use the provider and want hosted invite emails and accept pages
    avoid_when:
      - Users and memberships must live only in your database
    tradeoffs:
      - Memberships live at the provider; sync them to Postgres from verified webhooks
  - id: domain-join
    name: Join by verified email domain
    best_fit_when:
      - Company-wide workspaces where every verified address at the company's domain should get in
    avoid_when:
      - Shared or public mail domains, or customers with outside contractors
    tradeoffs:
      - Needs proof of domain ownership (for example a DNS TXT record) and verified user emails
      - Joiners get only the lowest role; anything more still needs an invite
recommended: hashed-token-invites

versions:
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Per-IP limits need `app.set('trust proxy', ...)` set to your proxy hops or addresses: by default `req.ip` is the proxy's address, and `true` trusts a client-sent X-Forwarded-For unless the proxy overwrites it."
      - "Express 5 sends errors from async handlers to the error handler; map SQLSTATE 23505 to 409 there instead of the default 500."
    docs: https://expressjs.com/en/guide/behind-proxies.html
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "A plain UNIQUE on email is case-sensitive. Store emails lowercased with a CHECK, or index lower(email); the citext docs suggest nondeterministic collations instead of citext."
      - "Index predicates may use only immutable functions, so `expires_at > now()` can't go in the partial index; expire stale pending rows in the insert's transaction instead."
      - "Under Read Committed, a second `UPDATE ... WHERE status = 'pending'` on the same row waits, re-checks its WHERE on the new version and updates nothing, so exactly one accept wins."
    docs: https://www.postgresql.org/docs/current/transaction-iso.html
  - package: drizzle-orm
    range: ">=0.44.0 <1.0.0"
    notes:
      - "Since 0.44.0 driver errors arrive wrapped in `DrizzleQueryError`: read the SQLSTATE from the wrapped driver error (`err.cause`), not `err.code`."
      - "Run the claim, user insert and membership inserts through `tx` in one `db.transaction()`; an empty `.returning()` array from the claim means used, revoked or expired."
    docs: https://orm.drizzle.team/docs/transactions

verify:
  - id: token-stored-hashed
    lens: security
    type: integration
    check: After creating an invite, the invites row holds only a 64-character hex hash, and the invite list API returns no token or link.
  - id: parallel-accept-once
    lens: data
    type: integration
    check: Two parallel accepts of one token create exactly one membership; the other request is refused and no second user row exists.
  - id: atomic-accept
    lens: data
    type: integration
    check: If a membership insert fails during accept, no user row is created and the invite is still pending.
  - id: expired-then-reinvite
    lens: data
    type: integration
    check: An expired invite is refused on accept, and inviting the same email again succeeds without manual cleanup.
  - id: resend-rotates
    lens: security
    type: integration
    check: After a resend, the old link is refused and the new link works.
  - id: case-insensitive-duplicate
    lens: data
    type: integration
    check: Concurrent invites for Ann@Example.com and ann@example.com to one tenant leave one pending invite; the other request gets 409, not 500.
  - id: no-role-escalation
    lens: security
    type: integration
    check: A member who cannot grant the admin role gets 403 when inviting someone as admin, and admin invites are missing from their invite list.
  - id: wrong-account-refused
    lens: security
    type: integration
    check: Signed in as b@example.com, accepting an invite sent to a@example.com is refused and creates no membership.
  - id: shown-link-not-verified
    lens: security
    type: integration
    check: Accepting an invite whose link was shown to the inviter creates an account whose email is still unverified.
  - id: email-html-escaped
    lens: security
    type: unit
    check: An inviter whose name contains HTML markup produces an email whose HTML shows that markup as escaped text.
  - id: link-not-logged
    lens: security
    type: integration
    check: With email sending switched off, creating, resending and accepting invites writes no token or invite link to application logs.
  - id: limits-across-instances
    lens: security
    type: integration
    check: Accept attempts alternated between two app instances hit 429 at the same total as attempts against one instance.

sources:
  - { title: "OWASP Forgot Password Cheat Sheet (URL tokens, no-referrer, Host header)", url: "https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html" }
  - { title: "OWASP Session Management Cheat Sheet (token entropy, hashed verifiers)", url: "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html" }
  - { title: OWASP Logging Cheat Sheet (data to exclude), url: "https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html" }
  - { title: OWASP Cross Site Scripting Prevention Cheat Sheet (output encoding), url: "https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html" }
  - { title: OWASP Authorization Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html" }
  - { title: "Pre-hijacked accounts: An Empirical Study of Security Failures in User Account Creation on the Web (USENIX Security 2022)", url: "https://www.usenix.org/conference/usenixsecurity22/presentation/sudhodanan" }
  - { title: "RFC 9110, Section 15.5.10: 409 Conflict", url: "https://www.rfc-editor.org/rfc/rfc9110#section-15.5.10" }
  - { title: PostgreSQL Transaction Isolation (Read Committed updates), url: "https://www.postgresql.org/docs/current/transaction-iso.html" }
  - { title: PostgreSQL Partial Indexes, url: "https://www.postgresql.org/docs/current/indexes-partial.html" }
  - { title: PostgreSQL CREATE INDEX (immutable predicates), url: "https://www.postgresql.org/docs/current/sql-createindex.html" }
  - { title: PostgreSQL citext (and nondeterministic collations), url: "https://www.postgresql.org/docs/current/citext.html" }
  - { title: PostgreSQL Error Codes (23505 unique_violation), url: "https://www.postgresql.org/docs/current/errcodes-appendix.html" }
  - { title: Node.js crypto.randomBytes, url: "https://nodejs.org/api/crypto.html#cryptorandombytessize-callback" }
  - { title: Express behind proxies (trust proxy), url: "https://expressjs.com/en/guide/behind-proxies.html" }
  - { title: express-rate-limit data stores (memory store is per instance), url: "https://express-rate-limit.mintlify.app/reference/stores" }
  - { title: Drizzle ORM Transactions, url: "https://orm.drizzle.team/docs/transactions" }
  - { title: drizzle-orm 0.44.0 release notes (DrizzleQueryError), url: "https://github.com/drizzle-team/drizzle-orm/releases/tag/0.44.0" }
  - { title: Better Auth organization plugin (invitations), url: "https://better-auth.com/docs/plugins/organization" }
---

## Why this approach

An invite link is a bearer credential: whoever holds it joins a tenant with a role. So treat it like a password-reset token: long and random, stored only as a hash, expiring, revocable and single-use, with the claim made by a conditional update inside the same transaction that creates the user and memberships. Roles on the invite are capped at what the inviter may grant, which keeps invites from becoming an escalation path. Use your auth library's or provider's invitations when it already owns organizations, and domain join only for verified company domains.

## Lenses

### Security

```ts
import { createHash, randomBytes } from 'node:crypto';

export function newInviteToken() {
  const raw = randomBytes(32).toString('base64url'); // 256 bits; only ever in the link
  return { raw, hash: createHash('sha256').update(raw).digest('hex') }; // store hash
}
```

Look invites up by `token_hash`, never by the raw token. On the accept page, read the token, then remove it from the address bar so analytics, error trackers and shared screenshots don't capture it. Load the invite's role and teams from the row, not the request body. If email goes through an outbox, the raw link sits in that row: clear it once sent.

### Performance & latency

A unique index on `token_hash` makes every token check one index lookup. Accept is one short transaction of a few statements; send email after commit, because an SMTP or API call inside the transaction holds row locks for its whole duration. Expire stale invites when creating a new one for the same email, plus a daily job that marks the rest, so lists stay small.

### UX flows

The accept page names the tenant, the inviter and the role. A new person sets their name and password, and the account takes the invited email (shown masked, such as a***@example.com); an existing user signs in, then confirms. A mismatched account sees who is signed in and a sign-out button. Expired, revoked and used links each explain what happened and who to ask. The inviter's list shows pending, expired and accepted invites with resend and revoke.

### Data model

```sql
CREATE TABLE invites (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  email       text NOT NULL CHECK (email = lower(btrim(email))),
  role_id     uuid NOT NULL,
  token_hash  text NOT NULL UNIQUE,
  status      text NOT NULL DEFAULT 'pending'
              CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by  uuid NOT NULL REFERENCES users (id),
  expires_at  timestamptz NOT NULL,
  accepted_at timestamptz
);
CREATE UNIQUE INDEX one_pending_invite ON invites (tenant_id, email)
  WHERE status = 'pending';
```

Keep teams in `invite_teams (invite_id, team_id)` and reference roles with a composite (tenant_id, role_id) key. Keep accepted and revoked rows as history.

### Cost

Invite emails are cheap, but an invite form that mails any address is a spam channel that can get your sending domain blocklisted: cap invites per tenant per day, lower on free plans. If you bill per seat, count pending invites against the seat cap.

## Common mistakes

- Signing an existing user in from the invite token alone; the link proves nothing about who is holding it.
- Accepting on a GET request, or a POST without CSRF protection, so another site can join a signed-in victim to an attacker's tenant.
- Taking role or team ids from the create request without checking they belong to the inviting tenant.
- Deleting accepted or revoked invites, losing the record of who invited whom with which role.
- Leaving pending invites active after the inviter is removed or loses the right to grant those roles.
- Rate-limiting accept but not resend, so one invite can flood its recipient's inbox.

## Notes for reviewers

- "A fast hash suffices for random tokens" comes from the OWASP Session Management Cheat Sheet, which says it about random session verifiers; the Forgot Password Cheat Sheet only says to store tokens "in a secure manner".
- The 7-day default comes from the maintainer's apps; Better Auth defaults to 48 hours. No standard sets an invite lifetime.
- The `err.cause` location of the driver error is from community answers; the 0.44.0 release notes say only that `DrizzleQueryError` wraps driver errors.
- The pre-hijacking item is reasoning applied to invites from the cited paper, which studies sign-up flows, not invites specifically.
