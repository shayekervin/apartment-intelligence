import fs from "node:fs";
import path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { getLocalDatabaseUri } from "../env.mjs";

export interface SqlExecutor {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
}

declare global {
  // eslint-disable-next-line no-var
  var __paiPglitePromise: Promise<PGlite> | undefined;
  // eslint-disable-next-line no-var
  var __paiDbQueue: Promise<unknown> | undefined;
}

function resolveDataDir(): string {
  const uri = getLocalDatabaseUri();
  if (uri === "memory://") return uri;
  const dir = path.resolve(uri);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function applyMigrations(pg: PGlite): Promise<void> {
  await pg.exec(`
    CREATE TABLE IF NOT EXISTS public._schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const migrationsDir = path.join(process.cwd(), "supabase", "migrations");
  if (!fs.existsSync(migrationsDir)) {
    return;
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const existing = await pg.query<{ filename: string }>(
      "SELECT filename FROM public._schema_migrations WHERE filename = $1",
      [file]
    );
    if (existing.rows.length > 0) {
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await pg.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query(
        "INSERT INTO public._schema_migrations (filename) VALUES ($1)",
        [file]
      );
    });
  }
}

export async function getPgDatabase(): Promise<PGlite> {
  if (!globalThis.__paiPglitePromise) {
    let initPromise: Promise<PGlite>;
    initPromise = Promise.resolve().then(async () => {
      let pg: PGlite | undefined;
      try {
        const dataDir = resolveDataDir();
        pg =
          dataDir === "memory://"
            ? await PGlite.create()
            : await PGlite.create(dataDir);
        await applyMigrations(pg);
        return pg;
      } catch (err) {
        if (pg) {
          await pg.close().catch(() => undefined);
        }
        if (globalThis.__paiPglitePromise === initPromise) {
          globalThis.__paiPglitePromise = undefined;
        }
        throw err;
      }
    });
    globalThis.__paiPglitePromise = initPromise;
  }
  return globalThis.__paiPglitePromise;
}

async function drainDbQueue(): Promise<void> {
  while (globalThis.__paiDbQueue) {
    const pendingQueue = globalThis.__paiDbQueue;
    await pendingQueue.catch(() => undefined);
    if (globalThis.__paiDbQueue === pendingQueue) {
      globalThis.__paiDbQueue = undefined;
    }
  }
}

/**
 * Resets the singleton connection (used exclusively by isolated test suites).
 */
export async function resetPgDatabaseForTests(): Promise<void> {
  await drainDbQueue();

  const pendingDb = globalThis.__paiPglitePromise;
  globalThis.__paiPglitePromise = undefined;
  if (pendingDb) {
    try {
      const pg = await pendingDb;
      await drainDbQueue();
      await pg.close();
    } catch {
      // Initialization failed; nothing to close.
    }
  }
}

function enqueueSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const previous = globalThis.__paiDbQueue ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(fn);
  globalThis.__paiDbQueue = next;
  return next;
}

/**
 * Executes a PostgreSQL transaction under `ROLE authenticated` with
 * `request.jwt.claim.sub` set to `authUserId`, causing PostgreSQL itself
 * to enforce every `auth.uid()` Row Level Security policy.
 */
export async function withTenantDb<T>(
  authUserId: string,
  callback: (tx: SqlExecutor) => Promise<T>
): Promise<T> {
  if (!authUserId) {
    throw new Error("UNAUTHORIZED: Missing authenticated user id for tenant query.");
  }
  const pg = await getPgDatabase();
  return enqueueSerialized(async () =>
    pg.transaction(async (tx: Transaction) => {
      await tx.exec("SET LOCAL ROLE authenticated;");
      await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true);", [
        authUserId,
      ]);
      return callback(tx);
    })
  );
}

/**
 * Executes a PostgreSQL transaction under `ROLE anon` with empty JWT subject,
 * enforcing public Row Level Security rules.
 */
export async function withAnonDb<T>(
  callback: (tx: SqlExecutor) => Promise<T>
): Promise<T> {
  const pg = await getPgDatabase();
  return enqueueSerialized(async () =>
    pg.transaction(async (tx: Transaction) => {
      await tx.exec("SET LOCAL ROLE anon;");
      await tx.query("SELECT set_config('request.jwt.claim.sub', '', true);", []);
      return callback(tx);
    })
  );
}

/**
 * Controlled system transaction used ONLY for auth table management (`auth.users`),
 * public agent-slug branding lookup, and explicit-consent renter lead capture.
 * Never exposed to arbitrary client queries.
 */
export async function withSystemAuthDb<T>(
  callback: (tx: SqlExecutor) => Promise<T>
): Promise<T> {
  const pg = await getPgDatabase();
  return enqueueSerialized(async () =>
    pg.transaction(async (tx: Transaction) => callback(tx))
  );
}
