# Required startup configuration

Environment configuration is now required, including for local development.
This supersedes the earlier optional-local-configuration instructions in README.
Next.js checks these settings while loading its configuration (including builds)
and at server registration, and reports the missing
variable by name. Blank or whitespace-only values count as missing.

- Set `LOCAL_AUTH_JWT_SECRET` to a private, randomly generated value of at least
  32 characters when running in local database mode (including isolated
  previews). It is not required when Supabase cloud mode is configured. The
  example file deliberately leaves it empty. Generate at least 32 random bytes;
  never commit the value or reuse it between environments.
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

## Password reset

Set `NEXT_PUBLIC_APP_URL` to the application's canonical origin (HTTPS in
production). Reset emails redirect to `${NEXT_PUBLIC_APP_URL}/reset-password`.
In Supabase Auth URL Configuration, set the Site URL and allowlist that exact
redirect URL for each intended environment. Enable/configure Auth email delivery
(custom SMTP for production), and ensure the Reset Password template uses the
Supabase confirmation link. Supabase Auth controls its recovery-link expiration.

The request endpoint schedules account lookup and delivery with Next.js `after()`;
valid known and unknown emails receive the same success body/status before that
work starts. Delivery errors are logged without addresses, tokens, or provider
response bodies. This removes account-dependent work from response latency; it
does not promise identical network timing.

Background Supabase requests use a stateless implicit-flow client because a
post-response callback cannot set PKCE verifier cookies. The page handles
recovery-session fragments and PASSWORD_RECOVERY events. It also supports PKCE
`code` links when the browser already holds the corresponding verifier (open
those links in the initiating browser). Links without a valid recovery session
or code are rejected; an unrelated existing session alone does not enable the form.

In local database mode, 32 random bytes form the reset capability. Only its
SHA-256 hash is stored in `auth.users.reset_token`, with a one-hour expiry.
A single conditional UPDATE replaces the bcrypt password hash and clears both
reset fields, preventing concurrent or subsequent reuse. Requesting a new link
replaces the old one. Local links carry the token in a URL fragment to avoid
server access logs. Legacy plaintext reset tokens are not accepted.

Local-mode delivery requires `RESEND_API_KEY` and a verified `RESEND_FROM_EMAIL`
for production. Configure these for Vercel **Production**, not only Preview.
Without Resend, non-production logs the link server-side for development;
production logs only an unconfigured-delivery warning and sends nothing while
still returning generic success. Production local-mode reset is unusable until
email delivery is configured. Supabase mode uses Supabase Auth email delivery,
not Resend configured in this application.

Before release, manually exercise Supabase recovery-email and PKCE links,
including expired/reused links, and local-mode Resend delivery in preview.
