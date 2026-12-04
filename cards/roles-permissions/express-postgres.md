---
id: roles-permissions/express-postgres
title: Roles and permissions (RBAC) for an Express + Postgres app
topic: roles-permissions
stack: [express, postgres, drizzle, typescript]
summary: >-
  Keep a permission catalogue in code and per-tenant roles in Postgres. Read
  the user's role and permissions from the database on every request, guard
  each route with requirePermission and each record by ownership, refuse
  grants beyond the granter's own, and audit every change.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [saas, b2b-saas, web-app, internal-tool, dashboard]
  not_for: [single-user-apps, apps-where-every-user-has-the-same-rights]
related:
  - multi-tenancy/express-postgres
  - auth/nextjs-postgres
  - oauth-login/express
  - db-migrations/node-postgres

checklist:
  - id: permission-catalogue
    lens: data
    level: must
    text: Define every permission as a constant in code (`invoice.cancel`, `team.manage`), grouped by feature, and reject role grants whose key is not in the catalogue.
  - id: guard-every-route
    lens: security
    level: must
    text: Guard every non-public route on the server with `requirePermission(...)` registered before its handler, and deny by default when no rule matches.
    why: OWASP Authorization Cheat Sheet - deny by default and validate permissions on every request.
  - id: authority-from-db
    lens: security
    level: must
    text: Read role and permissions from the database on every request, keyed by an opaque session token stored as a SHA-256 hash; never trust a role claim in a long-lived token.
    why: ASVS 5.0 (8.3.2) wants authorization changes applied immediately; a 7-day token keeps a demoted user's power for 7 days.
  - id: object-scope
    lens: security
    level: must
    text: After the permission check, load records by tenant and id plus any owner, branch or assignment rule in the same query, and answer a miss with 404.
    why: A route check alone lets anyone holding `invoice.read` read any invoice by guessing ids (IDOR).
  - id: no-escalation
    lens: security
    level: must
    text: Refuse to create, edit or assign a role that includes a permission the actor does not hold, and let only owners grant the owner role.
    why: Otherwise `team.manage` means every permission - create an all-powerful role, then assign it to yourself.
  - id: last-owner-lock
    lens: data
    level: must
    text: Demote, remove or disable members in a transaction that first locks the tenant's owner role row (FOR UPDATE), then refuses any change that leaves no active owner.
    why: Count-then-update without a lock lets two owners demote each other at once, leaving none.
  - id: fixed-system-roles
    lens: data
    level: should
    text: Allow one owner role per tenant with a partial unique index, and refuse edits and deletes of system roles.
  - id: end-sessions
    lens: security
    level: must
    text: Delete a user's sessions when they are disabled, removed from the tenant or their password is reset.
  - id: one-resolver
    lens: security
    level: should
    text: Resolve role grants and per-user allow or deny overrides in one pure function that the guards, the UI permission list and the tests all call.
  - id: audit-trail
    lens: data
    level: must
    text: Write an append-only audit row for role and permission changes, role assignments, cancellations and deletes - actor, tenant, action, target, before, after and time.
    why: The OWASP Logging Cheat Sheet lists user administration and privilege changes among events to record.
  - id: ui-mirrors-server
    lens: ux
    level: must
    text: Drive buttons and menus from the permission list the server returns, and treat that only as UX; the server check decides.
    why: OWASP - never rely on client-side access control checks.
  - id: scope-opt-in
    lens: security
    level: should
    text: Make org-wide scope (all branches, every user's records) a separate permission that no role except the owner has by default.
  - id: hide-existence
    lens: security
    level: should
    text: Answer 404 instead of 403 when a resource's existence is itself sensitive; use 403 with the missing permission's name for features a member can see.
    why: RFC 9110 lets a server hide a forbidden resource's existence with 404.
  - id: one-authz-query
    lens: performance
    level: must
    text: Load session, user status, membership, role grants and overrides in one indexed query per request, and cache the result only for that request.

decisions:
  - id: role-model
    question: Do customers need to define their own roles?
    options:
      - { id: fixed-set, label: "No: a few fixed roles (owner, admin, member, viewer) are enough", points_to: fixed-roles }
      - { id: custom-roles, label: "Yes: each tenant creates and edits its own roles", points_to: db-roles }
  - id: permission-grain
    question: Should permissions name single actions or whole pages?
    options:
      - { id: per-action, label: "Per action (invoice.cancel, invoice.export), grouped by page in the UI" }
      - { id: per-page, label: "Per page (view or edit a whole screen)" }
    default: per-action
  - id: authority-source
    question: Where does each request get the user's role and permissions?
    options:
      - { id: db-each-request, label: "From the database on every request", points_to: db-roles }
      - { id: token-claims, label: "From token claims (needs short-lived tokens plus revocation or a version check)" }
    default: db-each-request
  - id: who-grants
    question: Who may change roles and assignments?
    options:
      - { id: holders-only, label: "Members with team.manage, limited to permissions they hold themselves" }
      - { id: owners-only, label: "Owners only" }
    default: holders-only
  - id: record-rules
    question: Do some users see only some records, such as their own or their branch's?
    options:
      - { id: roles-only, label: "No: roles plus tenant scoping decide everything" }
      - { id: ownership-rules, label: "Yes: owner, branch or assignment rules on top of roles", points_to: db-roles }
      - { id: sharing-graph, label: "Yes: per-record sharing with users, teams or folders", points_to: policy-service }
    default: roles-only

options:
  - id: db-roles
    name: Permission catalogue in code, per-tenant roles in Postgres
    best_fit_when:
      - Tenants define their own roles, and demotion must apply on the next request
      - Permissions map to actions on pages, with owner or branch rules on records
    avoid_when:
      - Per-record sharing between users and groups dominates the product
    tradeoffs:
      - One indexed authorization query per request
      - You build the role editor, the audit trail and the escalation rules
  - id: fixed-roles
    name: Fixed roles mapped to permissions in code
    best_fit_when:
      - A handful of roles that rarely change, in an early-stage product
    avoid_when:
      - Customers ask for custom roles
    tradeoffs:
      - Changing what a role may do needs a deploy
      - Still store each member's role in the database and read it per request
  - id: auth-library-orgs
    name: Organization roles from your auth library or provider
    examples: [Better Auth organization plugin, Clerk Organizations, WorkOS]
    best_fit_when:
      - You already use that library or provider and want invitations and owner, admin and member roles built in
    avoid_when:
      - You need audit or escalation rules it does not provide
    tradeoffs:
      - Cached sessions or claims can delay revocation; check its settings
  - id: policy-service
    name: Authorization service or policy engine
    examples: [OpenFGA, SpiceDB, Cerbos, Oso]
    best_fit_when:
      - Per-record sharing, nested teams or folders, or several services sharing one model
    avoid_when:
      - Role checks plus record scoping already cover the product
    tradeoffs:
      - Another system to run or pay for, kept in sync with Postgres
      - A network call per check unless cached
recommended: db-roles

versions:
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "Express 5 sends errors thrown in an async `requirePermission` to the error handler; on 4.x catch them and call `next(err)`."
      - "Middleware runs in registration order: a guard added with `router.use()` after a route never runs for that route."
      - "The default error handler sends `err.stack` unless NODE_ENV is production; register your own that returns a plain 403 or 404 body."
    docs: https://expressjs.com/en/guide/error-handling.html
  - package: postgresql
    range: ">=15.0.0"
    notes:
      - "`FOR UPDATE` can't be combined with `count(*)` or GROUP BY: lock one shared row (the tenant's owner role) first, then count in the same transaction."
      - "Read Committed (the default) gives each statement a new snapshot, so count-then-update races unless a row lock or SERIALIZABLE (retry on 40001) serializes it."
      - "A foreign key can't reference a partial unique index; keep a plain UNIQUE (tenant_id, id) on roles beside the one-owner index."
    docs: https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE
  - package: drizzle-orm
    range: ">=0.45.0 <1.0.0"
    notes:
      - "Inside `db.transaction()`, lock the owner role row with `.for('update')` on a `tx.select()`, and run every statement through `tx`."
      - "Alternatively pass `{ isolationLevel: 'serializable' }` to `db.transaction()` and retry the whole callback on SQLSTATE 40001."
    docs: https://orm.drizzle.team/docs/transactions
  - package: better-auth
    range: ">=1.7.0 <2.0.0"
    notes:
      - "Organization roles created at runtime need `dynamicAccessControl` (off by default). Role creation refuses permissions the creator lacks; the docs state no such check for changing a member's role."
      - "With `session.cookieCache`, a revoked session can stay active on other devices until `maxAge` expires."
    docs: https://better-auth.com/docs/plugins/organization

verify:
  - id: demotion-next-request
    lens: security
    type: integration
    check: After an owner removes `invoice.cancel` from a role, a member with that role gets 403 on their next request with the same session.
  - id: disable-ends-sessions
    lens: security
    type: integration
    check: Disabling a user, removing their membership or resetting their password makes every existing session of theirs get 401.
  - id: no-self-escalation
    lens: security
    type: integration
    check: A user with `team.manage` but not `invoice.delete` cannot create or edit a role to include `invoice.delete` or assign such a role to anyone, including themselves; the request gets 403 and no row changes.
  - id: concurrent-last-owner
    lens: data
    type: integration
    check: Two owners demoting each other in parallel transactions - exactly one succeeds, the other gets 409, and the tenant still has one active owner.
  - id: every-route-guarded
    lens: security
    type: unit
    check: A test walks the app's registered routes and fails for any route that has no permission guard and is not on the explicit public list.
  - id: record-scope-idor
    lens: security
    type: integration
    check: A member who may read only their branch's invoices gets 404 for another branch's invoice id, in the path and in a body that references it.
  - id: server-enforces
    lens: security
    type: integration
    check: Calling every endpoint a role lacks permission for directly, without the UI, returns 403 or 404 and changes no rows.
  - id: audit-rows-written
    lens: data
    type: integration
    check: Changing a role's permissions, assigning a role, cancelling a bill and deleting a record each write one audit row with actor, tenant, target, before and after; the app role cannot update or delete audit rows.
  - id: system-roles-locked
    lens: data
    type: integration
    check: Editing or deleting a system role, or creating a second owner role in a tenant, fails and leaves the roles table unchanged.
  - id: unknown-permission
    lens: data
    type: unit
    check: Saving a role with a permission key that is not in the catalogue fails validation.
  - id: resolver-agrees
    lens: security
    type: unit
    check: For each combination of role grant and user allow or deny override, the guard and the UI permission list give the same answer.
  - id: single-authz-query
    lens: performance
    type: integration
    check: A request through a route with several guards runs exactly one authorization query.

sources:
  - { title: OWASP Authorization Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html" }
  - { title: OWASP Insecure Direct Object Reference Prevention Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html" }
  - { title: "OWASP ASVS 5.0, V8 Authorization (8.3.2 changes applied immediately)", url: "https://github.com/OWASP/ASVS/blob/master/5.0/en/0x17-V8-Authorization.md" }
  - { title: OWASP Session Management Cheat Sheet (server-side token storage), url: "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html" }
  - { title: OWASP Logging Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html" }
  - { title: OWASP JSON Web Token Cheat Sheet (revocation), url: "https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_Cheat_Sheet.html" }
  - { title: OWASP Mass Assignment Cheat Sheet, url: "https://cheatsheetseries.owasp.org/cheatsheets/Mass_Assignment_Cheat_Sheet.html" }
  - { title: "NIST CSRC: Role Based Access Control (archived project page)", url: "https://csrc.nist.gov/projects/role-based-access-control" }
  - { title: "RFC 9110, Section 15.5.4: 403 Forbidden (hiding existence with 404)", url: "https://www.rfc-editor.org/rfc/rfc9110#section-15.5.4" }
  - { title: PostgreSQL SELECT (the locking clause), url: "https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE" }
  - { title: PostgreSQL Transaction Isolation, url: "https://www.postgresql.org/docs/current/transaction-iso.html" }
  - { title: PostgreSQL Data Consistency Checks at the Application Level, url: "https://www.postgresql.org/docs/current/applevel-consistency.html" }
  - { title: PostgreSQL Partial Indexes (partial unique index), url: "https://www.postgresql.org/docs/current/indexes-partial.html" }
  - { title: PostgreSQL Constraints (foreign keys), url: "https://www.postgresql.org/docs/current/ddl-constraints.html" }
  - { title: PostgreSQL Error Codes (40001 serialization_failure), url: "https://www.postgresql.org/docs/current/errcodes-appendix.html" }
  - { title: Express error handling, url: "https://expressjs.com/en/guide/error-handling.html" }
  - { title: Express writing middleware (order of execution), url: "https://expressjs.com/en/guide/writing-middleware.html" }
  - { title: Drizzle ORM Transactions, url: "https://orm.drizzle.team/docs/transactions" }
  - { title: Better Auth organization plugin (access control), url: "https://better-auth.com/docs/plugins/organization" }
  - { title: Better Auth session management (cookie cache), url: "https://better-auth.com/docs/concepts/session-management" }
---

## Why this approach

Business apps need roles that tenants can adjust, that take effect at once, and that cannot be used to climb higher. A permission catalogue in code, with roles and grants in Postgres read on every request, gives all three for one indexed query: a demotion or removal applies on the user's next request, as ASVS 5.0 (8.3.2) asks and a long-lived JWT role claim cannot. Route guards decide what a user may do; queries scoped by tenant, owner or branch decide which records. Choose fixed roles in code when customers never need custom roles, and an authorization service when per-record sharing between users and groups dominates.

## Lenses

### Security

Deny by default: every non-public route gets a server-side guard registered before its handler, because Express runs middleware in registration order. The guard checks the action; the handler's query checks the record, so `invoice.read` never means every invoice. Role administration is the escalation path, so refuse grants beyond the actor's own permissions and keep system roles immutable. Store session tokens as SHA-256 hashes (OWASP: a fast hash suffices for random tokens).

```ts
export const requirePermission = (permission: Permission) =>
  async (req: Request, _res: Response, next: NextFunction) => {
    // One query, every request: token hash -> user -> membership -> grants and overrides
    const authz = await loadAuthz(hashToken(req.cookies.session), req.params.tenantSlug);
    if (!authz) throw new HttpError(401);
    if (!can(authz, permission)) throw new HttpError(403); // 404 where existence is sensitive
    req.authz = authz;
    next();
  };

router.post('/invoices/:id/cancel', requirePermission('invoice.cancel'), cancelInvoice);
```

### Performance & latency

The authorization query joins sessions (unique index on the token hash), users, memberships (primary key on tenant and user), role grants and user overrides, and returns the permissions as one array. Keep the result on the request object so several guards and handlers reuse it. Avoid caching it across requests: a shared cache must be invalidated on every role, membership and user change, which brings back the stale-token problem. If you must cache, key entries by a permissions version that every change increments.

### UX flows

Build the role editor from the catalogue, grouped by page, with plain labels and a preview of who gains or loses access before saving. Return the user's effective permissions with the session so the UI hides or disables what they cannot use, and refetch them after any 403. When the server refuses, name the missing permission and who can grant it, except where a 404 hides existence. Warn before a change removes your own access, refuse the last owner's demotion with a clear 409 message, and show role changes in an activity history drawn from the audit log.

### Data model

Keep `roles` (tenant_id, name, is_owner, is_system), `role_permissions` (role_id, permission), `memberships` (tenant_id, user_id, role_id, status), per-user overrides (permission, allow or deny), `sessions` with the token hash, and an append-only `audit_log` that the app role may insert into and read, but not update or delete.

```sql
CREATE UNIQUE INDEX one_owner_role ON roles (tenant_id) WHERE is_owner;

-- Every demote, remove or disable path takes the same lock first
BEGIN;
SELECT id FROM roles WHERE tenant_id = $1 AND is_owner FOR UPDATE;
UPDATE memberships SET role_id = $3 WHERE tenant_id = $1 AND user_id = $2;
SELECT count(*) FROM memberships m JOIN roles r ON r.id = m.role_id
 WHERE m.tenant_id = $1 AND r.is_owner AND m.status = 'active';
-- zero: ROLLBACK and answer 409; otherwise COMMIT
```

### Cost

Database-backed roles cost one indexed query per request and storage for audit rows, which grow with activity; archive or partition them by month. Authorization services bill per check, per user or per instance and add a network hop per check. With an auth provider, check whether its roles and permissions features are in your plan. A privilege-escalation incident, or a cancelled bill nobody can trace, costs more in support and trust than the audit table.

## Common mistakes

- Checking `role === 'admin'` in handlers instead of permissions, so every new role means editing code everywhere.
- Accepting `role_id`, `is_owner` or `permissions` from a request body, such as a profile update (mass assignment).
- Wildcard grants such as `invoice.*` on custom roles, which silently include permissions added later.
- Testing guards only as an admin; most bugs appear for the least-privileged role.
- Not logging authorization failures, so probing for other users' records goes unnoticed.
- Support staff impersonating users with no record of who really acted; audit rows need both the real actor and the impersonated user.

## Notes for reviewers

- `.for('update')` on drizzle's select builder was confirmed in drizzle-orm 0.45.2 source (`pg-core/query-builders/select.ts`), not in the docs; the range starts at 0.45.0 only because earlier versions were not checked.
- The Better Auth notes were checked against the current docs (1.7.x), so the range starts at 1.7.0. "No documented check when changing a member's role" comes from the docs' silence, not an explicit statement.
- The OWASP Authorization Cheat Sheet prefers ABAC/ReBAC over RBAC for applications; this card keeps RBAC as the default for tenant roles and adds record scoping. Worth a reviewer's view.
- "Deny wins" precedence for user overrides is not prescribed here; the card only requires one resolver.
- The NIST RBAC project page is marked archived.
- expressjs.com is not on the official docs allowlist (homepage https://expressjs.com).
