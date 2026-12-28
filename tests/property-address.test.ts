import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

const migration = "20261227000100_property_address_identity.sql";
let pg: PGlite;
let originals: unknown[];

beforeAll(async () => {
  pg = await PGlite.create();
  const dir = path.join(process.cwd(), "supabase/migrations");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f < migration).sort()) {
    await pg.exec(fs.readFileSync(path.join(dir, file), "utf8"));
  }
  await pg.exec(`insert into properties(property_name,slug,address,city,postal_code) values
    ('Same Name','address-fixture-a','100 North Main Street Suite 20','Dallas','75201-1234'),
    ('Same Name','address-fixture-b','100 N Main St','Dallas','75202'),
    ('Unknown','address-fixture-unknown','Address pending','Dallas','75201')`);
  originals = (await pg.query("select to_jsonb(p) original from properties p order by id")).rows;
  await pg.transaction((tx) => tx.exec(fs.readFileSync(path.join(dir, migration), "utf8")));
});
afterAll(async () => { await pg?.close(); });

const valid: [string, string | null, string, string, string][] = [
  ["100 North Main Street Suite 20", "75201-1234", "100", "n main st", "75201"],
  ["100 N. Main St.", "75202", "100", "n main st", "75202"],
  ["250 Oak Avenue Apt 4B", "75204", "250", "oak ave", "75204"],
  ["250 Oak Ave #4B", "75204", "250", "oak ave", "75204"],
  ["250 Oak Ave Unit 1-2", "75204", "250", "oak ave", "75204"],
  ["42 West 21st Street", "10010", "42", "w 21 st", "10010"],
  ["42 W 22nd St", "10010", "42", "w 22 st", "10010"],
  ["42 W 23rd St", "10010", "42", "w 23 st", "10010"],
  ["42 W 24th St", "10010", "42", "w 24 st", "10010"],
  ["12 South Elm Road", "75201", "12", "s elm rd", "75201"],
  ["12 East Elm Road", "75201", "12", "e elm rd", "75201"],
  ["12 West Elm Road", "75201", "12", "w elm rd", "75201"],
  ["12 Northeast Elm Road", "75201", "12", "ne elm rd", "75201"],
  ["12 Northwest Elm Road", "75201", "12", "nw elm rd", "75201"],
  ["12 Southeast Elm Road", "75201", "12", "se elm rd", "75201"],
  ["12 Southwest Elm Road", "75201", "12", "sw elm rd", "75201"],
  ["900 MAPLE BOULEVARD STE. 200", "75219", "900", "maple blvd", "75219"],
  ["  55   Pine   Drive  ", " 75201 ", "55", "pine dr", "75201"],
  ["55 Pine Lane", "75201", "55", "pine ln", "75201"],
  ["55 Pine Court", "75201", "55", "pine ct", "75201"],
  ["55 Pine Circle", "75201", "55", "pine cir", "75201"],
  ["55 Pine Parkway", "75201", "55", "pine pkwy", "75201"],
  ["55 Pine Place", "75201", "55", "pine pl", "75201"],
  ["55 Pine Terrace", "75201", "55", "pine ter", "75201"],
  ["55 Pine Trail", "75201", "55", "pine trl", "75201"],
  ["55 Main St North", "75201", "55", "main st n", "75201"],
  ["123A O'Connor Road", "02108", "123a", "o'connor rd", "02108"],
  ["100 Main Street, Dallas, TX 75201-9876", null, "100", "main st", "75201"],
  ["100 Main St, Suite 9, Dallas TX 75201", null, "100", "main st", "75201"],
  ["100 Main St Apt. #3, Dallas, TX 75201", "75201", "100", "main st", "75201"],
  ["100 Main St 75201", null, "100", "main st", "75201"],
  ["100 Main St, Apt 2", "75201", "100", "main st", "75201"],
];
it.each(valid)("cleans %s (%s)", async (address, zip, house_number, street_norm, zip5) => {
  const result = await pg.query<{ parts: unknown }>("select public.clean_property_address($1,$2) parts", [address, zip]);
  expect(result.rows[0].parts).toEqual({ house_number, street_norm, zip5 });
});

