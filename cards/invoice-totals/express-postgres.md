---
id: invoice-totals/express-postgres
title: Invoice totals, tax and rounding for an Express + Postgres app
topic: invoice-totals
stack: [express, postgres, typescript]
summary: >-
  Compute every line, discount, tax and total on the server from stored prices
  and rates; never store client totals. Keep money in Postgres numeric with
  CHECKs, use a decimal library, round in one helper, snapshot tax per line, and
  fix issued invoices with credit notes.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [invoicing, billing, point-of-sale, e-commerce-checkout, saas-billing, wallet-or-credits]
  not_for: [hosted-checkout-where-the-provider-prices-and-taxes-everything, display-only-price-lists]
related:
  - idempotency-keys/nextjs-postgres
  - payments-webhooks/nextjs-postgres
  - document-numbering/express-postgres
  - inventory-stock/express-postgres
  - multi-tenancy/express-postgres
  - dates-and-timezones/express-postgres

checklist:
  - id: server-computes-totals
    lens: security
    level: must
    text: Recompute every line (unit price × quantity), discount, tax, round-off and grand total on the server from stored prices and rates; take only item ids, quantities and allowed overrides from the client.
    why: A stored browser total lets anyone post 1.00 for 10,000.00 of goods, and every report then sums the fake figure.
  - id: overrides-by-role
    lens: security
    level: must
    text: Allow manual prices, fees and discounts only for permitted roles and within a configured limit, and record who changed what.
  - id: strict-amount-input
    lens: security
    level: must
    text: Accept amounts and quantities as decimal strings matching a strict pattern; reject NaN, Infinity, exponents, negatives, zero quantities and more decimals than the column scale.
    why: A negative fee or quantity turns a charge into a credit.
  - id: no-float-money
    lens: data
    level: must
    text: Never do money math in JS `number`; use a decimal library (or integer minor units) from the pg string to the response, and send amounts in JSON as strings.
    why: Binary floats can't hold most decimals exactly, so `(1.005).toFixed(2)` is '1.00'.
  - id: one-rounding-helper
    lens: data
    level: must
    text: Round in one shared helper with one documented mode and scale, and use it for lines, tax, returns, reports and seed data; round before insert instead of relying on the column.
    why: Math.round, toFixed, SQL round() and numeric columns each break ties differently.
  - id: numeric-columns
    lens: data
    level: must
    text: Store money as numeric(12,2) (or bigint minor units) and quantities as numeric(12,3); never real, double precision or the money type.
  - id: check-constraints
    lens: data
    level: must
    text: "Add CHECKs: quantity > 0, prices, line totals, paid and outstanding >= 0, and amount <> 'NaN'."
    why: Postgres sorts NaN above every number and accepts it in numeric(12,2), so amount >= 0 alone lets NaN in.
  - id: snapshot-lines
    lens: data
    level: must
    text: Store on each line the unit price, quantity, discount, tax code, tax rate and computed amounts at issue time; never rebuild old invoices from today's prices or rates.
  - id: totals-from-lines
    lens: data
    level: must
    text: Write header totals in the same transaction as the lines, computed from those lines, and reconcile them with a SQL sum over the lines.
  - id: tax-per-line
    lens: data
    level: must
    text: Take each line's tax rate from its tax code, and choose tax components from the jurisdiction's rules (in India, CGST + SGST within a state and IGST across states).
    why: One bill-wide rate is wrong as soon as two items carry different rates.
  - id: issued-is-final
    lens: data
    level: must
    text: Lock an invoice once issued; correct it with a credit or debit note that references it, never by editing amounts in place.
    why: Issued invoices are already with the customer and in tax returns; India's GST law corrects them with credit and debit notes.
  - id: currency-minor-unit
    lens: data
    level: should
    text: Store a currency code on each invoice and round to that currency's minor unit (JPY has none, USD and INR have two).
  - id: server-figures-win
    lens: ux
    level: should
    text: Let the form preview totals, but replace them with the server's figures on every change or submit, and explain any difference, such as a changed price.

