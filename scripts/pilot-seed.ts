import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  getPgDatabase,
  resetPgDatabaseForTests,
  withTenantDb,
} from "../src/lib/db";

// Same review flow as verified-inventory.test.ts. No provider calls or demo overrides.
export const communities = [
  ["Blue Heron Test Flats", 1450, "PHONE_GUEST_CARD"],
  ["Copper Finch Test Lofts", 1550, "ESCORT_ONLY"],
  ["Juniper Kite Test Court", 1650, "NO_REFERRALS"],
] as const;

export async function seedCommunities(uid: string) {
  const db = await getPgDatabase();
  const ids: string[] = [];
  for (const [i, [name, rent, rule]] of communities.entries()) {
    const street = 910 + i + " Example Street";
    const site = "75201:" + (910 + i) + "examplest";
    await db.query(
      `insert into intake.official_community_staging values
      ($1,$2,$3,'Dallas','TX','75201',$4,'https://example.invalid','Test','https://example.invalid',
       'official_community_website',current_date,'published leasing contact; not phone-confirmed','held')`,
      [site, name, street, "+1214555010" + i],
    );
    await db.query(
      "insert into intake.independent_directory_release(site_key,batch) values ($1,'pilot-fiction')",
      [site],
    );
    await db.query(
      `insert into intake.directory_fact_evidence
      select site_key,f,v,'https://example.invalid','https://example.invalid',current_date,'express_grant','Test evidence'
      from intake.official_community_staging cross join lateral
      (values('name',property_name),('street',address),('city',city),('zip',postal_code)) x(f,v)
      where site_key=$1`,
      [site],
    );
    const review = {
      op: "verify",
      site,
      name,
      street,
      confirmed: true,
      layout: "A1",
      beds: 1,
      baths: 1,
      rent,
      reference: "Fictional pilot evidence",
      expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
    };
    const id = await withTenantDb(
      uid,
      async (tx) =>
        (
          await tx.query<{ id: string }>(
            "select public.inventory_review($1::jsonb)->>'property' id",
            [JSON.stringify(review)],
          )
        ).rows[0].id,
    );
    await db.query(
      "update intake.plan_checks set referral_policy=$2 where site_key=$1",
      [site, rule],
    );
    await db.query(
      `update public.properties set phone=$2,amenities=array['Gym','Pool'],
      pet_policy='Cats accepted. Confirm fees.',parking_information='Covered parking available. Confirm fees.' where id=$1`,
      [id, "214-555-010" + i],
    );
    ids.push(id);
  }
  return ids;
}

// The private site authenticates viewers and adds a server-only credential.
// A direct request to the underlying host must never reach Next, including
// static assets, renter links, Next data requests and route handlers.
function stagingConfig(port: number) {
  const key = process.env.PAI_STAGE_KEY ?? "";
  const password = process.env.PILOT_PASSWORD ?? "";
  const second = process.env.PILOT_SECOND_PASSWORD;
  const hosted = process.env.RENDER === "true";
  const local = "http://localhost:" + port;
  const origin = process.env.PAI_STAGE_ORIGIN || (hosted ? "" : local);
  const expires = Date.parse(process.env.PAI_STAGE_EXPIRES ?? "");
  if (
    process.env.NODE_ENV !== "production" ||
    (second !== undefined &&
      (!/^[a-zA-Z0-9_-]{24,64}$/.test(second) ||
        second === password ||
        second === key)) ||
    !/^[a-zA-Z0-9_-]{43,96}$/.test(key) ||
    !/^[a-zA-Z0-9_-]{24,64}$/.test(password) ||
    key === password ||
    !Number.isFinite(expires) ||
    expires <= Date.now() ||
    expires > Date.now() + 7 * 86400000 ||
    !URL.canParse(origin) ||
    new URL(origin).origin !== origin ||
    (hosted ? new URL(origin).protocol !== "https:" : origin !== local)
  )
    throw Error(
      "Set a separate random stage key and practice password, an exact site origin and an expiry within seven days.",
    );
  delete process.env.PAI_STAGE_KEY;
  const expected = Buffer.from("Bearer " + key);
  return {
    host: hosted ? "0.0.0.0" : "127.0.0.1",
    origin,
    allows(header: string | undefined) {
      if (!header || Date.now() >= expires) return false;
      const supplied = Buffer.from(header);
      return (
        supplied.length === expected.length &&
        timingSafeEqual(supplied, expected)
      );
    },
  };
}

