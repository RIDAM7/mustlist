---
id: multi-tenancy/express-postgres
title: Tenant data isolation for a B2B SaaS on Express + Postgres
topic: multi-tenancy
stack: [express, postgres, drizzle, typescript]
summary: >-
  Put tenant_id NOT NULL on every tenant-owned table, child tables too, with
  composite (tenant_id, id) foreign keys. Take the tenant only from the verified
  session, re-check membership on every request, answer every refusal with the
  same 404, and back app filters with forced Postgres RLS.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [saas, b2b-saas, web-app, public-api]
  not_for: [single-tenant-apps, consumer-apps-without-shared-workspaces]
related:
  - roles-permissions/express-postgres
  - auth/nextjs-postgres
  - oauth-login/express
  - db-migrations/node-postgres
  - document-numbering/express-postgres

checklist:
  - id: tenant-column
    lens: data
    level: must
    text: Give every tenant-owned table, child tables included (invoice lines, return lines), a `tenant_id uuid NOT NULL` column with a foreign key to `tenants`.
    why: A child table without its own tenant_id is safe only while every caller remembers to check the parent first.
  - id: composite-fks
    lens: data
    level: must
    text: Reference tenant-owned parents with composite foreign keys, (tenant_id, parent_id) to the parent's UNIQUE (tenant_id, id), so the database rejects links to another tenant's rows.
    why: Postgres runs foreign-key checks outside RLS, so a single-column key can point at any tenant's row.
  - id: per-tenant-unique
    lens: data
    level: must
    text: Scope business uniqueness to the tenant, for example UNIQUE (tenant_id, bill_no), never a global unique on values tenants choose or number themselves.
    why: A global unique blocks other tenants, and its conflict error reveals that the value exists elsewhere.
  - id: tenant-first-indexes
    lens: performance
    level: must
    text: Lead every primary key and index on a tenant table with tenant_id, for example (tenant_id, created_at) for lists.
    why: Postgres B-tree indexes are most efficient with equality conditions on their leading columns.
  - id: tenant-from-session
    lens: security
    level: must
    text: Take the tenant only from the verified session or token; ignore tenant ids in bodies, query strings and custom headers, and build inserts from an allowlist of fields.
    why: OWASP treats client-supplied tenant identifiers as selectors only, never as proof of access.
  - id: membership-per-request
    lens: security
    level: must
    text: Re-read the user's membership on every request, and resolve a URL slug or subdomain only through that membership (or require it to equal the session's tenant).
    why: Removing a member then takes effect on their next request, not when a token expires.
  - id: uniform-404
    lens: security
    level: must
    text: Answer an unknown tenant, a non-member, a removed member and another tenant's record id with the same 404 status and body.
    why: RFC 9110 lets a server hide that a resource exists; different answers let outsiders enumerate tenants and ids.
  - id: repo-tenant-first
    lens: security
    level: must
    text: Make every repository function take tenantId as its first argument and filter by it in every SELECT, UPDATE and DELETE, child tables included.
  - id: forced-rls
    lens: security
    level: should
    text: Enable and FORCE row-level security on every tenant table with a tenant_id policy, and serve requests with a role that owns no tables and lacks BYPASSRLS.
    why: Superusers and BYPASSRLS roles always skip RLS, and table owners skip it unless it is forced.
  - id: tenant-per-transaction
    lens: security
    level: must
    text: "Set the tenant per transaction with `set_config('app.tenant_id', $1, true)` on the same client as the queries; never a session-level SET on pooled connections."
    why: A session SET stays on the pooled connection, so the next request that borrows it inherits the last tenant.
  - id: join-by-invite
    lens: security
    level: must
    text: Add users to an existing tenant only through an expiring, single-use invite sent to their verified email; signing in with a tenant's slug never grants membership.
  - id: cors-allowlist
    lens: security
    level: must
    text: Allow credentialed CORS only from an exact list of your own origins; never reflect the request Origin or allow `null`.
    why: The OWASP CORS cheat sheet warns that a reflected Origin with credentials lets any site read authenticated responses.
  - id: tenant-in-side-channels
    lens: data
    level: should
    text: Put the tenant id in every cache key, job payload, file storage path and audit event, and re-check tenant access where the job or cache read runs.
    why: OWASP notes that a shared queue is not a tenant-isolation boundary.
  - id: isolation-suite-ci
    lens: security
    level: must
    text: Run the two-tenant isolation suite in CI on every pull request, and fail the build when a new table lacks tenant_id or its policy.