decisions:
  - id: tax-basis
    question: Do catalog prices include tax (tax is backed out of the price) or exclude it (tax is added on top)?
    options:
      - { id: tax-inclusive, label: "Tax-inclusive (common for consumer sales outside the US)" }
      - { id: tax-exclusive, label: "Tax-exclusive (common for US sales tax and B2B)" }
      - { id: per-price, label: "Both: each price records which it is" }
  - id: tax-rounding-level
    question: Is tax rounded on each line, or once per tax rate on the invoice subtotal?
    options:
      - { id: per-line, label: "Per line, then summed" }
      - { id: per-invoice, label: "Per invoice, once per tax rate" }
    default: per-line
  - id: rounding-rule
    question: What do amounts round to, and how are ties broken?
    options:
      - { id: minor-half-up, label: "Minor unit (0.01), ties away from zero" }
      - { id: minor-half-even, label: "Minor unit, ties to even (banker's rounding)" }
      - { id: whole-unit-round-off, label: "Lines to the minor unit, grand total to a whole unit with a round-off line" }
    default: minor-half-up
  - id: jurisdictions
    question: Which tax rules apply?
    options:
      - { id: one-jurisdiction, label: "One country or state with a few stable rates you maintain", points_to: decimal-numeric }
      - { id: place-of-supply, label: "Rules depend on where the buyer is (India IGST vs CGST + SGST, EU VAT)", points_to: decimal-numeric }
      - { id: many-jurisdictions, label: "Many states or countries with changing rates and thresholds", points_to: tax-service }
  - id: corrections
    question: Can an issued invoice change?
    options:
      - { id: notes-only, label: "No: corrections are credit or debit notes" }
      - { id: edit-until-paid, label: "Internal bills with no tax filing may be edited until paid, with an audit log" }
    default: notes-only
  - id: js-money-type
    question: How will JavaScript code hold amounts?
    options:
      - { id: decimal-library, label: "Decimal library values (decimal.js, big.js)", points_to: decimal-numeric }
      - { id: integer-minor, label: "Integer minor units (bigint cents or paise)", points_to: integer-minor-units }
    default: decimal-library

options:
  - id: decimal-numeric
    name: Server-side totals with Postgres numeric and a decimal library
    examples: [decimal.js, big.js]
    best_fit_when:
      - Quantities or rates have fractions (weights, hours, per-unit prices)
      - Tax is a percentage per line and reports sum amounts in SQL
    avoid_when:
      - You only pass a payment provider's integer amounts and compute no tax
    tradeoffs:
      - Values cross pg (strings), decimal objects and JSON (strings), so conversions must sit at the edges
      - numeric math in SQL is slower than integer math
  - id: integer-minor-units
    name: Integer minor units (bigint cents or paise)
    best_fit_when:
      - One currency, whole quantities and fixed prices
      - Amounts go straight to a payment API that expects minor units
    avoid_when:
      - Fractional quantities or rates need precision below the minor unit before rounding
    tradeoffs:
      - Percentage tax and proration still need the one rounding helper
      - pg returns int8 as a string, and JSON.stringify throws on a bigint
  - id: tax-service
    name: External tax calculation service
    examples: [Stripe Tax, Avalara, Anrok]
    best_fit_when:
      - You sell into many jurisdictions whose rates and thresholds change
    avoid_when:
      - One jurisdiction with a few stable rates
    tradeoffs:
      - Per-transaction fees and a network call at checkout
      - You still store the returned lines, rates and amounts yourself
recommended: decimal-numeric

