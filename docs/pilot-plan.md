# Shadow Ledger — pilot plan

This document is the pilot plan. It does not change schema, APIs, or UI by itself. Each phase below starts only after a separate approval. Existing deals, clients, login, dashboard, and the current commission waterfall stay working until the phase that explicitly switches them.

The product spec remains [specification.md](specification.md). This plan narrows the first pilot: one independent pension/financial agent in partnership with an agency, data-driven settings, and a readable breakdown for every commission.

## What already exists

- Schema is one idempotent script, [Project/backend/db/schema.sql](../Project/backend/db/schema.sql), applied by [Project/backend/db/migrate.ts](../Project/backend/db/migrate.ts). Every tenant transaction sets `app.tenant_id`. Tables use `FORCE ROW LEVEL SECURITY`.
- Money is `numeric(14,2)`. The engine uses JavaScript numbers and `roundMoney` in [Project/backend/src/modules/commission/commission.rules.ts](../Project/backend/src/modules/commission/commission.rules.ts). `calculateNetCommission(14000)` with VAT 18%, HQ 10%, and split 50% is pinned at **5,338.98**.
- Products, institution types, and rates are TypeScript enums plus seed rows in [Project/backend/src/modules/commission/catalog.ts](../Project/backend/src/modules/commission/catalog.ts) and [Project/backend/src/modules/commission/pilot.rules.ts](../Project/backend/src/modules/commission/pilot.rules.ts). Only four institutions are seeded. Agreement versions already have `valid_from`, `valid_to`, `vat_rate`, `hq_overhead_rate`, and a single `partner_split_rate`.
- Rule matching in [Project/backend/src/modules/commission/commission.service.ts](../Project/backend/src/modules/commission/commission.service.ts) prefers a specific institution over a type-level rule. A new version closes the previous one and does not rewrite stored deal snapshots (`agreement_version_id`, `rule_snapshot`).
- UI: Hebrew RTL, desktop sidebar and mobile bottom bar in [Project/frontend/components/Shell.tsx](../Project/frontend/components/Shell.tsx), dates DD/MM/YYYY and ₪ in [Project/frontend/lib/format.ts](../Project/frontend/lib/format.ts). Screens: dashboard, deals, clients, agreement. Labels are scattered (`PRODUCT_LABELS`, local `STATUS_LABELS`).
- Clients require an encrypted national ID ([Project/backend/src/modules/clients/idNumber.ts](../Project/backend/src/modules/clients/idNumber.ts)). There is no list search, import, holdings history, tasks, or RLS cross-tenant test. API tests in [Project/backend/src/app/createApp.test.ts](../Project/backend/src/app/createApp.test.ts) do not open a database.
- Client file on disk (do not commit): [Project/backend/data/import/רשימת לקוחות.xlsx](../Project/backend/data/import/רשימת%20לקוחות.xlsx). One column `שם לקוח`, 129 data rows, 125 distinct names. Repeated names: לקוח כפול א (2), לקוח כפול ב (3), לקוח כפול ג (2). Review candidates include a blank row, `לקוח משפחתי`, and single given names (שם פרטי בלבד, שם פרטי בלבד, שם פרטי בלבד, and others). The agreement workbook is the untracked `.xls` beside it. Phase 4 does not parse that workbook until its rows are transcribed. The simulation totals stay unasserted until then.

## Global rules for every phase