decisions:
  - id: isolation-model
    question: How strictly must tenant data be separated?
    options:
      - { id: shared-ok, label: "Shared tables are acceptable (most B2B SaaS)", points_to: shared-tables-rls }
      - { id: schema-needed, label: "Separate schemas, for per-tenant restores or custom tables", points_to: schema-per-tenant }
      - { id: database-needed, label: "Contracts require a separate database, region or key per tenant", points_to: database-per-tenant }
    default: shared-ok
  - id: rls-backstop
    question: Should Postgres enforce isolation too, or only the application code?
    options:
      - { id: app-and-rls, label: "App filters plus forced RLS as a backstop", points_to: shared-tables-rls }
      - { id: app-only, label: "App filters only (your only database role is a superuser or has BYPASSRLS)", points_to: shared-tables-app }
    default: app-and-rls
  - id: tenant-addressing
    question: How does a request say which tenant it is for?
    options:
      - { id: path-slug, label: "A path slug, such as /t/acme/invoices" }
      - { id: subdomain, label: "A subdomain, such as acme.example.com" }
      - { id: session-tenant, label: "An active tenant stored in the session or token" }
  - id: multi-membership
    question: Can one user belong to several tenants?
    options:
      - { id: many-tenants, label: "Yes: a memberships table and a tenant switcher" }
      - { id: one-tenant, label: "No: each user belongs to exactly one tenant" }
    default: many-tenants
  - id: cross-tenant-response
    question: What should a request for another tenant's data return?
    options:
      - { id: same-404, label: "The same 404 as a missing record" }
      - { id: plain-403, label: "403, only where existence is not sensitive" }
    default: same-404

options:
  - id: shared-tables-rls
    name: Shared tables with tenant_id, app scoping and forced Postgres RLS
    best_fit_when:
      - Many small and mid-size tenants on one schema and one migration path
      - You can serve requests with a role that is not a superuser and lacks BYPASSRLS
    avoid_when:
      - A contract requires physical separation or per-tenant encryption keys
    tradeoffs:
      - Every request-scoped query runs inside a transaction that sets the tenant
      - Per-tenant restore means filtering rows by tenant_id
      - Tenants share capacity, so one heavy tenant can slow others
  - id: shared-tables-app
    name: Shared tables with application-level scoping only
    best_fit_when:
      - Prototypes, or hosting where your only database role is a superuser or has BYPASSRLS
    avoid_when:
      - Paying tenants' data on Postgres, where RLS costs little
    tradeoffs:
      - One missing filter leaks another tenant's data; isolation rests on review and tests
  - id: schema-per-tenant
    name: Schema per tenant
    best_fit_when:
      - Tens to low hundreds of tenants that need per-tenant restore, export or custom tables
    avoid_when:
      - Thousands of self-serve tenants
    tradeoffs:
      - Each migration runs once per schema, and the catalog grows with every tenant
      - search_path must be set per transaction, with the same pooling risks
  - id: database-per-tenant
    name: Database per tenant
    examples: [Neon project per tenant, Amazon RDS, Supabase]
    best_fit_when:
      - Few large tenants whose contracts require separate databases, regions or keys
    avoid_when:
      - Self-serve sign-ups with many small tenants
    tradeoffs:
      - Cost, connection pools, backups and monitoring multiply per tenant
      - A routing layer must map each tenant to its connection
recommended: shared-tables-rls

versions:
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Nested routers don't see a parent's `:tenantSlug` unless created with `Router({ mergeParams: true })`, and `router.param` callbacks are not inherited by mounted routers."
      - "Express 5 sends errors thrown in async middleware to the error handler, so a tenant guard can throw a 404; on 4.x call `next(err)`."
    docs: https://expressjs.com/en/5x/api/express/
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "Run BEGIN, `set_config` and every query on one client from `pool.connect()` and release it in `finally`; `pool.query` must not be used for transactions."
      - "`SET` takes no `$1` parameter (only SELECT, INSERT, UPDATE, DELETE, MERGE and VALUES can be prepared); `set_config(name, $1, true)` can."
    docs: https://node-postgres.com/features/transactions
  - package: drizzle-orm
    range: ">=0.36.0 <1.0.0"
    notes:
      - "`db.transaction()` on a pg Pool runs the callback on one checked-out client: use `tx` throughout, because a `db` call inside it runs on another connection without the tenant setting."
      - "Declare policies with `pgPolicy` and `.enableRLS()` (v1: `pgTable.withRLS`); the RLS docs show no FORCE option, so add FORCE ROW LEVEL SECURITY in a custom SQL migration."
    docs: https://orm.drizzle.team/docs/rls
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "Superusers and BYPASSRLS roles always bypass RLS; table owners do unless FORCE ROW LEVEL SECURITY is set. A table with RLS and no policy denies everything."
      - "Unique, primary-key and foreign-key checks always bypass RLS."
      - "Views apply the view owner's policies unless created `WITH (security_invoker = true)`."
    docs: https://www.postgresql.org/docs/current/ddl-rowsecurity.html

