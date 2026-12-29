import { getCurrentAgentSession } from "@/lib/auth/service";
import { intake } from "@/lib/intake/server";
import { requireIntakeAdmin } from "@/lib/auth/intake-admin";
import { normalize, maxBytes, type Config } from "@/lib/intake/normalize";
import { z } from "zod";
export const dynamic = "force-dynamic";
const denied = () => Response.json({ error: "Access denied" }, { status: 403 });
const id = z.string().uuid();
const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("inventory"),
    query: z.discriminatedUnion("op", [
      z.object({ op: z.literal("list") }),
      z.object({ op: z.literal("revoke"), site: z.string().max(256) }),
      z.object({
        op: z.literal("verify"),
        site: z.string().max(256),
        name: z.string().max(150),
        street: z.string().max(200),
        confirmed: z.literal(true),
        reference: z.string().trim().min(12).max(500).optional(),
        expiry: z.string().datetime().optional(),
        layout: z.string().trim().min(1).max(120),
        beds: z.number().int().min(0).max(10),
        baths: z.number().min(0.5).max(10),
        rent: z.number().int().positive().max(50000),
      }),
    ]),
  }),
  z.object({
    action: z.literal("rentcast"),
    query: z.discriminatedUnion("action", [
      z.object({
        action: z.literal("sites"),
        city: z.string().max(80),
        search: z.string().max(100),
        housingfeed: z.boolean().optional(),
        identity: z
          .enum(["", "candidate", "conflict", "permit", "missing"])
          .optional(),
        pending: z.enum(["yes", ""]),
        offset: z.number().int().min(0).max(1000000),
      }),
      z.object({
        action: z.literal("units"),
        site: z.string().min(1).max(256),
        offset: z.number().int().min(0).max(1000000),
      }),
      z.object({
        action: z.literal("link"),
        site: z.string().min(1).max(256),
        property: id,
      }),
    ]),
  }),
  z.object({
    action: z.literal("review"),
    id,
    choice: z.union([id, z.literal("reject"), z.literal("separate")]),
  }),
  z.object({ action: z.literal("keep"), id }),
  z.object({ action: z.literal("detail"), id }),
  z.object({
    action: z.literal("report"),
    group: z.enum(["city", "zip", "neighborhood"]),
    area: z.string().max(120),
    issue: z.string().max(64),
    provider: z.string().max(64),
    offset: z.number().int().nonnegative(),
    search: z.string().max(100),
  }),
]);
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return denied();
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return Response.json({ error: "Invalid origin header." }, { status: 400 });
  }
  if (originHost !== request.headers.get("host")) return denied();
  if (!(await getCurrentAgentSession()))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  // Intake review goes through the server-side intake-admin boundary.
  const guard = await requireIntakeAdmin();
  if (!guard.ok) {
    if (guard.status === 503)
      return Response.json({ error: "Service unavailable." }, { status: 503 });
    if (guard.status === 401)
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    return denied();
  }
  const user = guard.authUserId;
  try {
    if (Number(request.headers.get("content-length")) > maxBytes + 10000)
      throw Error();
    if (
      request.headers.get("content-type")?.startsWith("multipart/form-data")
    ) {
      const form = await request.formData();
      const provider = String(form.get("provider"));
      const file = form.get("file");
      if (
        !(file instanceof File) ||
        file.size > maxBytes ||
        !form.has("permission") ||
        !/[.](csv|json)$/i.test(file.name)
      )
        throw Error();
      const config = await intake<Config>(user, "config", { provider }, guard.db);
      const rows = normalize(
        await file.text(),
        file.name.toLowerCase().endsWith(".csv") ? "csv" : "json",
        config,
      );
      return Response.json(await intake(user, "import", { provider, rows }, guard.db));
    }
    const parsed = requestSchema.parse(await request.json());
    return Response.json(
      await intake(
        user,
        parsed.action,
        parsed.action === "rentcast" || parsed.action === "inventory"
          ? parsed.query
          : parsed,
        guard.db,
      ),
    );
  } catch {
    return Response.json(
      {
        error:
          "Could not process this request. Check permissions, file size or review status.",
      },
      { status: 400 },
    );
  }
}
