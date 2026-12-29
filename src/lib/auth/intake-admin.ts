import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { withSystemAuthDb } from "@/lib/db";
import { isSupabaseServerConfigured } from "@/lib/supabase/server";
import {
  AdminBoundaryConfigError,
  createSupabaseAdminClient,
} from "@/lib/supabase/admin";

/**
 * Database access granted only after the intake-admin guard passes.
 * - SupabaseClient: cloud admin client (service role).
 * - "local-admin": local PGlite owner/system context (local equivalent of the service role).
 */
export type CatalogAdminDb = SupabaseClient | "local-admin";

export type IntakeAdminGuard =
  | { ok: true; authUserId: string; db: CatalogAdminDb }
  | { ok: false; status: 401 | 403 | 503 };

/**
 * Checks intake.admins for the given auth user id, which must come from the
 * server session. Any error or non-true result means "not an admin".
 * Throws AdminBoundaryConfigError when the cloud admin key is missing.
 */
export async function isIntakeAdmin(authUserId: string): Promise<boolean> {
  if (!authUserId) return false;
  if (!isSupabaseServerConfigured()) {
    const result = await withSystemAuthDb((tx) =>
      tx.query<{ ok: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM intake.admins WHERE user_id = $1) AS ok",
        [authUserId]
      )
    );
    return result.rows[0]?.ok === true;
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("intake_admin_check", {
    p_user: authUserId,
  });
  if (error) {
    console.error("Intake admin check failed", error);
    return false;
  }
  return data === true;
}

/**
 * Guard for shared catalog writes and intake review.
 * 401: no session. 403: signed in but not an intake admin (or check failed).
 * 503: cloud admin boundary not configured.
 */
export async function requireIntakeAdmin(): Promise<IntakeAdminGuard> {
  const session = await getCurrentAgentSession();
  if (!session?.authUserId) return { ok: false, status: 401 };
  const authUserId = session.authUserId;
  const local = !isSupabaseServerConfigured();
  try {
    if (!(await isIntakeAdmin(authUserId))) return { ok: false, status: 403 };
  } catch (err) {
    if (err instanceof AdminBoundaryConfigError) {
      console.error("Catalog admin boundary unavailable", err);
      return { ok: false, status: 503 };
    }
    console.error("Intake admin check failed", err);
    return { ok: false, status: 403 };
  }
  if (local) return { ok: true, authUserId, db: "local-admin" };
  try {
    return { ok: true, authUserId, db: createSupabaseAdminClient() };
  } catch (err) {
    if (err instanceof AdminBoundaryConfigError) return { ok: false, status: 503 };
    throw err;
  }
}

/** Generic denial responses for API routes. */
export function intakeAdminDeniedResponse(status: 401 | 403 | 503): NextResponse {
  if (status === 401) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (status === 503) {
    return NextResponse.json({ error: "Service unavailable." }, { status: 503 });
  }
  return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}
