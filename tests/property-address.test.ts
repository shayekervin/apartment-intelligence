import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

describe("20270106000000 address normalization alignment", () => {
  const alignMigration = "20270106000000_address_normalization_alignment.sql";
  const dir = path.join(process.cwd(), "supabase/migrations");
  const rollbackPath = path.join(process.cwd(), "supabase/rollbacks", alignMigration);
  let pg2: PGlite;
  let preOriginals: unknown[];

  beforeAll(async () => {
    pg2 = await PGlite.create();
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && f < alignMigration).sort()) {
      await pg2.transaction((tx) => tx.exec(fs.readFileSync(path.join(dir, file), "utf8")));
    }
    await pg2.exec(`insert into public.properties(property_name,slug,address,city,postal_code) values
      ('Existing Main','align-main','100 North Main Street Suite 20','Dallas','75201-1234'),
      ('Plaza Name','align-plaza','100 Plaza Drive','Dallas','75201'),
      ('Crossing Name','align-crossing','200 Crossing Blvd','Dallas','75201'),
      ('LBJ A','align-lbj-a','6104 LBJ Freeway','Dallas','75240'),
      ('LBJ B','align-lbj-b','6104 LBJ Fwy','Dallas','75240'),
      ('Stemmons','align-stemmons','899 N Stemmons Fwy','Dallas','75207'),
      ('Webb Chapel','align-webb','3130 Webb Chapel Extension','Dallas','75220'),
      ('Churchill','align-churchill','7601 Churchill Way','Dallas','75251'),
      ('Bush Tpke','align-tpke','3301 President George Bush Tpke','Dallas','75287'),
      ('Central Expwy','align-expwy','10658 North Central Expwy','Dallas','75231'),
      ('Denton Cutoff','align-cutoff','5502 Denton Drive Cutoff','Dallas','75235'),
      ('Washington Row','align-row','2403 N Washington Row','Dallas','75204')`);
    await pg2.exec(`insert into intake.official_community_staging
      (site_key,property_name,address,city,state,postal_code,phone,website_url,operator_brand,source_url,source_type,checked_on,phone_type)
      values ('75231:10843ncentralexpressway','Legacy Express','10843 N Central Expressway','Dallas','TX','75231','+12145550100',
        'https://example.invalid','Legacy Op','https://example.invalid/source','official_community_website',current_date,
        'published leasing contact; not phone-confirmed')`);
    preOriginals = (await pg2.query(
      "select to_jsonb(p)-'house_number'-'street_norm'-'zip5'-'address_key' original from public.properties p where slug like 'align-%' order by slug"
    )).rows;
    await pg2.transaction((tx) => tx.exec(fs.readFileSync(path.join(dir, alignMigration), "utf8")));
  });

  afterAll(async () => { await pg2?.close(); });

  it("preserves original columns, updated_at, existing identities, and legacy staging site_key", async () => {
    expect((await pg2.query(
      "select to_jsonb(p)-'house_number'-'street_norm'-'zip5'-'address_key' original from public.properties p where slug like 'align-%' order by slug"
    )).rows).toEqual(preOriginals);

    const rows = (await pg2.query<{ slug: string; address_key: string | null }>(
      "select slug, address_key from public.properties where slug like 'align-%' order by slug"
    )).rows;
    expect(rows).toEqual([
      { slug: "align-churchill", address_key: "7601|churchill way|75251" },
      { slug: "align-crossing", address_key: "200|crossing blvd|75201" },
      { slug: "align-cutoff", address_key: "5502|denton dr cutoff|75235" },
      { slug: "align-expwy", address_key: "10658|n central expy|75231" },
      { slug: "align-lbj-a", address_key: "6104|lbj fwy|75240" },
      { slug: "align-lbj-b", address_key: "6104|lbj fwy|75240" },
      { slug: "align-main", address_key: "100|n main st|75201" },
      { slug: "align-plaza", address_key: "100|plaza dr|75201" },
      { slug: "align-row", address_key: "2403|n washington row|75204" },
      { slug: "align-stemmons", address_key: "899|n stemmons fwy|75207" },
      { slug: "align-tpke", address_key: "3301|president george bush tpke|75287" },
      { slug: "align-webb", address_key: "3130|webb chapel ext|75220" },
    ]);

    // Legacy official_community_staging row remains valid on update.
    await pg2.exec("update intake.official_community_staging set operator_brand='Updated Op' where site_key='75231:10843ncentralexpressway'");
    expect((await pg2.query<{ site_key: string; operator_brand: string }>(
      "select site_key, operator_brand from intake.official_community_staging where site_key='75231:10843ncentralexpressway'"
    )).rows).toEqual([{ site_key: "75231:10843ncentralexpressway", operator_brand: "Updated Op" }]);
  });

  const alignedPairs: [string, string, string, string, string][] = [
    ["6104 LBJ Freeway", "6104 LBJ Fwy", "75240", "6104", "lbj fwy"],
    ["6104 LBJ Frwy", "6104 LBJ Fwy.", "75240", "6104", "lbj fwy"],
    ["3130 Webb Chapel Extension", "3130 Webb Chapel Ext", "75220", "3130", "webb chapel ext"],
    ["3301 President George Bush Turnpike", "3301 President George Bush Tpke", "75287", "3301", "president george bush tpke"],
    ["3301 President George Bush Trnpk", "3301 President George Bush Tpke.", "75287", "3301", "president george bush tpke"],
    ["10658 North Central Expwy", "10658 N Central Expressway", "75231", "10658", "n central expy"],
    ["10658 N Central Expy", "10658 N. Central Expwy.", "75231", "10658", "n central expy"],
    ["15480 Dallas Tollway", "15480 Dallas Tlwy", "75248", "15480", "dallas tlwy"],
    ["7601 Churchill Way", "7601 Churchill Way, Suite 10", "75251", "7601", "churchill way"],
    ["100 West Plaza", "100 W Plz", "75201", "100", "w plz"],
    ["100 West Plaza East", "100 W Plz E", "75201", "100", "w plz e"],
    ["100 Market Square", "100 Market Sq", "75201", "100", "market sq"],
    ["100 Creek Crossing", "100 Creek Xing", "75201", "100", "creek xing"],
    ["2403 N Washington Row", "2403 North Washington Row", "75204", "2403", "n washington row"],
    ["5502 Denton Drive Cutoff", "5502 Denton Dr. Cutoff", "75235", "5502", "denton dr cutoff"],
    ["100 North Loop", "100 N Loop", "75201", "100", "n loop"],
    ["6104 LBJ Freeway East", "6104 LBJ Fwy E", "75240", "6104", "lbj fwy e"],
    ["100 Plaza Drive", "100 Plaza Dr", "75201", "100", "plaza dr"],
    ["200 Crossing Boulevard", "200 Crossing Blvd", "75201", "200", "crossing blvd"],
  ];

  it.each(alignedPairs)(
    "aligns clean_property_address and intake.street for %s vs %s",
    async (addrA, addrB, zip, house_number, street_norm) => {
      const res = await pg2.query<{
        a: { house_number: string; street_norm: string; zip5: string };
        b: { house_number: string; street_norm: string; zip5: string };
        sa: string;
        sb: string;
        expected_key: string;
      }>(
        `select public.clean_property_address($1,$3) a,
                public.clean_property_address($2,$3) b,
                intake.street($1) sa,
                intake.street($2) sb,
                intake.key($4 || ' ' || $5) expected_key`,
        [addrA, addrB, zip, house_number, street_norm]
      );
      expect(res.rows[0].a).toEqual({ house_number, street_norm, zip5: zip });
      expect(res.rows[0].b).toEqual({ house_number, street_norm, zip5: zip });
      expect(res.rows[0].sa).toBe(res.rows[0].expected_key);
      expect(res.rows[0].sb).toBe(res.rows[0].expected_key);
    }
  );

  it.each<[string, string | null]>([
    ["3377 Blackburn St, Dallas, TX", null],
    ["6104 LBJ Freeway", null],
    ["6010-6014 Victor Street", "75214"],
    ["2215 Cedar Springs", "75201"],
    ["123 1/2 LBJ Fwy", "75240"],
    ["PO Box 123", "75201"],
    ["6104 LBJ Fwy & Preston Rd", "75240"],
    ["6104 LBJ Fwy 75241", "75240"],
  ])("keeps ambiguous or missing-ZIP address %s (%s) unresolved", async (address, zip) => {
    const res = await pg2.query<{ parts: unknown }>("select public.clean_property_address($1,$2) parts", [address, zip]);
    expect(res.rows[0].parts).toBeNull();
  });

  it("rolls back and reapplies cleanly without altering original property rows", async () => {
    await pg2.transaction((tx) => tx.exec(fs.readFileSync(rollbackPath, "utf8")));
    expect((await pg2.query<{ slug: string; address_key: string | null }>(
      "select slug, address_key from public.properties where slug in ('align-main','align-lbj-a') order by slug"
    )).rows).toEqual([
      { slug: "align-lbj-a", address_key: null },
      { slug: "align-main", address_key: "100|n main st|75201" },
    ]);
    await pg2.transaction((tx) => tx.exec(fs.readFileSync(path.join(dir, alignMigration), "utf8")));
    expect((await pg2.query<{ slug: string; address_key: string | null }>(
      "select slug, address_key from public.properties where slug in ('align-main','align-lbj-a') order by slug"
    )).rows).toEqual([
      { slug: "align-lbj-a", address_key: "6104|lbj fwy|75240" },
      { slug: "align-main", address_key: "100|n main st|75201" },
    ]);
  });
});