versions:
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "`numeric` has no default parser, so values arrive as strings; parse them with the decimal library, never `parseFloat` or `Number`."
      - "`int8` also arrives as a string, so `count(*)` and `sum(bigint)` (which returns numeric) are strings."
      - "`numeric[]`, such as `array_agg(amount)`, is parsed into JS floats by default; aggregate in SQL instead."
    docs: https://node-postgres.com/features/types
  - package: drizzle-orm
    range: ">=0.41.0 <1.0.0"
    notes:
      - "`numeric()` returns strings by default; `mode: 'number'` converts to floats and `mode: 'bigint'` fails on fractions, so keep the default for money."
      - "`sum()` and raw `sql` aggregates over numeric return strings at runtime; parse them with the decimal library."
    docs: https://orm.drizzle.team/docs/column-types/pg
  - package: postgresql
    range: ">=14.0.0"
    notes:
      - "A `numeric(p,s)` column and `round(numeric, s)` round ties away from zero; `round(double precision)` usually rounds ties to even."
      - "`NaN` is accepted by any numeric column and sorts above all numbers; Infinity needs an unconstrained column."
    docs: https://www.postgresql.org/docs/current/datatype-numeric.html
  - package: decimal.js
    range: ">=10.0.0 <11.0.0"
    notes:
      - "Defaults are 20 significant digits and ROUND_HALF_UP, and arithmetic results round to that precision; use `Decimal.clone({ precision: 40 })` for large price × quantity products."
      - "Pass the mode to `toDecimalPlaces(2, mode)` in your one helper; `toFixed(2)` returns the string to store or send."
      - "The constructor accepts `'Infinity'` and exponents such as `'1e3'`; check input against a strict pattern first."
    docs: https://mikemcl.github.io/decimal.js/

verify:
  - id: tampered-total-ignored
    lens: security
    type: integration
    check: A bill posted with a client total, line total, discount or tax that differs from the server's calculation is stored with the server's figures or rejected with 422; a 1.00 total for 10,000.00 of goods is never saved.
  - id: bad-amounts-rejected
    lens: security
    type: integration
    check: Negative or zero quantities, negative prices or fees, 'NaN', 'Infinity', '1e3' and amounts with too many decimals return 400 and write nothing.
  - id: override-needs-role
    lens: security
    type: integration
    check: A price override or discount above the limit fails for a cashier, succeeds for a manager, and records who made it.
  - id: rounding-table
    lens: data
    type: unit
    check: A table test pins the rounding helper (1.005 gives 1.01 under half-up; -2.5 gives -3 under half-up and -2 under half-even), and the reports and SQL paths give the same results.
  - id: tax-rounding-pinned
    lens: data
    type: unit
    check: Two tax-inclusive 10% lines of 1000.00 and 50.00 give total tax 95.46 when rounded per line and 95.45 when rounded per invoice; the test asserts the documented choice.
  - id: totals-reconcile
    lens: data
    type: integration
    check: For every invoice, subtotal, tax and grand total equal the SQL sums of its stored lines plus any round-off; the reconciliation query returns no rows.
  - id: constraints-hold
    lens: data
    type: integration
    check: Inserting a negative paid, outstanding or line amount, or 'NaN' as an amount, fails on a CHECK constraint.
  - id: snapshot-stable
    lens: data
    type: integration
    check: Changing a product's price or tax rate leaves existing invoices' lines, totals and reprints unchanged.
  - id: issued-locked
    lens: data
    type: integration
    check: Updating amounts on an issued invoice fails; a credit note that references it lowers the amount outstanding, and both appear in reports.
  - id: exact-round-trip
    lens: data
    type: integration
    check: Amounts keep their exact digits from Postgres through the API (0.10 + 0.20 gives 0.30), and JSON carries them as strings.

