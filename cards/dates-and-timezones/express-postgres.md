---
id: dates-and-timezones/express-postgres
title: Dates, time zones and business days for an Express + Postgres app
topic: dates-and-timezones
stack: [express, postgres, typescript]
summary: >-
  Store calendar days as Postgres date and moments as timestamptz. Name one IANA
  business time zone in config and use it for today, backdating rules, reports
  and PDFs. Query days as half-open instant ranges, group with AT TIME ZONE, and
  read dates as YYYY-MM-DD strings.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data]
applies_when:
  app_types: [invoicing, point-of-sale, bookings, timesheets, reporting-dashboards, saas]
  not_for: [apps-with-no-calendar-days-such-as-chat-or-log-viewers]
related:
  - invoice-totals/express-postgres
  - scheduled-jobs/node-postgres
  - multi-tenancy/express-postgres
  - document-numbering/express-postgres

checklist:
  - id: day-vs-instant-columns
    lens: data
    level: must
    text: Store calendar days (invoice date, due date, business day) as Postgres `date` and moments (created, paid) as `timestamptz`; never use `timestamp without time zone`.
    why: A timestamp column can't say which zone its values are in, so every reader guesses.
  - id: one-zone-config
    lens: data
    level: must
    text: Name the business zone once, as an IANA name in config (or on the tenant row), validate it at startup, and pass it explicitly to every Intl, Temporal and SQL day calculation.
    why: A host on UTC shifts 'today' by hours, and a zone hard-coded in a second file drifts from the first.
  - id: today-on-server
    lens: ux
    level: must
    text: Compute 'today' on the server in the business zone and send it to the client for defaults, pickers and deadlines.
  - id: strict-day-input
    lens: security
    level: must
    text: Accept days only as 'YYYY-MM-DD', check that the date exists, and reject anything else with 400 before it reaches SQL.
    why: Postgres reads 1/8/1999 as January 8 or August 1 depending on DateStyle.
  - id: backdating-policy
    lens: security
    level: must
    text: On the server, refuse future business dates and limit backdating by role, comparing with today in the business zone plus a few minutes for client clocks running ahead.
  - id: half-open-ranges
    lens: data
    level: must
    text: Select instants with `ts >= day_start AND ts < next_day_start`, both computed in the business zone; never `<= 23:59:59.999` or BETWEEN.
    why: timestamptz has microsecond resolution, so a row at 23:59:59.9995 falls outside an inclusive end.
  - id: filter-raw-column
    lens: performance
    level: must
    text: Filter on a `created_at` range so its index applies, never on `(created_at AT TIME ZONE z)::date = $1`.
  - id: group-by-local-day
    lens: data
    level: must
    text: Group daily reports by `(ts AT TIME ZONE zone)::date` with the business zone, never by the UTC date or the session TimeZone.
    why: Grouped by UTC, a day in India (UTC+05:30) starts at 05:30, so a 5 a.m. bill lands on the previous day.
  - id: dates-as-strings
    lens: data
    level: must
    text: Read `date` columns as 'YYYY-MM-DD' strings (Drizzle's default `date()` mode, or a pg DATE type parser that returns the text) and pass days to SQL as strings.
    why: pg turns a date into local midnight of the Node process, which serializes as the previous day on hosts east of UTC.
  - id: zone-in-every-format
    lens: ux
    level: must
    text: Render dates on screens, PDFs, emails and exports with the business zone set explicitly, and print calendar days as stored, without converting them.
  - id: day-and-instant-helpers
    lens: data
    level: should
    text: Keep separate helpers and types for days ('YYYY-MM-DD' strings) and instants, such as `formatDay` and `formatInstant`, and never pass one where the other is expected.
  - id: cap-report-ranges
    lens: performance
    level: should
    text: Require both ends of a report range and cap its length, for example at 366 days.
  - id: dst-safe-day-jobs
    lens: data
    level: must
    text: Schedule day-boundary jobs by computing the next local midnight on every run, catch up missed days at startup, and use conditional updates so several instances apply a run once.
    why: A fixed 24-hour timer drifts an hour at each DST change, and in some zones midnight doesn't exist on some days.
  - id: one-open-row
    lens: data
    level: should
    text: Enforce rules like one running timer or open shift per user with a partial unique index (`WHERE ended_at IS NULL`), not check-then-insert.

decisions:
  - id: whose-zone
    question: Whose time zone defines a business day?
    options:
      - { id: one-zone, label: "One zone for the whole business", points_to: business-zone }
      - { id: per-tenant, label: "Each tenant or location has its own zone", points_to: zone-per-tenant }
      - { id: per-viewer, label: "Nothing is filed by day; show each viewer their own zone", points_to: instants-only }
    default: one-zone
  - id: day-storage
    question: How are calendar days such as invoice dates and due dates stored?
    options:
      - { id: date-column, label: "As Postgres date ('YYYY-MM-DD' in JavaScript)" }
      - { id: from-timestamp, label: "Derived from a timestamptz in the business zone when needed" }
    default: date-column
  - id: today-zone
    question: Which zone decides 'today' for deadlines, backdating limits and default report ranges?
    options:
      - { id: business-today, label: "The business or tenant zone" }
      - { id: user-today, label: "The user's own zone (personal apps such as habit trackers)" }
    default: business-today
  - id: day-end
    question: Does the business day end at midnight or at a cut-off, such as 4 a.m. for late-night trade?
    options:
      - { id: midnight, label: "Midnight" }
      - { id: cut-off, label: "A cut-off hour, defined once in SQL and code" }
    default: midnight
  - id: working-days
    question: Do due dates or service levels count working days with holidays?
    options:
      - { id: calendar-days, label: "No, calendar days" }
      - { id: holiday-calendar, label: "Yes, with a holiday table per zone or tenant" }
    default: calendar-days
  - id: day-jobs
    question: Do day-boundary jobs, such as closing the day or marking invoices overdue, run per time zone?
    options:
      - { id: single-run, label: "One run at the business zone's midnight", points_to: business-zone }
      - { id: per-zone-runs, label: "One run per tenant zone, or an hourly run that picks zones whose day just ended", points_to: zone-per-tenant }
    default: single-run

options:
  - id: business-zone
    name: One business time zone in config; days as date, instants as timestamptz
    best_fit_when:
      - The business, or all its branches, works in one zone
      - Invoices, daily reports and deadlines follow the business calendar
    avoid_when:
      - Tenants or branches sit in different zones
    tradeoffs:
      - Users elsewhere see business days, not their own
      - Changing the zone later moves past instants between report days (stored dates stay)
  - id: zone-per-tenant
    name: A zone per tenant or location, passed to every day calculation
    best_fit_when:
      - SaaS or chains with tenants or branches in several zones
    avoid_when:
      - Everyone shares one zone
    tradeoffs:
      - Every report, job and 'today' takes a zone parameter
      - Day-boundary jobs run per zone, and cross-tenant reports need an agreed zone
  - id: instants-only
    name: Instants only, shown in each viewer's zone
    best_fit_when:
      - Logs, chat, audit trails and metrics with no business-day meaning
    avoid_when:
      - Anything filed or totaled by calendar day, such as invoices, due dates or daily sales
    tradeoffs:
      - Simple storage, but 'which day was it?' has a different answer for each viewer
recommended: business-zone

versions:
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "`date` and `timestamp` values are parsed in the Node process's local zone, so a date becomes local midnight; return the text with `types.setTypeParser(types.builtins.DATE, (v) => v)` or `::text`."
      - "`timestamptz` becomes a correct `Date`, but microseconds are cut to milliseconds."
    docs: https://node-postgres.com/features/types
  - package: drizzle-orm
    range: ">=0.45.0 <1.0.0"
    notes:
      - "`date()` defaults to `mode: 'string'`; `mode: 'date'` builds `new Date('YYYY-MM-DD')`, which is UTC midnight and shows the previous day west of UTC."
      - "The node-postgres driver returns date and timestamp columns as text and maps them itself, but raw `pool.query` calls still use pg's parsers."
      - "Use `timestamp({ withTimezone: true })` for instants; `mode: 'string'` returns text in the session TimeZone."
    docs: https://orm.drizzle.team/docs/column-types/pg
  - package: postgresql
    range: ">=14.0.0"
    notes:
      - "`timestamptz AT TIME ZONE 'Area/City'` gives local wall time; `timestamp AT TIME ZONE 'Area/City'` gives the instant of that local time."
      - "`date_trunc('day', ts)` and casts from timestamptz to date use the session TimeZone, which hosted databases often set to UTC; pass the zone instead."
      - "POSIX-style zones invert the sign (`'UTC+5'` is five hours behind UTC); use IANA names."
    docs: https://www.postgresql.org/docs/current/functions-datetime.html
  - package: node
    range: ">=22.0.0"
    notes:
      - "`TZ` sets the process zone and can change at runtime, so never derive business days from it."
      - "Temporal is enabled by default from Node 26 (`Temporal.Now.plainDateISO(zone)`); on 22 and 24 use Intl or a polyfill."
    docs: https://nodejs.org/api/cli.html#tz

verify:
  - id: local-day-boundaries
    lens: data
    type: integration
    check: With zone Asia/Kolkata, bills at 00:00:00, 05:00 and 23:59:59.999999 local time count on that day in the daily report, and one at 00:00 the next day counts on the next day.
  - id: host-tz-independent
    lens: data
    type: integration
    check: The suite gives the same 'today', report rows and date strings with the process TZ set to UTC, America/Los_Angeles and Pacific/Kiritimati.
  - id: date-round-trip
    lens: data
    type: integration
    check: A date stored as 2026-03-01 comes back from the API as "2026-03-01" under each of those process zones.
  - id: strict-input-400
    lens: security
    type: integration
    check: "'2026-02-30', '01/02/2026', '2026-1-5', '2026-03-01T00:00Z' and an empty string each return 400."
  - id: backdating-rules
    lens: security
    type: integration
    check: Tomorrow's date is refused for every role; a date past the staff backdating limit is refused for staff and accepted for a manager; today's date from a client clock two minutes ahead, just before midnight, is accepted.
  - id: range-uses-index
    lens: performance
    type: manual
    check: EXPLAIN of the daily report shows an index or bitmap scan on created_at for the date range, not a sequential scan of the table.
  - id: range-cap
    lens: performance
    type: integration
    check: A report range longer than the cap, or missing an end, returns 400.
  - id: dst-job-once
    lens: data
    type: integration
    check: With zone America/New_York and a fake clock across both DST changes, the midnight job runs once per local day just after local midnight, and two instances running it together apply its updates once.
  - id: pdf-matches-screen
    lens: ux
    type: e2e
    check: An invoice created at 23:30 business time shows the same date on screen, in the PDF and in the email while the browser runs in a zone eight hours behind UTC.
  - id: one-open-timer
    lens: data
    type: integration
    check: Two concurrent 'start timer' requests for one user create one open timer; the other request gets 409.

sources:
  - { title: "PostgreSQL Date/Time Types (resolution, input formats, time zones)", url: "https://www.postgresql.org/docs/current/datatype-datetime.html" }
  - { title: "PostgreSQL Date/Time Functions (AT TIME ZONE, date_trunc, DST arithmetic)", url: "https://www.postgresql.org/docs/current/functions-datetime.html" }
  - { title: "PostgreSQL Client Connection Defaults (TimeZone, DateStyle)", url: "https://www.postgresql.org/docs/current/runtime-config-client.html" }
  - { title: "PostgreSQL Index Types (B-tree operators)", url: "https://www.postgresql.org/docs/current/indexes-types.html" }
  - { title: "PostgreSQL Partial Indexes (partial unique index)", url: "https://www.postgresql.org/docs/current/indexes-partial.html" }
  - { title: "PostgreSQL wiki: Don't Do This (timestamp without time zone, BETWEEN)", url: "https://wiki.postgresql.org/wiki/Don%27t_Do_This" }
  - { title: "node-postgres: Data types (date, timestamp, timestamptz)", url: "https://node-postgres.com/features/types" }
  - { title: "postgres-date 1.0.7 (date-only values parsed as local time)", url: "https://github.com/bendrucker/postgres-date/blob/v1.0.7/index.js" }
  - { title: "Drizzle ORM PostgreSQL column types (date, timestamp)", url: "https://orm.drizzle.team/docs/column-types/pg" }
  - { title: "Drizzle ORM 0.45.2 node-postgres session (type parser overrides)", url: "https://github.com/drizzle-team/drizzle-orm/blob/0.45.2/drizzle-orm/src/node-postgres/session.ts" }
  - { title: "Node.js CLI: TZ environment variable", url: "https://nodejs.org/api/cli.html#tz" }
  - { title: "Node.js 26.0.0 release (Temporal enabled by default)", url: "https://nodejs.org/en/blog/release/v26.0.0" }
  - { title: "MDN Temporal (availability)", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal" }
  - { title: "MDN Temporal.Now.plainDateISO()", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal/Now/plainDateISO" }
  - { title: "MDN Temporal.ZonedDateTime.prototype.startOfDay() (days without a midnight)", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal/ZonedDateTime/startOfDay" }
  - { title: "MDN Intl.DateTimeFormat() constructor (timeZone, RangeError)", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat" }
  - { title: "MDN Date.parse() (date-only strings are UTC)", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/parse" }
  - { title: "IANA Time Zone Database", url: "https://www.iana.org/time-zones" }
---

## Why this approach

Two kinds of time get mixed up: calendar days (an invoice date, a due date, a sales day) and instants (the moment a bill was created). Store days as Postgres `date` and instants as `timestamptz`, name one business time zone in config, and convert between them only with that zone: Intl or Temporal in Node, `AT TIME ZONE` in SQL. Then 'today', reports and PDFs agree on every host and browser. Use a zone per tenant when tenants span zones, and instants alone only when nothing is filed by calendar day.

## Lenses

### Security

Dates decide money and access: backdated bills slip into closed days, future-dated entries distort reports, and deadlines gate actions. Validate each day on the server as a strict 'YYYY-MM-DD' that exists (a pattern check plus a round trip through `Date.UTC`), then compare it with today in the business zone. Refuse future dates and allow backdating only within a role's limit (for example, staff today only, managers seven days), with a few minutes of allowance for client clocks running ahead near midnight. Never trust a 'today' or zone sent by the client for these checks, and log who backdated what. Cap report ranges so one request can't scan years of rows.

### Performance & latency

Keep predicates on the raw column. `(created_at AT TIME ZONE $tz)::date = $1` hides `created_at` inside an expression, so a B-tree index on it can't serve the filter. Turn the day range into two instants and convert only matching rows for grouping:

```sql
-- Daily sales for days $1..$2 (inclusive) in zone $3; uses an index on (tenant_id, created_at).
SELECT (created_at AT TIME ZONE $3::text)::date AS day, sum(total) AS total
FROM bills
WHERE tenant_id = $4
  AND created_at >= ($1::date::timestamp AT TIME ZONE $3::text)
  AND created_at <  (($2::date + 1)::timestamp AT TIME ZONE $3::text)
GROUP BY day
ORDER BY day;
```

Cap ranges and paginate exports. Build the Intl formatter once per zone and reuse it.

### UX flows

Show calendar days exactly as stored, never through a `Date` in the viewer's zone, and show instants in the business zone (or the viewer's, labeled with the zone). Render PDFs, emails and exports on the server with the zone set, so paper and screen agree. Default date pickers to the server's today. When a backdating or future-date check fails, say which dates are allowed. Temporal runs in Chrome and Edge 144 and Firefox 139 but not yet in stable Safari (MDN: limited availability), so browsers need Intl or a polyfill.

### Data model

```ts
// The one place that names the zone: an IANA name, never 'IST' or '+05:30'.
export const BUSINESS_TZ = loadConfig().businessTimeZone; // for example 'Asia/Kolkata'
const dayParts = new Intl.DateTimeFormat('en-US', { // throws RangeError for an unknown zone
  timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
});

/** 'YYYY-MM-DD' of an instant in the business zone. */
export function dayOfInstant(instant: Date): string {
  const p = Object.fromEntries(dayParts.formatToParts(instant).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export const todayDay = () => dayOfInstant(new Date()); // Node 26+: Temporal.Now.plainDateISO(BUSINESS_TZ)
```

A cut-off business day is defined once, for example `((ts AT TIME ZONE z) - interval '4 hours')::date`, in a SQL function that code and reports share. Day-boundary jobs work out the next local midnight on each run (with Temporal, `Temporal.Now.zonedDateTimeISO(zone).add({ days: 1 }).startOfDay()`), catch up missed days at startup, and update conditionally, such as `SET status = 'overdue' WHERE status = 'open' AND due_day < $today`, so reruns are harmless (see scheduled-jobs). Keep holidays in a table per zone or tenant if due dates count working days.

## Common mistakes

- Building a day string with `new Date().toISOString().slice(0, 10)`, which is the UTC date.
- Parsing 'YYYY-MM-DD' with `new Date(s)` (UTC midnight) and formatting it in local time, which shows the previous day west of UTC.
- Adding 24 hours to move to the next day; across a DST change, `interval '1 day'` and `interval '24 hours'` differ.
- Patching mismatched client and server 'today' with a day of slack instead of using one zone.
- Storing days as timestamps at UTC midnight, which turn into the previous day when shown west of UTC.
- Configuring the zone as an abbreviation or offset ('IST', '+05:30'): IST also names Irish Standard Time, and a fixed offset has no daylight-saving rules.

## Notes for reviewers

- That `CURRENT_DATE` and casts from timestamptz to date follow the session TimeZone comes from how the TimeZone setting is described; the docs don't spell it out for `CURRENT_DATE`.
- MDN compatibility data lists Safari 27.3 (beta) for Temporal; recheck before promoting.
- The field report placed a 6 a.m. bill on the previous day under UTC grouping; with a 05:30 UTC boundary in India it is bills before 05:30 that move, so the card says 5 a.m.
- The SQL range example was not run against a live server.
- MDN's `Temporal.PlainDate.from()` page shows '2021-02-29' clamped to '2021-02-28' by default; not checked against the spec, so the card validates days with a pattern and `Date.UTC` instead.
