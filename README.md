# Advisor360

An independent book for a financial advisor who originates business inside a partnership and needs to prove that assets, scope commissions, and ongoing fees match the partner’s system.

[עברית](README.he.md) · [Specification](docs/specification.md) · [Code layout](Project/README.md)

The partner’s platform remains their book of record. **Advisor360** is the advisor’s own book: every deal is stored locally, calculated from a dated agreement version, and then checked against the partner. A later change to the partnership terms does not rewrite a fee that was already recognized.

## Pilot

The first version is a control tool, not a CRM.

- Active assets under management, split into a base book and partnership recruitment
- Scope commission that landed in the advisor’s pocket this month, after VAT, headquarters overhead, and the partnership split
- Ongoing commission added with this month’s book, plus the annualized pace
- Monthly and yearly recruitment targets, completion, deal count, and average scope fee
- Book value by manufacturer, in shekels and in percent
- A client with many products across manufacturers
- A deal recorded as an expectation, absorbed at the final amount, then marked matched or discrepant

Meetings, the 24-month clawback radar, split absorption, and operational CRM are specified and deliberately left for a later phase.

## How a deal moves

1. The advisor records the client, manufacturer, product, and expected amount. The engine previews the fee from the agreement version in force on that date.
2. When the manufacturer finishes, the advisor confirms the amount actually absorbed. Assets and the recognized fee update together, and the numbers are frozen on the deal.
3. The advisor compares the result with the partner’s system and marks it matched, or marks a discrepancy and writes a note.
4. A new agreement version applies only to deals absorbed after it takes effect.

## Architecture

The interface and the domain are separate. Commission rules can be read and tested without rendering a screen.

```mermaid
flowchart LR
  web[Next.js_frontend]
  api[Express_API]
  controller[Controllers]
  service[Services]
  model[Models]
  db[Neon_Postgres]

  web --> api
  api --> controller
  controller --> service
  service --> model
  model --> db
```

- **Frontend.** Next.js, React, and TypeScript. Hebrew, right-to-left, mobile-first, installable as a PWA, deployed on Vercel. Sign-in is a phone number and a password, with `autocomplete="username"` and `autocomplete="current-password"`, so iOS Keychain and Face ID can fill the form inside the PWA. Screens collect input and render the ledger. They do not own the fee rules.
- **API.** A separate Node.js service on Express and TypeScript.
- **Controllers.** Accept the request, validate it with Zod, and read the tenant from the server session. The client never sends `tenant_id`.
- **Session.** One seeded user, and no open registration. The password is stored as a hash. The API issues a long-lived `HttpOnly` `Secure` cookie, so the advisor signs in once on the phone and stays signed in.
- **Services.** Select the agreement version, apply the commission rules, build dashboard figures, and snapshot the result onto the deal.
- **Models.** Persist clients, deals, manufacturers, agreement versions, and rules with SQL through `pg`.
- **Database.** Neon Postgres. Every tenant table carries `tenant_id`. Each transaction starts with `set_config('app.tenant_id', ..., true)`, and row-level security is forced. The API connects as `shadow_app`, a login role without `BYPASSRLS`. Migrations connect as the owner role. A query without the tenant context returns nothing.
- **Tests.** Vitest covers the commission engine. Vitest and Supertest cover the API.

One advisor uses the pilot. The same schema can open a second paying tenant without a structural change.

## Repository

```text
README.md                 English introduction
README.he.md              Hebrew introduction
docs/specification.md     product and calculation spec
Project/                  application code
Project/frontend/         interface, created when the UI is built
Project/backend/          Express API, created when the service is built
```

The application is not scaffolded yet. `Project/README.md` describes the module layout that the API will follow: one folder per domain, with a controller, a service, and a model kept apart.

## Database roles

Neon’s owner role has `BYPASSRLS`, so forced row-level security does not apply to that connection. The API must use a separate role.

1. In the Neon SQL editor, connected as the owner, run `npm run migrate` from a machine that has `MIGRATION_DATABASE_URL` set to the owner connection string. The migration `006_runtime_role.sql` creates `shadow_app` with `LOGIN` and `NOBYPASSRLS`, and grants only what requests need. It does not set a password.
2. Still as the owner, set a password that is not committed anywhere:

```sql
ALTER ROLE shadow_app WITH LOGIN PASSWORD 'choose-a-long-password';
```

3. Copy the Neon connection string. For the API, change the user to `shadow_app` and the password to the one you just set. Leave `sslmode=require`.
4. In Vercel, leave `DATABASE_URL` as the Neon integration sets it. That value cannot be edited. Set `APP_DATABASE_URL` to the `shadow_app` connection string and `MIGRATION_DATABASE_URL` to the owner string. Redeploy the API. The process log names the variable it used (`APP_DATABASE_URL` or `DATABASE_URL`) and the connected role, and never prints the URL. `GET /api/health/db` returns `{ "role": "shadow_app" }`. It is unauthenticated and limited to 30 requests a minute per address.
5. Run migrations with the owner URL only (`MIGRATION_DATABASE_URL=... npm run migrate` in `Project/backend`). Migrate does not read `APP_DATABASE_URL`. When `MIGRATION_DATABASE_URL` is unset it still falls back to `DATABASE_URL` and prints a warning. Local development can keep a single owner URL in `DATABASE_URL` until the runtime role exists, then set `APP_DATABASE_URL` to `shadow_app`.

Playwright keeps using `E2E_DATABASE_URL`, a local database whose name contains `e2e` or `test`. That URL is the owner of the test database, not the Neon owner.

## End-to-end tests

Playwright covers the Phase 3–4 flows and the main screens on a desktop Chromium project (1440×900) and an iPhone WebKit project. It never connects to the database in `Project/backend/.env`.

```bash
docker run -d --name shadow-ledger-e2e \
  -e POSTGRES_USER=e2e -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=shadow_ledger_e2e \
  -p 54329:5432 postgres:16
export E2E_DATABASE_URL=postgresql://e2e:e2e@127.0.0.1:54329/shadow_ledger_e2e
cd Project/frontend
npm run test:e2e
```

`npm run test:e2e:ui` opens Playwright UI mode. The HTML report is written to `Project/frontend/playwright-report/`. Open it with `npx playwright show-report` from `Project/frontend`.

Global setup migrates that database, seeds settings, creates a synthetic tenant with clients named `לקוח בדיקה 1` and `לקוח בדיקה 2`, signs in once, and reuses the saved session. It does not read `Project/backend/data/import/`.

## Status

Specification and repository layout. The Next.js app and the Express API are the next build, and they are not part of this commit.

## Disclaimer

Advisor360 is a private reconciliation tool for the advisor’s own book. It does not provide investment advice, it does not execute trades, and it is not a regulated advisory platform.