const invalid: [string | null, string | null][] = [
  [null, "75201"], ["", "75201"], ["Main Street", "75201"],
  ["PO Box 123", "75201"], ["123 Main St", null], ["123 Main St", "7520"],
  ["123 Main St", "752011"], ["123 Main St", "75201-junk"],
  ["123 Main St", "00000"], ["123 Main St 75202", "75201"],
  ["123 Main St, Dallas TX 75201-12", null], ["123 Main St & Oak St", "75201"],
  ["123-125 Main St", "75201"], ["123 1/2 Main St", "75201"],
  ["12.5 Main St", "75201"], ["123 Unknown", "75201"],
  ["123 Main St Suite", "75201"], ["123 Main St Apt 2 garbage", "75201"],
  ["123 Main St, nonsense", "75201"], ["123 Main St Dallas TX 75201", null],
  ["123 Main St, Dallas, ZZ 75201", null], ["123 Main St, Dallas, TX, junk 75201", null],
  ["0 Main St", "75201"], ["123 Main St; DROP TABLE properties", "75201"],
];
it.each(invalid)("leaves unsupported address %s (%s) unresolved", async (address, zip) => {
  const result = await pg.query<{ parts: unknown }>("select public.clean_property_address($1,$2) parts", [address, zip]);
  expect(result.rows[0].parts).toBeNull();
});

it("backfills only the added fields and separates identical names by ZIP", async () => {
  expect((await pg.query(`select to_jsonb(p)-'house_number'-'street_norm'-'zip5'-'address_key' original
    from properties p order by id`)).rows).toEqual(originals);
  const result = await pg.query<{ address_key: string | null }>(
    "select address_key from properties where slug like 'address-fixture-%' order by slug");
  expect(result.rows).toEqual([
    { address_key: "100|n main st|75201" },
    { address_key: "100|n main st|75202" },
    { address_key: null },
  ]);
});

it("keeps generated identity current for new addresses and clears unparseable edits", async () => {
  const inserted = await pg.query<{ id: string; address_key: string }>(`insert into properties
    (property_name,slug,address,city,postal_code) values ('Trigger','address-trigger','55 Pine Road','Dallas','75201')
    returning id,address_key`);
  const id = inserted.rows[0].id;
  expect(inserted.rows[0].address_key).toBe("55|pine rd|75201");
  await expect(pg.query("update properties set address_key='invented' where id=$1", [id])).rejects.toThrow();
  await pg.query("update properties set postal_code='75202' where id=$1", [id]);
  expect((await pg.query("select address_key from properties where id=$1", [id])).rows[0]).toEqual({ address_key: "55|pine rd|75202" });
  await pg.query("update properties set address='Pending' where id=$1", [id]);
  expect((await pg.query("select house_number,street_norm,zip5,address_key from properties where id=$1", [id])).rows[0])
    .toEqual({ house_number: null, street_norm: null, zip5: null, address_key: null });
});

it("records distinct alias provenance without renaming or confirming the property", async () => {
  const id = (await pg.query<{ id: string }>("select id from properties where slug='address-fixture-a'")).rows[0].id;
  await pg.query(`insert into name_alias(community_id,alias,source) values
    ($1,'Rebranded Name','leasing-office:2026-12-27'),($1,'Rebranded Name','provider:record-2')`, [id]);
  expect((await pg.query("select alias,confirmed from name_alias where community_id=$1", [id])).rows)
    .toEqual([{ alias: "Rebranded Name", confirmed: false }, { alias: "Rebranded Name", confirmed: false }]);
  expect((await pg.query("select property_name from properties where id=$1", [id])).rows[0]).toEqual({ property_name: "Same Name" });
});
