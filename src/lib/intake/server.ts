import { createSupabaseServerClient } from "@/lib/supabase/server";
import { withTenantDb } from "@/lib/db";

export async function intake<T>(
  user: string,
  action: string,
  payload: object = {},
): Promise<T> {
  const client = await createSupabaseServerClient();
  if (action === "rentcast") {
    if (client) {
      const { data, error } = await client.rpc("rc_review", { q: payload });
      if (error) throw Error("Listing review unavailable");
      return data as T;
    }
    return withTenantDb(
      user,
      async (tx) =>
        (
          await tx.query<{ result: T }>(
            "select public.rc_review($1::jsonb) result",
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
    return await intake<boolean>(user, "access");
  } catch {
    return false;
  }
}
