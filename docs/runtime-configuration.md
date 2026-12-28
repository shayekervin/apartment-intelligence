# Required startup configuration

Environment configuration is now required, including for local development.
This supersedes the earlier optional-local-configuration instructions in README.
Next.js checks these settings while loading its configuration (including builds)
and at server registration, and reports the missing
variable by name. Blank or whitespace-only values count as missing.

- Set `LOCAL_AUTH_JWT_SECRET` to a private, randomly generated value in every
  environment. The example file deliberately leaves it empty. Generate at least
  32 random bytes; never commit the value or reuse it between environments.
- For Supabase, set both `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Partial cloud configuration is an error.
- For embedded PostgreSQL, explicitly set `PAI_DB_URI=./.data/pglite` (or another
  persistent directory). No database directory is selected automatically.
  `memory://` is available for intentionally temporary databases. Existing
  automated tests use `PAI_TEST_DB_URI`, honored only with `NODE_ENV=test`.

Keep configuration in the deployment environment or an untracked `.env.local`.
When running database scripts directly, supply `PAI_DB_URI` in their environment.
Changing the signing secret invalidates existing local sessions; people must
sign in again. No existing data is moved or deleted.

## Vercel Cron and intake feeds

These settings are optional for app startup and are not required by startup
validation. Configure them in the deployment environment to use `/api/intake/sync`.

- `CRON_SECRET`: a private secret of at least 24 characters. The sync route returns
  `401` when it is missing, shorter than 24 characters, or the request's
  `Authorization: Bearer <CRON_SECRET>` header does not match.
- `FEED_HOUSINGFEED` and `FEED_RENTCAST`: per-provider feed configurations read by
  `/api/intake/sync` for scheduled providers. Each value is a JSON object with an
  authorized HTTPS feed `url`, not a bare URL string. For example:
  `{"url":"https://provider.example/feed","format":"json"}`. Optional fields are
  `format` (`json`, the default, or `csv`), `items` (a dot-separated JSON array
  path), and `header` plus `secret` (both must be supplied together). Supported
  header names are `Authorization`, `X-Api-Key`, and `Api-Key`. Keep feed secrets
  server-only and configure only providers you intend to schedule.

After cron authorization, the route also requires `NEXT_PUBLIC_SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY`; it returns `503` if either is missing. These route
requirements do not make cron or feed settings mandatory for the rest of the app.
