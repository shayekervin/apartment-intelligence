# Apartment Intelligence

Independent Dallas–Fort Worth locators use the private workspace to review inquiries, match checked floor plans, share comparisons, record tours and track commissions. Renters can search and respond through their locator’s public pages without creating an account.

## Run the fictional pilot

The [20-minute locator exercise](docs/PILOT_WALKTHROUGH.md) uses two fictional renters and three test communities. It runs on one computer. It requires no hosted database, paid services or external communication.

Use an isolated checkout without any service credentials, database overrides or local environment files. Node 24 and pnpm 11 were used for verification. From the project root run

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm pilot
```

In an already prepared checkout use just `pnpm pilot`. Keep the terminal open. It prints a one-run password for `alex@example.invalid`, the [locator sign-in](http://localhost:3100/login) and [renter search](http://localhost:3100/search/alex). Use Chrome on the same machine. Follow the walkthrough in two separate windows. Never enter real renter information or send anything from this exercise.

Each start binds the production build to loopback, generates a new signing key and seeds a new embedded PostgreSQL database in an ignored `.data/pilot-<uuid>/pg` directory. Public signup is closed. Ctrl+C stops that server. Prior runs stay on disk and are never selected by the next launch. A new run starts empty of leads. Set `PILOT_PORT` if port 3100 is occupied.

## Verify or develop

```sh
pnpm lint && pnpm test && pnpm build
pnpm pilot:browser
```

Lint runs the TypeScript compiler. Tests include Vitest, PostgreSQL integration tests and the Node enrichment suite. The browser command runs Playwright against its own isolated production server. Supply `CHROMIUM_PATH` if Chromium is outside `/usr/bin/chromium` and no compatible Playwright browser is installed. Results default to `.data/evidence`. Set `PILOT_EVIDENCE` for a separate directory.

`pnpm dev` runs the ordinary app. Without hosted credentials it defaults to `.data/pglite`. Demo seed records are excluded from real matching. A production local server outside the practice runner needs a private `LOCAL_AUTH_JWT_SECRET` of at least 32 bytes. Review the [architecture](docs/ARCHITECTURE.md) before configuring any external provider.

## Evidence and reference

- [Pilot QA and release decision](docs/PILOT_QA.md) and [security review](REVIEW.md)
- [Product requirements](docs/PRODUCT_REQUIREMENTS.md), [official design standard](docs/UI_UX_DESIGN_STANDARD.md) and [implementation status](docs/DEVELOPMENT_ROADMAP.md)
- [Database and ownership](docs/DATABASE_SCHEMA.md), [security](docs/SECURITY.md) and [matching](docs/AI_WORKFLOWS.md)
- [Changelog](docs/CHANGELOG.md), [directory policy](docs/independent-directory-policy.md) and [historical provider handoff](docs/PROVIDER_HANDOFF.md)

The pilot branch contains a forward migration. A Git merge or web build cannot establish the migration state of a hosted database. No hosted changes are part of the local exercise.