verify:
  - id: cross-tenant-attack
    lens: security
    type: integration
    check: Signed in as tenant A, calling every route with tenant B's slug, B's record ids in the path and B's ids in the body returns only 400, 401, 403 or 404, and a snapshot of B's rows is identical before and after.
  - id: uniform-refusal
    lens: security
    type: integration
    check: An unknown slug, a tenant the user doesn't belong to, and another tenant's record id return byte-identical 404 responses.
  - id: revocation-immediate
    lens: security
    type: integration
    check: After a member is removed, their next request with the same session gets the 404, with no logout needed.
  - id: client-tenant-ignored
    lens: security
    type: integration
    check: A request with tenant B's id in the body, the query string or an X-Tenant-Id header still reads and writes only tenant A's rows.
  - id: rls-fails-closed
    lens: security
    type: integration
    check: Querying a tenant table as the app role with no tenant set returns an error or zero rows; with tenant A set it returns only A's rows, and inserting a row for tenant B fails.
  - id: role-cannot-bypass
    lens: security
    type: scan
    check: The request role is not a superuser, has no BYPASSRLS and owns no tables, and every table with tenant_id has RLS enabled and forced and a policy (pg_roles, pg_class, pg_policies).
  - id: pooled-connection-clean
    lens: security
    type: integration
    check: With a pool of one connection, a request for tenant A followed by a query that sets no tenant sees no tenant A rows.
  - id: composite-fk-blocks
    lens: data
    type: integration
    check: Inserting an invoice line for tenant A that references tenant B's invoice fails with a foreign-key violation.
  - id: tenant-columns-indexed
    lens: data
    type: scan
    check: Every table except the global ones (tenants, users, memberships, sessions) has tenant_id NOT NULL and a primary key or index that starts with tenant_id.
  - id: slug-login-no-join
    lens: security
    type: integration
    check: Signing in or signing up with an existing tenant's slug and no invite creates no membership and grants no access to that tenant.
  - id: cors-unlisted-origin
    lens: security
    type: integration
    check: A request from an origin not on the list gets no Access-Control-Allow-Origin header, and `Origin` null is refused.