- Calculations stay in the backend. The frontend renders API amounts and Hebrew sentences. It does not multiply rates.
- Products, institutions, rates, splits, statuses, sources, and exceptions are rows, edited in Settings. Seed data is the starting content, not a code constant the UI depends on.
- A rate change closes the open agreement version and inserts a new one (`valid_from`, optional `valid_to`). A quote uses the version whose window contains the deal date. Stored deals keep their snapshot.
- Engine math uses integer agorot. Postgres keeps `numeric(14,2)`, which is already exact to the agora. Convert at the DB boundary. Do not use binary floats in new calculation code. Round half up **once** on each displayed money line. Stepwise rounding is rejected because it yields 5,338.99 instead of the oracle 5,338.98.
- Agreement amounts include VAT. VAT stays a versioned rate (seed 0.18). Every breakdown shows the amount including VAT and the amount excluding VAT.
- **Scope, all products.** Agent net = extract VAT from `(gross including VAT × (1 − HQ overhead) × partner split)`. Seed HQ overhead 10% and partner split 50%, both versioned and confirmed for every product. Client source is not an input. Breakdown order: ברוטו כולל מע״מ, אחרי הוצאות מטה, אחרי חלק שותף, then חילוץ מע״מ = נטו ליועץ. The 14,000 ₪ oracle is still **5,338.98 ₪** (`14000 × 0.90 × 0.50 / 1.18`).
- **Trailing (נפרעים).** The rate produces an amount that includes VAT. Agent net = that amount with VAT extracted only. No HQ overhead and no partner split. Example locked by a test: 1,180 ₪ including VAT at 18% → 1,000 ₪ net (not 450 ₪, which is what HQ and the split would produce).
- Client source is stored for reporting and filters only. It never changes a quote, a split, or a clawback.
- One label map: [Project/shared/labels.ts](../Project/shared/labels.ts), imported by the backend (breakdown sentences) and the frontend (chrome). Editable names (product, institution, source, status) are the Hebrew text stored on the row. System concepts never appear as raw keys (`PER_MILLION`, `ACTIVE`, column names).
- New tables: `tenant_id`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, policy `tenant_id = current_setting('app.tenant_id')`. No physical delete of clients, deals, or rate versions.
- National ID stays AES-GCM. Import does not invent an ID.
- Gitignore `Project/backend/data/import/*`. Tests use synthetic fixtures, not the real client list.
- Migrations: add idempotent SQL files under `Project/backend/db/migrations/`, and teach `migrate.ts` to run `schema.sql` and then those files in order. Fresh installs and the current database both apply them safely (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`).

```mermaid
flowchart TD
  dealDate[Deal date] --> version[Agreement version valid on that date]
  version --> kind[Commission kind]
  kind --> company{Company rate exists for this product}
  company -->|yes| useCompany[Company rate wins]
  company -->|no| useType[Product times institution-type rate]
  useCompany --> scopeFlow[Scope: HQ then split then extract VAT]
  useType --> scopeFlow
  kind --> trailingFlow[Trailing: extract VAT only]
  scopeFlow --> snap[Snapshot version and rule on the deal]
  trailingFlow --> snap
```

## Decided rules

These are no longer open. They are seeded as confirmed, versioned settings and can still be edited. A later edit creates a new agreement version and does not rewrite past deals.

1. **Partner split, all products.** Scope commission starts from the gross amount including VAT, subtracts HQ overhead (seed 10%), multiplies by the partner split (seed 50%), then extracts VAT. That last figure is the agent net. Coverage is confirmed for every product. There is no `open` coverage status and it is not a reason to block a quote. Client source is not part of the rule.
2. **Trailing.** נפרעים are amounts produced by the trailing rate. Only VAT is extracted. HQ overhead and the partner split do not apply. Phase 1 includes a unit test that locks this against the scope waterfall.
3. **Scope precedence, decided: a company rate wins when one exists.** גמל והשתלמות is seeded with only the product × institution-type rates (7,000 ₪ per million at בתי השקעות, 9,000 at חברות ביטוח) and no per-company rows, so every company uses that type rate. ניהול תיקים, חיסכון, and פנסיה differ by company: the per-company row wins over the type-level row. Company rates stay editable in Settings. `scope_precedence` is stored as decided (`company_wins`), not `open`.
4. **Client source** (הועבר מהחברה / גויס עצמאית) is a reporting field only.
5. **סיכונים** stays in the product catalog. Seed no rates and no commission rules for it. A quote for that product returns an explicit "no rule" result, not a guessed 80% and not a blocked open question.
6. **Clawback.** A versioned rule: if the client leaves less than 12 months after the deal date, 100% of that deal's scope commission is clawed back. At 12 months or later, nothing is clawed back. Settings store the period in months and the percent. Phase 4 adds the "הלקוח עזב" action. Trailing is not clawed back by this rule.
7. **הכשרה savings scope** is seeded at **9,000 ₪ per million**, not 8,000. This figure is pending final confirmation and stays editable in Settings. It is not a calculation blocker. The ongoing-deposit cap of 2,000 ₪ at הכשרה is unchanged.

Named exceptions that still apply immediately: פנסיה ניוד excluded at הפניקס and כלל (manual amount required); no scope commission on hedge-in-trust (success fee instead).

## Still open (configurable, never guessed)

A calculation that needs one of these returns the lines it can prove and marks the rest `ממתין להחלטה`.

- Success-fee base for איביאי קרנות גידור 30%, הראל ק.ג בנאמנות 25%, מגדל קרנות גידור בנאמנות 25%. Scope for those rows is zero.
- Which calendar month an annual ongoing-deposit commission is paid.
- Whether הפניקס/אקסלנס is one institution or two, and whether מגדל שוקי הון is a separate institution from מגדל. Institution type is filled only where the current seed already states it (אלטשולר בית השקעות; הפניקס, כלל, הכשרה חברות ביטוח). Other institutions are seeded by name with type unset.

Reference totals from the sheet stay **unasserted until the sheet rows are transcribed**: monthly scope 54,237 ₪, monthly trailing 1,436 ₪. The pending test names those totals and skips. The הכשרה scope figure above may not match the workbook that produced those totals.

## Phase 1 — Settings and versioned rules

Shippable: settings data, pure resolver, Hebrew breakdown text. The live deal form still calls `calculateDealCommission` on the existing `commission_rules` rows.

**Schema** (`db/migrations/001_settings_rules.sql`)

- `institution_types` (name_he). Seed "בתי השקעות", "חברות ביטוח".
- Extend `manufacturers`: `institution_type_id` nullable, keep `manufacturer_type` in sync when the type is known so current deals keep resolving. Seed the full name list above. Rename the existing הפניקס display only after question 4 is answered; until then add "הפניקס/אקסלנס" only if it is not a duplicate of the existing הפניקס row — seed the existing four, plus the other names, and leave the duplicate question open in the UI.
- `products`: name_he, active, sort. Seed גמל והשתלמות, גמל להשקעה, חיסכון, סיכונים, פנסיה, ניהול תיקים. Map old `product_type` codes onto these rows in a `product_legacy_codes` table so current deals still display. Variants live in `product_variants` (הפקדות שוטפות, ניוד צבירה, קרן גידור בנאמנות), not as extra products.
- `client_sources`: הועבר מהחברה, גויס עצמאית.
- `client_statuses`: פעיל, לא פעיל, with a legacy key so `ACTIVE` / `INACTIVE` still load.
- `deal_kinds`: כסף חדש and מינוי סוכן with `counts_as_raise = true`; ניוד פנימי with `counts_as_raise = false`.
- `rate_rules` on an agreement version: product, optional variant, optional institution type, optional institution, kind (`scope`, `ongoing_deposits`, `trailing`, `success_fee`), rate type (`per_million`, `percent`, `fixed`, `none`), rate value, cap, calculation base (`aum`, `annual_deposits`, `premium`, or null), payment frequency, `is_exception`, `requires_manual_amount`. No rows for סיכונים.
- `partner_split_rules`: version, product nullable meaning all products, rate. Seed one confirmed row: all products, 50%. No source column. No coverage status.
- `clawback_rules`: version, `within_months` (seed 12), `percent` (seed 1). Applies to scope commission only. Leaving before the period claws back that percent; leaving on or after the period claws back nothing.
- `rule_decisions`: key (`scope_precedence`, `success_fee_base`, `annual_payment_month`, `phoenix_entity`, `migdal_entity`), status, optional value. Unique per tenant and version. Seed `scope_precedence` = `company_wins` with status `decided`. The other keys stay `open`. Do not seed `risk_base`.
- Seed the closed sheet rows into `rate_rules` for the open agreement version: scope per product × type, including חיסכון at חברות ביטוח 10,000 and the הכשרה company row at 9,000 ₪ per million (editable, pending final confirmation); pension exclusions; trailing annual rates 0.30% / 0.40% / 0.30% / 0.50% / 0.35%; ongoing-deposit 5% and 4% with the 2,000 ₪ cap; success-fee percents with a null base; portfolio, savings, and pension company amounts as company rows that win over the type row. גמל והשתלמות has type rows only. Trailing monthly is annual/12 inside the resolver, not a second stored rate.

**Resolver** (new module next to the current rules file; do not change `calculateNetCommission`'s result)

- Select version by date.
- Resolve one kind at a time. A company row wins over the type row when both match (`company_wins`). גמל והשתלמות has no company rows in the seed, so the type rate is used for every company. Cap applies to the annual amount (`min(deposits × rate, cap)`). Per-million is `agorot × rate_agorot_per_million / 100_000_000`. סיכונים with no row returns `noRule: true` and no amount.
- **Scope waterfall, one final rounding:** `net = round(grossInclVat × (1 − hqRate) × splitRate / (1 + vatRate))`. Breakdown steps follow that order. HQ and the split always apply because coverage is confirmed for all products.
- **Trailing waterfall, one final rounding:** `net = round(grossInclVat / (1 + vatRate))`. The breakdown does not include הוצאות מטה or חלק שותף.
- Breakdown object: Hebrew lines for base, rate, version date, company or type match, cap, and the waterfall steps that apply to that kind, plus any still-open decision (success-fee base, annual payment month). No arithmetic inputs left for the client to recompute. Client source is absent from the quote input.

**API** (Zod on the controller, `requireAuth`)

- `GET/POST/PATCH /api/settings/products|institutions|sources|statuses|deal-kinds`
- `GET /api/settings/versions` and `GET /api/settings/versions/:id`
- `POST /api/settings/versions` body `{ validFrom }` closes the current version the same way [agreements.service.ts](../Project/backend/src/modules/agreements/agreements.service.ts) already does, and copies rules forward. Editing a rate on the open version is allowed only when no deal snapshots that version; otherwise the API requires a new `validFrom`.
- `PUT /api/settings/versions/:id/rates` and `PUT .../splits` and `PUT .../clawback` and `PUT .../decisions`
- `POST /api/settings/quote` `{ productId, variantId?, institutionId, kind, dealDate, baseAgorot }` → breakdown. This is the new engine. `POST /api/commission/preview` stays on the old engine.

**Screens**

- New nav item "הגדרות" → `/settings`, same shell. Sections as cards: catalog (סיכונים listed with no rules), decided rules (split, trailing treatment, precedence, clawback period and percent, הכשרה 9,000 marked pending final confirmation), remaining open questions, rate table for the open version including editable company rates, version history (read-only). Hebrew labels from the shared map. Existing `/agreement` remains, including targets and the current rule list, so nothing disappears.

**Tests**

- Version chosen by deal date; a later version does not change a quote for an earlier date.
- הכשרה savings scope uses 9,000 ₪ per million, not the 10,000 type rate. Cap 2,000 on חיסכון הפקדות שוטפות. Per-million on 2,000,000 ₪ → 14,000 for a 7,000 rate.
- גמל והשתלמות at two different companies returns the same type rate.
- ניהול תיקים, חיסכון, and פנסיה: when a company row and a type row both match, the company row wins and the payload still shows the type row that was not used. A company with no company row falls through to the type rate.
- סיכונים returns `noRule` and no amount.
- Scope waterfall oracle, in agorot, for every product: 14,000 ₪ including VAT, HQ 10%, split 50%, VAT 18% → 5,338.98 ₪. Breakdown order is HQ, then split, then VAT extraction.
- Trailing waterfall: 1,180 ₪ including VAT at 18% → 1,000 ₪, with HQ and the partner split unused. The same 1,180 ₪ run as scope would not equal 1,000 ₪.
- Clawback seed is 12 months and 100%, and a later version does not change the rule selected for an earlier date.
- Supertest: unauthenticated settings routes return 401. RLS test, skipped without `DATABASE_URL`: tenant A cannot read tenant B's products, rates, or decisions.

**Acceptance.** Settings CRUD and history work. Existing deal create, absorb, and dashboard numbers are unchanged. `npm test` passes.

## Phase 2 — Clients

**Schema.** Nullable ID ciphertext columns (import has no ID). Columns: phone, email, joined_on, source_id, status_id, notes, last_contact_on, next_contact_on, needs_review, review_reason, merged_into_client_id. `client_import_batches` and `client_import_lines` (raw name, normalized name, client_id, line number). Review patterns in `review_name_patterns` seeded with a family marker and a single-token rule, editable later from Settings.

**Behavior.** List search, filter (source, status, needs review), sort (name, age, joined date). Age is computed in the backend from `birth_date` in `Asia/Jerusalem`. Create/update use the new fields; ID still encrypted when present. Source is stored and shown for reporting only; no commission API reads it. Import of `.xlsx`: group by normalized name (trim, collapse spaces); repeated name → one client and several lines. Blank names are skipped and counted. A name matching a review pattern sets `needs_review`. Re-import of the same batch hash is a no-op. Merge moves line pointers to the surviving client, sets `merged_into_client_id`, and does not delete the row. Export `.xlsx` of the filtered list, without national ID.

**API.** Extend `GET/POST/PATCH /api/clients` with query `q`, `sourceId`, `statusId`, `needsReview`, `sort`. `GET /api/clients/:id`. `POST /api/clients/import` (multipart). `POST /api/clients/:id/merge`. `GET /api/clients/export`.

**Screens.** Rebuild the clients list on the current card/table styles: search, filters, age, source label, review flag. Client card drawer for edit. Import summary (created, reused, skipped, needs review). Merge picker. Export button. `/clients` stays the route.

**Tests.** Idempotent import of a fixture with a repeated name, a family name, a single token, and a blank row. Merge keeps one survivor and is tenant-scoped. Export columns are Hebrew headers. RLS: tenant B gets an empty list. Existing create-with-ID still works.

**Acceptance.** The sample shape (one name column, duplicates, partial names) imports cleanly on the fixture. Real workbook stays untracked.

## Phase 3 — Products and assets per client

**Schema.** `client_assets`: client, institution, product, optional variant, track name, managed_by_me boolean, opened_on. `client_asset_balances`: asset, as_of date, balance agorot, management_fee_rate, monthly_deposit agorot. Insert-only history; a new reading never updates the previous row. Unique `(asset_id, as_of)`.

**Behavior.** Current balance is the latest `as_of`. Client card totals "בניהולי" and "לא בניהולי" are sums of those latest balances, computed in the backend. Phase 2 import lines can be attached to an asset later; this phase does not auto-create assets from names.

**API.** `GET/POST /api/clients/:id/assets`, `POST /api/assets/:id/balances`, `GET /api/assets/:id/balances`.

**Screens.** Asset list and balance history on the client card. Two total figures. Form fields use catalog names from Settings.

**Tests.** Two readings on different dates keep both rows; the total uses the latest. Managed and external totals are separate. A balance update does not change an older row. RLS on both tables.

**Acceptance.** Client card shows both totals. Existing deals are untouched.

## Phase 4 — Deals and commissions

**Schema.** On `deals`: `product_id`, `variant_id`, `deal_kind_id`, `asset_id` nullable, `received_agorot`, `calculation_snapshot jsonb` (version id, rule ids, decision statuses, breakdown lines, amounts). Keep the current numeric commission columns filled from the snapshot so the existing dashboard still reads them. `counts_as_raise` is copied from the deal kind onto the snapshot. Internal transfer still gets a commission quote; it is excluded only from raise totals. `commission_lines`: deal, kind (`scope`, `trailing`, `clawback`), signed amount including VAT, signed agent net, `source_line_id` nullable, `left_on` nullable, clawback rule snapshot. A clawback line is negative and points at the original scope line. No physical delete.

**Behavior.** Cut the deal preview and create path over to the Phase 1 resolver. The quote ignores client source. Snapshot is written once at create and again at absorb, using the deal date (or absorb date when that is already the spec's rule for absorbed deals — keep the current choice in [specification.md](specification.md) section 3: absorbed deals use the intake date). Scope lines use the HQ → split → extract-VAT waterfall. Trailing lines extract VAT only. Received amount is entered by the user. Remaining = recognized scope including VAT minus received, computed in the backend. Annual ongoing-deposit commission stores the annual amount and an expected payment date only when `annual_payment_month` is set; otherwise the line says the date is not configured. Trailing expected monthly = annual trailing / 12. סיכונים can be saved only with an explicit manual scope amount, because the catalog product has no rule. "הלקוח עזב" takes a leave date. If leave date is before deal date plus the versioned `within_months` (seed 12), insert a negative scope line for 100% of that deal's scope commission, linked to the original scope line, using the clawback rule valid on the deal date. If the elapsed time is 12 months or more, insert nothing and return that no clawback applies. Trailing lines are left as they are.

**API.** Extend `POST /api/commission/preview` and deal create/patch to the new ids, still accepting the legacy product type during the transition. Response includes `breakdown` lines. `PATCH /api/deals/:id/receipt` `{ receivedAgorot }`. `POST /api/deals/:id/client-left` `{ leftOn }` creates the clawback line or records that none applies.

**Screens.** Deal form: kind, product, institution, amount, separate base when the rule needs deposits or a premium. Panel "איך חושב?" with the breakdown. Scope breakdown shows HQ, partner split, then VAT extraction. Trailing breakdown shows VAT extraction only. Show scope, trailing, agency share, my share, received, remaining. Block save when the quote is blocked by a still-open decision (success-fee base), with the Hebrew reason. Do not block because of partner-split coverage. Action "הלקוח עזב" on the deal, showing the clawback line when one is created. Legacy deals without a new snapshot still render from the old columns.

**Tests.** Table-driven cases for every closed seed rule (per-million, 5% and 4% with cap, הכשרה savings scope 9,000, pension exclusion requires manual amount, hedge scope 0, company rate wins for ניהול תיקים / חיסכון / פנסיה, גמל והשתלמות ignores company). Trailing monthly = annual / 12, and trailing net extracts VAT only. Scope net on the same gross amount still applies HQ and the 50% split. A success-fee quote with no base stays blocked. A rate version dated after the deal does not change the snapshot. Internal transfer has `countsAsRaise: false`. Receipt remaining balance. Client left 11 months after the deal date creates a negative scope line equal to 100% of the scope commission and linked to it. Client left 12 months after the deal date, and any later date, creates no clawback line. A clawback rule version dated after the deal does not change that result. The sheet simulation test stays skipped and documents 54,237 and 1,436. Existing `calculateNetCommission` unit tests stay green.

**Acceptance.** A new deal shows a breakdown whose numbers match the seed table, including the scope waterfall and the trailing VAT-only net. "הלקוח עזב" before 12 months adds a linked negative scope line; from 12 months it does not. Old deals still open and still reconcile.

## Phase 5 — Tasks

**Schema.** `tasks`: client, optional asset, kind (call, meeting, follow-up, retention — rows in `task_kinds`, seeded), title, due_on, done_at nullable. No physical delete; done is a timestamp.

**API.** `GET /api/tasks?due=today|overdue|upcoming`, `POST/PATCH /api/clients/:id/tasks`.

**Screens.** Tasks on the client card. A "היום" list (today plus overdue). Completing a task can set the client's `last_contact_on` to today; `next_contact_on` becomes the next open due date. Both writes happen in the backend.

**Tests.** Today list includes overdue and excludes future and done tasks. Timezone `Asia/Jerusalem`. RLS. Completing a task updates last contact.

**Acceptance.** From a client card the user can add a call due today and see it on the today list.

## Phase 6 — Pilot dashboard

Replace the home numbers with backend aggregates, each card linking to a filtered list. Keep the current shell and chart styling. Keep the existing discrepancy strip and target bars working off current deal data so the old dashboard behavior is not dropped in the same change without a fallback: if a deal has no new snapshot, raise and scope fall back to the current recognized columns.

**Cards.** Assets under management (latest managed balances), client count, raises this month and year-to-date (exclude internal transfers and base-portfolio clients, matching the current target rule), net raise (raises minus withdrawals already stored on `financial_events` when present; otherwise raises only, labeled so), scope income, monthly trailing, today's tasks.

**API.** Extend `GET /api/dashboard` with these fields and the filter query each card should open (`/deals?month=`, `/clients`, `/tasks?due=today`). Aggregates are SQL, not frontend sums.

**Tests.** Fixture of two deals, one internal transfer, one external asset: counts and sums match, transfer excluded from raises, external balance excluded from AUM. Empty month is zero. RLS.

**Acceptance.** Every card navigates to the filtered list. A month with no deals shows zeros.

## Later, not in this pilot

Sales pipeline / Kanban, retention screen with frequency alerts, goals and forecasts beyond the targets already on the agreement screen, expenses and profitability, institution report upload and reconciliation beyond the current match / discrepancy actions, meetings billing. Clawback of scope commission inside 12 months is in Phase 4, not here.

## Review gate

Phase 1 starts only when that phase is approved. Each phase ends with `npm test` passing and, for UI phases, a browser pass of the new flow on desktop and a narrow viewport.