async function serveStage(
  config: ReturnType<typeof stagingConfig>,
  port: number,
) {
  // Use one Node process for the seed and the serving database. Keeping a
  // second copy of the embedded Postgres runtime wastes staging memory.
  const next = (await import("next")).default;
  const origin = new URL(config.origin);
  const app = next({ dev: false, hostname: origin.hostname, port });
  await app.prepare();
  const handle = app.getRequestHandler();
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    if (!config.allows(req.headers.authorization)) {
      res.writeHead(401).end();
      return;
    }
    if (
      (req.headers.origin && req.headers.origin !== config.origin) ||
      (req.method !== "GET" &&
        req.method !== "HEAD" &&
        req.headers.origin !== config.origin)
    ) {
      res.writeHead(403).end();
      return;
    }
    delete req.headers.authorization;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      if (req.rawHeaders[i].toLowerCase() === "authorization")
        req.rawHeaders[i + 1] = "";
    }
    req.headers.host = origin.host;
    req.headers["x-forwarded-host"] = origin.host;
    req.headers["x-forwarded-proto"] = origin.protocol.slice(0, -1);
    try {
      await handle(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(port, config.host, () =>
    console.log("Ready in private staging mode"),
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 8000).unref();
    });
}

async function start() {
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.PAI_TEST_DB_URI ||
    process.env.OPENAI_API_KEY ||
    process.env.RESEND_API_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY
  )
    throw Error(
      "Use an isolated checkout without service credentials or a database override.",
    );
  const staging = process.argv.includes("--staging");
  if (!staging && (process.env.RENDER === "true" || process.env.PAI_STAGE_KEY))
    throw Error("Staging requires the --staging option.");
  const port = Number(
    (staging && process.env.PORT) || process.env.PILOT_PORT || "3100",
  );
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Invalid local port.");
  const stage = staging ? stagingConfig(port) : null;
  const base = stage?.origin ?? "http://localhost:" + port;
  const root = path.resolve(".data", "pilot-" + randomUUID());
  if (!stage) mkdirSync(root, { recursive: true, mode: 0o700 });
  Object.assign(process.env, {
    PAI_TEST_DB_URI: stage ? "memory://" : path.join(root, "pg"),
    PAI_PRIVATE_PILOT: "1",
    VERCEL_ENV: "development",
    VERCEL: "",
    FEED_RENTCAST: "",
    FEED_HOUSINGFEED: "",
    CRON_SECRET: "",
    NEXT_PUBLIC_SUPABASE_URL: "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
    OPENAI_API_KEY: "",
    RESEND_API_KEY: "",
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: "",
    NEXT_PUBLIC_APP_URL: base,
    NEXT_TELEMETRY_DISABLED: "1",
    LOCAL_AUTH_JWT_SECRET: randomBytes(48).toString("base64url"),
  });
  // In the custom server initialize the request context before the first
  // import of next/headers by the shared account helpers.
  if (stage && !("AsyncLocalStorage" in globalThis)) {
    Object.assign(globalThis, { AsyncLocalStorage });
  }
  const { registerAgentAccount } = await import("../src/lib/auth/service");
  const { upsertPropertyLocatorNotes } =
    await import("../src/lib/services/properties");
  const db = await getPgDatabase();
  const admin = randomUUID();
  await db.query(
    "insert into auth.users(id,email,encrypted_password) values($1,'inventory@example.invalid','disabled')",
    [admin],
  );
  await db.query("insert into intake.admins values($1)", [admin]);
  const ids = await seedCommunities(admin);
  for (const slug of ["alex", "blair"]) {
    const email = slug + "@example.invalid";
    const password =
      process.env[
        slug === "alex" ? "PILOT_PASSWORD" : "PILOT_SECOND_PASSWORD"
      ] || randomBytes(18).toString("base64url");
    const account = await registerAgentAccount(
      {
        email,
        password,
        fullName: slug === "alex" ? "Alex Reed" : "Blair Lake",
        agentSlug: slug,
        businessName: "DFW Practice • Fictional",
        phone: "214-555-0199",
      },
      { skipCookie: true },
    );
    if (slug === "alex") {
      for (const [i, id] of ids.entries())
        await upsertPropertyLocatorNotes(account.authUserId, id, {
          send_commission_pct: i === 0 ? 75 : null,
          escort_commission_pct: i === 1 ? 100 : null,
          flat_bonus_amount: i === 0 ? 100 : 0,
          guest_card_rules: [
            "Private Heron proof · call and register before booking",
            "Private Finch proof · escort required",
            "Private Kite proof · no referrals",
          ][i],
        });
      if (!process.env.PILOT_PASSWORD)
        console.log(
          "Local practice login",
          email,
          "• one-run password",
          password,
        );
    }
  }
  delete process.env.PILOT_PASSWORD;
  delete process.env.PILOT_SECOND_PASSWORD;
  if (stage) return serveStage(stage, port);
  await resetPgDatabaseForTests();
  console.log(
    "Fictional workspace",
    base + "/login",
    "• renter",
    base + "/search/alex",
  );
  const child = spawn(
    process.execPath,
    [
      require.resolve("next/dist/bin/next"),
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      String(port),
    ],
    { stdio: "inherit" },
  );
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => child.kill(signal));
  child.on("exit", (code) => process.exit(code ?? 0));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  start().catch((error) => {
    console.error(
      process.argv.includes("--staging")
        ? "Unable to start private staging. Check isolated settings and build."
        : error.message,
    );
    process.exitCode = 1;
  });
}
