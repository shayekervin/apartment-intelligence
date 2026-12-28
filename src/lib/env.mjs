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

  if (env.NEXT_PUBLIC_SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()) {
    requireEnvironmentValue("NEXT_PUBLIC_SUPABASE_URL", env);
    requireEnvironmentValue("NEXT_PUBLIC_SUPABASE_ANON_KEY", env);
  } else {
    getLocalDatabaseUri(env);
  }
}
