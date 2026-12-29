import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Thrown when the server-only admin boundary is required but
 * SUPABASE_SERVICE_ROLE_KEY (or the Supabase URL) is not configured.
 * Routes map this to 503.
 */
export class AdminBoundaryConfigError extends Error {
  constructor() {
    super("Catalog admin boundary is not configured");
    this.name = "AdminBoundaryConfigError";
  }
}

/**
 * Server-only Supabase client authenticated with the service role key.
 * It bypasses RLS, so callers must pass the intake-admin guard first.
 * Never import this module from a client component.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(
      "Catalog admin boundary unavailable: SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL is not configured."
    );
    throw new AdminBoundaryConfigError();
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