sources:
  - { title: OWASP Multi-Tenant Application Security Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html" }
  - { title: OWASP Authorization Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html" }
  - { title: OWASP Insecure Direct Object Reference Prevention Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html" }
  - { title: OWASP CORS Security Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/CORS_Security_Cheat_Sheet.html" }
  - { title: OWASP Mass Assignment Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html" }
  - { title: "OWASP ASVS 5.0, V8 Authorization (8.4.1 cross-tenant controls)", url: "https://github.com/OWASP/ASVS/blob/master/5.0/en/0x17-V8-Authorization.md" }
  - { title: "RFC 9110, Section 15.5.4: 403 Forbidden (hiding existence with 404)", url: "https://www.rfc-editor.org/rfc/rfc9110#section-15.5.4" }
  - { title: PostgreSQL Row Security Policies, url: "https://www.postgresql.org/docs/current/ddl-rowsecurity.html" }
  - { title: PostgreSQL CREATE POLICY, url: "https://www.postgresql.org/docs/current/sql-createpolicy.html" }
  - { title: "PostgreSQL Configuration Settings Functions (set_config, current_setting)", url: "https://www.postgresql.org/docs/current/functions-admin.html" }
  - { title: PostgreSQL SET (SET LOCAL), url: "https://www.postgresql.org/docs/current/sql-set.html" }
  - { title: PostgreSQL PREPARE (statements that take parameters), url: "https://www.postgresql.org/docs/current/sql-prepare.html" }
  - { title: PostgreSQL Constraints (foreign keys), url: "https://www.postgresql.org/docs/current/ddl-constraints.html" }
  - { title: PostgreSQL Multicolumn Indexes, url: "https://www.postgresql.org/docs/current/indexes-multicolumn.html" }
  - { title: PostgreSQL CREATE VIEW (security_invoker), url: "https://www.postgresql.org/docs/current/sql-createview.html" }
  - { title: node-postgres Transactions, url: "https://node-postgres.com/features/transactions" }
  - { title: Drizzle ORM Row-Level Security, url: "https://orm.drizzle.team/docs/rls" }
  - { title: Drizzle ORM Indexes and Constraints, url: "https://orm.drizzle.team/docs/indexes-constraints" }
  - { title: Express 5 Router options (mergeParams), url: "https://expressjs.com/en/5x/api/express/" }
  - { title: Express 5 router.param, url: "https://expressjs.com/en/5x/api/router/" }
  - { title: Migrating to Express 5, url: "https://expressjs.com/en/guide/migrating-5.html" }
  - { title: Express cors middleware, url: "https://expressjs.com/en/resources/middleware/cors.html" }
  - { title: PgBouncer features (SET in transaction pooling), url: "https://www.pgbouncer.org/features.html" }
---

## Why this approach

Shared tables with a `tenant_id` column are the cheapest model to run and migrate, and the usual choice for B2B SaaS. Their weakness is that one missing filter leaks another customer's data, so isolation gets layers: the tenant comes only from the verified session, repository functions take the tenant first and filter every query, and forced Postgres row-level security returns nothing when code forgets. Composite foreign keys stop rows linking across tenants, which RLS cannot do. Choose a schema or database per tenant only when contracts demand physical separation or per-tenant restores, and budget for the extra migrations and cost.

## Lenses

### Security

Treat the tenant like the user id: it comes from the session, or from a membership the session's user holds, never from the body, the query string or an `X-Tenant-Id` header. A path slug or subdomain only selects among the user's memberships; resolve it with one lookup that also proves membership, then answer every failure the same way. Joining is its own flow: creating a tenant makes you its owner, and joining an existing one needs an invite bound to a verified email.

RLS is a backstop for the query you forgot, and only for roles it applies to. Run migrations as the table owner and requests as a separate role without BYPASSRLS; if migrations ran as the provider's default role, that role owns the tables. Keep admin or support tools that need cross-tenant reads on a separate, audited connection, never on ordinary request paths.

### Performance & latency

Resolve session, membership and role in one indexed query per request. Each request's queries then run in one short transaction that sets the tenant:

```ts
export function withTenant<T>(tenantId: string, work: (tx: Tx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return work(tx); // tx only: db.* would use another pooled connection
  });
}

export const findInvoice = (tenantId: string, id: string, tx: Tx) =>
  tx.select().from(invoices).where(and(eq(invoices.tenantId, tenantId), eq(invoices.id, id)));
```

That costs one extra round trip. Keep external API calls outside the transaction, and check query plans with EXPLAIN as the app role, because Postgres adds policy conditions to every query.

### UX flows

Users in several tenants need a tenant switcher that remembers the last one; put the slug in URLs so links and bookmarks open the right tenant. The shared 404 page should say "not found, or you don't have access" and link to the user's tenant list, without revealing which. Invite screens name the tenant, the inviter and the role; an expired or used invite explains how to ask for a new one. When a member is removed, their next request lands on that 404 page instead of showing stale data.

### Data model

```sql
CREATE TABLE invoice_lines (
  tenant_id  uuid NOT NULL REFERENCES tenants (id),
  id         uuid NOT NULL DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, id),
  -- invoices has UNIQUE (tenant_id, id), so a line can't point at another tenant's invoice
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX ON invoice_lines (tenant_id, invoice_id);
ALTER TABLE invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoice_lines
  USING (tenant_id = current_setting('app.tenant_id')::uuid);
```

A policy with only `USING` also checks inserted and updated rows, so a write into another tenant fails. With no tenant set, `current_setting` raises an error, which fails closed. Tenants, users, memberships and sessions are read before the tenant is known, so classify them as global and keep them out of the tenant policy. Plan offboarding as export and delete by tenant_id.

### Cost

Shared tables cost one database however many tenants sign up, and RLS adds little next to the indexes you need anyway. Schema per tenant multiplies migration time and catalog size by tenant count; database per tenant multiplies instances, connection pools, backups and monitoring, which managed providers bill per database or compute unit. The isolation suite adds CI minutes that grow with your routes, far less than a cross-tenant leak, which in B2B means notifying the customer and often losing them.

## Common mistakes

- Checking the tenant on a parent invoice, then updating or deleting its lines by id alone.
- Testing isolation on read routes only; exports, bulk updates, search and reports are where filters go missing.
- An isolation test that checks only status codes, missing a request that answered 404 but still wrote.
- Views or SECURITY DEFINER functions over tenant tables: they run with the owner's rights, so an owner that bypasses RLS bypasses it for every caller.
- Treating random UUIDs as access control; OWASP calls them defense in depth only.
- Returning raw database errors, whose detail can echo another tenant's values.
- Search indexes, analytics copies or exports built across all tenants and filtered only in the UI.

## Notes for reviewers

- Drizzle's RLS docs do not mention FORCE ROW LEVEL SECURITY; whether drizzle-kit can emit it was not checked, so the card says to add it in a custom migration.
- `.enableRLS()` (0.36+) and its v1 replacement `pgTable.withRLS` come from the 0.36.0 release notes and the current (v1) docs; v1 was still a release candidate on npm (latest 0.45.4).
- The claim that `db.transaction()` uses one pooled client comes from drizzle-orm 0.45.2 source (`node-postgres/session.ts`), not from the docs.
- After a transaction-local `set_config` ends, `current_setting` on that session may return an empty string instead of raising an error; either way the `::uuid` cast fails closed. Not in the docs; confirm on the target Postgres version.
- expressjs.com is not on the official docs allowlist (homepage https://expressjs.com).
