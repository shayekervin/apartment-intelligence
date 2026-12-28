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