sources:
  - { title: "PostgreSQL Numeric Types (numeric, rounding, NaN)", url: "https://www.postgresql.org/docs/current/datatype-numeric.html" }
  - { title: "PostgreSQL Mathematical Functions (round)", url: "https://www.postgresql.org/docs/current/functions-math.html" }
  - { title: "PostgreSQL Aggregate Functions (sum, count return types)", url: "https://www.postgresql.org/docs/current/functions-aggregate.html" }
  - { title: "PostgreSQL Monetary Types (lc_monetary)", url: "https://www.postgresql.org/docs/current/datatype-money.html" }
  - { title: "PostgreSQL source: numeric.c (NaN allowed regardless of typmod)", url: "https://github.com/postgres/postgres/blob/master/src/backend/utils/adt/numeric.c" }
  - { title: "node-postgres: Data types", url: "https://node-postgres.com/features/types" }
  - { title: "pg-types 2.2.0 text parsers (numeric, int8, numeric[])", url: "https://github.com/brianc/node-pg-types/blob/v2.2.0/lib/textParsers.js" }
  - { title: "Drizzle ORM PostgreSQL column types", url: "https://orm.drizzle.team/docs/column-types/pg" }
  - { title: "Drizzle ORM 0.41.0 release (numeric modes)", url: "https://github.com/drizzle-team/drizzle-orm/releases/tag/0.41.0" }
  - { title: "Drizzle ORM select (aggregations)", url: "https://orm.drizzle.team/docs/select" }
  - { title: "MDN Number.prototype.toFixed()", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/toFixed" }
  - { title: "MDN Math.round()", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/round" }
  - { title: "MDN Intl.NumberFormat.prototype.format() (exact decimal strings)", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat/format" }
  - { title: "decimal.js API", url: "https://mikemcl.github.io/decimal.js/" }
  - { title: "big.js API", url: "https://mikemcl.github.io/big.js/" }
  - { title: "Stripe: Tax rates (inclusive vs exclusive, line vs invoice rounding)", url: "https://docs.stripe.com/billing/taxes/tax-rates" }
  - { title: "Stripe: Product tax codes and tax behavior", url: "https://docs.stripe.com/tax/products-prices-tax-codes-tax-behavior" }
  - { title: "Stripe: Supported currencies (minor units, zero-decimal)", url: "https://docs.stripe.com/currencies" }
  - { title: "Stripe: Issue credit notes", url: "https://docs.stripe.com/invoicing/dashboard/credit-notes" }
  - { title: "CBIC: CGST Rules, Rule 46 (tax invoice contents)", url: "https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/rules/cgst_rules/active/chapter6/rule46_v1.00.html" }
  - { title: "CBIC: CGST Act, Section 9 (central tax on intra-State supplies)", url: "https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter3/section9_v1.00.html" }
  - { title: "CBIC: IGST Act, Section 5 (integrated tax on inter-State supplies)", url: "https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_IGST_Act/active/chapteriii/section5_v1.00.html" }
  - { title: "CBIC: CGST Act, Section 34 (credit and debit notes)", url: "https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter7/section34_v1.00.html" }
  - { title: "PostgreSQL wiki: Don't Do This (money type)", url: "https://wiki.postgresql.org/wiki/Don%27t_Do_This" }
---

## Why this approach

Invoice totals are financial records: tax returns, payouts and every report sum them, so one wrong total spreads. The server owns the calculation: it loads prices and rates, computes each line exactly with a decimal library, rounds once by a documented rule, and stores inputs and results together in Postgres `numeric` columns guarded by CHECK constraints. Integer minor units work as well for single-currency checkouts with whole quantities. Use an external tax service when you sell into many jurisdictions with changing rates; you still store the lines and amounts it returns.

## Lenses

### Security

The threat is a client that decides what it pays. The browser may preview totals, but the server loads prices, fees and tax rates by id, recomputes each line, applies discounts and tax, and stores only its own figures. This applies beyond invoices: a service fee read from a wallet request lets a client send a negative fee and gain credit. Validate amounts as strings with a strict pattern, because decimal libraries accept `'Infinity'` and `'1e3'`.

```ts
import Decimal from 'decimal.js';
const Money = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
const QTY = /^\d{1,9}(\.\d{1,3})?$/; // no sign, exponent, NaN or Infinity

export function parseQty(input: unknown): Decimal {
  if (typeof input !== 'string' || !QTY.test(input)) throw new HttpError(400, 'Bad quantity');
  const qty = new Money(input);
  if (qty.isZero()) throw new HttpError(400, 'Quantity must be above zero');
  return qty;
}
// The only rounding call in the codebase:
export const round2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const net = round2(new Money(product.unitPrice).times(parseQty(body.qty))); // price from the DB
```

Gate overrides by role and limit, and log them. Scope invoices by tenant (see multi-tenancy), and create them with an idempotency key so a retry can't issue two.

### Performance & latency

`numeric` is exact but slower than integer math; at invoice sizes this rarely matters. Compute one invoice's lines in the app inside the write transaction, then insert lines and header together. For reports, sum stored amounts in SQL instead of loading rows into JavaScript, and index `(tenant_id, issue_date)`. A daily summary bill should be recomputed in SQL from its own lines in the same transaction, never incremented with values from a request.

### UX flows

Show a live preview while the user edits, then show the server's figures as final. Make the rounding visible: tax per rate, a separate round-off line if you round to whole units, and whether prices include tax. Format with `Intl.NumberFormat` and the invoice currency, passing the decimal string: `format()` uses the exact value a string represents. Show corrections as credit or debit notes linked from the original invoice, never as a silently changed PDF.

### Data model

```sql
CREATE TABLE invoice_lines (
  invoice_id bigint        NOT NULL REFERENCES invoices (id),
  line_no    int           NOT NULL,
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0 AND unit_price <> 'NaN'),
  quantity   numeric(12,3) NOT NULL CHECK (quantity > 0 AND quantity <> 'NaN'),
  tax_code   text          NOT NULL, -- for example an HSN or SAC code
  tax_rate   numeric(7,4)  NOT NULL CHECK (tax_rate >= 0 AND tax_rate <> 'NaN'),
  net_amount numeric(12,2) NOT NULL CHECK (net_amount >= 0 AND net_amount <> 'NaN'),
  tax_amount numeric(12,2) NOT NULL CHECK (tax_amount >= 0 AND tax_amount <> 'NaN'),
  PRIMARY KEY (invoice_id, line_no)
);
```

The header stores currency, tax basis, subtotal, tax, round-off, grand total, paid and outstanding, each with a CHECK. Credit and debit notes are rows with their own lines that reference the invoice. Fix the step order once in the calculation function (Stripe applies discounts before exclusive tax). Tax rules are jurisdiction data. In India each line carries an HSN or SAC code and rate; same-state sales split tax into CGST and SGST, inter-state sales charge IGST, and inter-state invoices name the place of supply (CGST Rules, rule 46).

### Cost

The storage is cheap; mistakes are not. A wrong rounding rule or a trusted client total under- or over-collects tax across every invoice, and fixing issued invoices means a credit note for each. A tax service charges per calculation or transaction, so it pays off when maintaining rates for many jurisdictions costs more.

## Common mistakes

- Clamping client line totals to zero or more instead of recomputing price × quantity.
- A money helper that turns NaN or an empty string into '0.00', hiding a broken calculation.
- `Math.round(x * 100) / 100`: the float product is already off (1.005 × 100 is 100.49999…), and `Math.round` rounds -2.5 to -2.
- Rounding in several places with different rules: lines to whole units, returns with `Math.round`, tax in SQL.
- Applying a discount before tax on one screen and after tax on another.
- Copying amounts stored as JS numbers (for example in an older document store) into numeric columns without rounding and reconciling them first.

## Notes for reviewers

- GST: Rule 46, CGST s.9, IGST s.5 and CGST s.34 were read on taxinformation.cbic.gov.in. Section 170 rounds tax payable to the nearest rupee; whether invoices may round the grand total with a round-off line was not confirmed.
- The 20-digit decimal.js precision limit for large price × quantity products follows from its docs; it was not tested.
- Some businesses price per unit to more than two decimals; consider numeric(12,4) for `unit_price` there.
