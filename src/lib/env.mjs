/** @typedef {Record<string, string | undefined>} Environment */

/**
 * @param {string} name
 * @param {Environment} [env]
 */
export function requireEnvironmentValue(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}.`);
  }
  return value;
}

/** @param {Environment} [env] */
export function getLocalDatabaseUri(env = process.env) {
  if (env.NODE_ENV === "test" && env.PAI_TEST_DB_URI?.trim()) {
    return env.PAI_TEST_DB_URI.trim();
  }
  return requireEnvironmentValue("PAI_DB_URI", env);
}

/**
 * Called while loading Next.js server configuration and at server registration.
 * @param {Environment} [env]
 */
export function validateServerEnvironment(env = process.env) {
  requireEnvironmentValue("LOCAL_AUTH_JWT_SECRET", env);

  // This branch-specific Vercel preview is only a disposable fixture build.
  // Empty overrides must win over inherited production/paid service settings.
  if (env.PAI_ISOLATED_PREVIEW === "1") {
    if (env.VERCEL_ENV !== "preview" || env.PAI_DB_URI !== "memory://") {
      throw new Error("Isolated preview requires preview environment and memory-only database.");
    }
    for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY", "OPENAI_API_KEY", "RESEND_API_KEY",
      "FEED_HOUSINGFEED", "FEED_RENTCAST", "CRON_SECRET", "PAI_TEST_DB_URI"]) {
      if (env[key]) throw new Error(`Isolated preview must not configure ${key}.`);
    }
    return;
  }

  if (env.NEXT_PUBLIC_SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()) {
    requireEnvironmentValue("NEXT_PUBLIC_SUPABASE_URL", env);
    requireEnvironmentValue("NEXT_PUBLIC_SUPABASE_ANON_KEY", env);
  } else {
    getLocalDatabaseUri(env);
  }
}
