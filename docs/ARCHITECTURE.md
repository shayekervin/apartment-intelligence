# Architecture

Apartment Intelligence uses the Next.js 15 App Router, TypeScript and Tailwind with shared React primitives. Server pages and Node route handlers call domain services. The browser never needs privileged database credentials. Inter is bundled locally.

| Entry | Data path | Result |
| --- | --- | --- |
| `/search/[agentSlug]` | `concierge.ts` → `ai-locator.ts` → `renter-choices.ts` | Guided or conversational search, explicit opt-in and a date-only request |
| `/dashboard/*` | `requireAgentSession` → `crm.ts`, `properties.ts`, `comparisons.ts`, `commissions.ts`, `dashboard.ts` | Owner-scoped workspace and separate administrative controls |
| `/comparisons/[shareToken]` | Shared-report RPC → current eligible plans → generated cost details | Public report, reactions and comments |
| `/tours/[passportToken]` | Passport RPC with an explicit projection | Appointment state, directions and completed-visit feedback |
| `/dashboard/coverage` | Intake permissions and inventory review | Restricted evidence, independent publication and plan checks |

## Identity and storage

- The default local store is persistent PGlite under `.data/pglite`. `src/lib/db` applies the repository SQL in order and bootstraps local auth primitives. Tenant transactions set the local PostgreSQL role to `authenticated` and the JWT subject to the signed-in user. Public queries use `anon`. System access handles bootstrap, identity and test setup.
- `pnpm pilot` starts a new loopback instance with `PAI_PRIVATE_PILOT=1`, a dedicated `PAI_TEST_DB_URI` and generated local credentials. Its seed runs the inventory review procedure, then attaches fictional booking policies and private terms. The reviewer has no usable login. Ordinary locators cannot publish inventory. No data is imported into the real directory.
- Hosted mode uses `src/lib/supabase/server.ts` with Supabase Auth and PostgREST when both public Supabase settings exist and there is no test database override. Cookie refresh happens in middleware. Every private page and API verifies identity on the server. Local testing exercises the SQL policies without exercising hosted grants, gateway configuration, provider authentication or deployment.
- The [provider handoff](PROVIDER_HANDOFF.md) records differing hosted migration history. Compare actual schemas and test forward-only changes on an isolated copy before approving any hosted rollout. Never infer hosted state from migration filenames.

## Transaction boundaries

The lead RPC creates the inquiry and its linked records together. The server recomputes choices on submission. Booking evidence, lifecycle checks, slot uniqueness and linked-deal checks run in PostgreSQL. A requested date uses a midday timestamp internally. Only a confirmed appointment has a property-approved time. See `src/lib/tour-time.ts` for Central time and due dates.

The local lease write also updates the client. Hosted writes use separate calls and renewal tasks are follow-up operations. Verify partial-failure handling before relying on a hosted ledger. Invoice printing, recording a status and collecting actual payment are separate actions. Optional email and OpenAI integrations remain disabled during practice.

See [database ownership](DATABASE_SCHEMA.md), [AI workflows](AI_WORKFLOWS.md), [security](SECURITY.md) and [QA](PILOT_QA.md).
