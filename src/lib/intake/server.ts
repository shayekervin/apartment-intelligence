import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { withSystemAuthDb, withTenantDb } from "@/lib/db";
import { isIntakeAdmin, type CatalogAdminDb } from "@/lib/auth/intake-admin";

export async function intake<T>(
  user: string,
  action: string,
  payload: object = {},
  adminDb?: CatalogAdminDb,
): Promise<T> {
  const review = action === "rentcast" || action === "inventory";
  const fn = action === "inventory" ? "inventory_review" : "rc_review";

  // Admin boundary: only reached after the intake-admin guard passed.
  if (adminDb === "local-admin") {
    return withSystemAuthDb(
      async (tx) =>
        (
          await tx.query<{ result: T }>(
            review
              ? `select public.admin_${fn}($1::uuid,$2::jsonb) result`
              : "select public.admin_provider_intake($1::uuid,$2,$3::jsonb) result",
            review
              ? [user, JSON.stringify(payload)]
              : [user, action, JSON.stringify(payload)],
          )
        ).rows[0].result,
    );
  }
  if (adminDb) {
    const admin: SupabaseClient = adminDb;
    const { data, error } = review
      ? await admin.rpc(`admin_${fn}`, { p_actor: user, q: payload })
      : await admin.rpc("admin_provider_intake", {
          p_actor: user,
          action,
          payload,
        });
    if (error) {
      throw Error(review ? "Listing review unavailable" : "Data operation unavailable");
    }
    return data as T;
  }

  const client = await createSupabaseServerClient();
  if (review) {
    if (client) {
      const { data, error } = await client.rpc(fn, { q: payload });
      if (error) throw Error("Listing review unavailable");
      return data as T;
    }
    return withTenantDb(
      user,
      async (tx) =>
        (
          await tx.query<{ result: T }>(
            `select public.${fn}($1::jsonb) result`,
            [JSON.stringify(payload)],
          )
        ).rows[0].result,
    );
  }
  if (client) {
    const { data, error } = await client.rpc("provider_intake", {
      action,
      payload,
    });
    if (error) throw Error("Data operation unavailable");
    return data as T;
  }
  return withTenantDb(
    user,
    async (tx) =>
      (
        await tx.query<{ result: T }>(
          "select public.provider_intake($1,$2::jsonb) result",
          [action, JSON.stringify(payload)],
        )
      ).rows[0].result,
  );
}
export async function canManage(user: string) {
  try {
    return await isIntakeAdmin(user);
  } catch {
    return false;
  }
}
