import { getPgDatabase } from "../src/lib/db";

async function main() {
  const pg = await getPgDatabase();
  const res = await pg.query<{ filename: string; applied_at: string }>(
    "SELECT filename, applied_at FROM public._schema_migrations ORDER BY filename ASC"
  );
  console.log("Applied PostgreSQL migrations:");
  for (const row of res.rows) {
    console.log(` - ${row.filename} (${row.applied_at})`);
  }
  await pg.close();
}

main().catch((err) => {
  console.error("Migration error:", err);
  process.exit(1);
});
