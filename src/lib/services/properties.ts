import { getAuthoritativeVerificationDate } from "@/lib/provenance";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withAnonDb, withSystemAuthDb, withTenantDb, type SqlExecutor } from "@/lib/db";
import type { CatalogAdminDb } from "@/lib/auth/intake-admin";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import { slugify } from "@/lib/utils";
import type {
  FeeSchedule,
  FloorPlanRecord,
  PropertyLocatorNotesRecord,
  PropertyPricingRecord,
  PropertySourceRecord,
  PropertyStatus,
  PropertyWithIntelligence,
  VerificationSource,
  VerificationStatus,
} from "@/types/domain";
import { assertSupabaseUpdateMatched, assertSupabaseWrite } from "@/lib/supabase/write-error";

interface RawPropertyRow {
  id: string;
  property_name: string;
  slug: string;
  address: string;
  city: string;
  state: string;
  postal_code: string;
  neighborhood: string | null;
  latitude: number | null;
  longitude: number | null;
  website_url: string | null;
  phone: string | null;
  description: string | null;
  pet_policy: string | null;
  parking_information: string | null;
  amenities: string[];
  property_status: PropertyStatus;
  catalog_research_only?: boolean;
  is_demo_seed: boolean;
  verification_source?: VerificationSource | null;
  last_verified_at?: string | null;
  verified_at?: string | null;
  fee_schedule?: FeeSchedule | null;
  created_at: string;
  updated_at: string;
}

export function computeVerificationSummary(sources: PropertySourceRecord[]): {
  status: VerificationStatus;
  lastVerifiedAt: string | null;
  daysSinceVerified: number | null;
} {
  if (!sources || sources.length === 0) {
    return {
      status: "NEEDS_CONFIRMATION",
      lastVerifiedAt: null,
      daysSinceVerified: null,
    };
  }

  const sorted = [...sources].sort(
    (a, b) =>
      new Date(b.last_checked_at).getTime() -
      new Date(a.last_checked_at).getTime()
  );
  const latest = sorted[0];
  const verifiedAt = getAuthoritativeVerificationDate(sources);
  const verifiedAge = verifiedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(verifiedAt)) / 86_400_000)) : null;
  const checkedMs = new Date(latest.last_checked_at).getTime();
  const days = Math.max(
    0,
    Math.floor((Date.now() - checkedMs) / (1000 * 60 * 60 * 24))
  );

  if (latest.verification_status === "OUTDATED" || days > 30) {
    return {
      status: "OUTDATED",
      lastVerifiedAt: verifiedAt,
      daysSinceVerified: verifiedAge,
    };
  }

  if (latest.verification_status === "VERIFIED" && days <= 14) {
    return {
      status: "VERIFIED",
      lastVerifiedAt: verifiedAt,
      daysSinceVerified: verifiedAge,
    };
  }

  return {
    status: "NEEDS_CONFIRMATION",
    lastVerifiedAt: verifiedAt,
    daysSinceVerified: verifiedAge,
  };
}

function assembleHydratedProperties(
  propRows: RawPropertyRow[],
  fpRows: FloorPlanRecord[],
  srcRows: PropertySourceRecord[],
  priceRows: PropertyPricingRecord[],
  locatorNotesRows: PropertyLocatorNotesRecord[] = []
): PropertyWithIntelligence[] {
  const notesByProp = new Map<string, PropertyLocatorNotesRecord>();
  for (const n of locatorNotesRows) {
    notesByProp.set(n.property_id, {
      ...n,
      send_commission_pct:
        n.send_commission_pct !== null ? Number(n.send_commission_pct) : null,
      escort_commission_pct:
        n.escort_commission_pct !== null
          ? Number(n.escort_commission_pct)
          : null,
      income_requirement_multiplier:
        n.income_requirement_multiplier !== null
          ? Number(n.income_requirement_multiplier)
          : null,
      min_credit_score:
        n.min_credit_score !== null && n.min_credit_score !== undefined
          ? Number(n.min_credit_score)
          : null,
      accepts_broken_leases: Boolean(n.accepts_broken_leases),
      accepts_evictions: Boolean(n.accepts_evictions),
      accepts_criminal_background: Boolean(n.accepts_criminal_background),
      accepts_co_signers:
        n.accepts_co_signers !== undefined ? Boolean(n.accepts_co_signers) : true,
    });
  }
  const fpByProp = new Map<string, FloorPlanRecord[]>();
  for (const fp of fpRows) {
    const list = fpByProp.get(fp.property_id) ?? [];
    list.push({
      ...fp,
      bedrooms: Number(fp.bedrooms),
      bathrooms: Number(fp.bathrooms),
    });
    fpByProp.set(fp.property_id, list);
  }

  const srcByProp = new Map<string, PropertySourceRecord[]>();
  for (const s of srcRows) {
    const list = srcByProp.get(s.property_id) ?? [];
    list.push(s);
    srcByProp.set(s.property_id, list);
  }

  const priceByProp = new Map<string, PropertyPricingRecord[]>();
  for (const pr of priceRows) {
    const list = priceByProp.get(pr.property_id) ?? [];
    list.push(pr);
    priceByProp.set(pr.property_id, list);
  }

  return propRows.map((p) => {
    const floorPlans = fpByProp.get(p.id) ?? [];
    const sources = srcByProp.get(p.id) ?? [];
    const pricingRecords = priceByProp.get(p.id) ?? [];
    const ver = computeVerificationSummary(sources);

    const floorPlanMins = floorPlans
      .map((f) => f.pricing_min)
      .filter((v): v is number => typeof v === "number");
    const floorPlanMaxs = floorPlans
      .map((f) => f.pricing_max ?? f.pricing_min)
      .filter((v): v is number => typeof v === "number");

    const latestPricing = pricingRecords[0] ?? null;
    const minRent =
      floorPlanMins.length > 0
        ? Math.min(...floorPlanMins)
        : latestPricing?.minimum_price ?? null;
    const maxRent =
      floorPlanMaxs.length > 0
        ? Math.max(...floorPlanMaxs)
        : latestPricing?.maximum_price ?? null;

    return {
      ...p,
      amenities: p.amenities ?? [],
      floor_plans: floorPlans,
      sources,
      pricing_records: pricingRecords,
      catalog_research_only: p.catalog_research_only === true,
      effective_verification_status: p.catalog_research_only ? "NEEDS_CONFIRMATION" : ver.status,
      last_verified_at: p.last_verified_at ?? null,
      days_since_verified: ver.daysSinceVerified,
      min_rent: minRent,
      max_rent: maxRent,
      active_special: latestPricing?.special_offer ?? null,
      verified_fee_notes: latestPricing?.fee_notes ?? null,
      verification_source: p.verification_source ?? null,
      verified_at: p.verified_at ?? null,
      fee_schedule: p.fee_schedule ?? null,
      ...(notesByProp.has(p.id)
        ? { locator_notes: notesByProp.get(p.id)! }
        : {}),
    };
  });
}

function escapeIlikeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export async function hydratePropertiesFromSupabase(
  supabase: SupabaseClient,
  options?: {
    propertyId?: string;
    propertyIds?: string[];
    city?: string;
    onlyActive?: boolean;
    includeLocatorNotes?: boolean;
  }
): Promise<PropertyWithIntelligence[]> {
  // Bound URL lengths and page each relation independently, including histories.
  // Never interpret a failed page as zero inventory.
  async function pages<T>(fetchPage: (start: number, end: number) =>
    PromiseLike<{ data: T[] | null; error: unknown }>) {
    const rows: T[] = [];
    for (;;) {
      const { data, error } = await fetchPage(rows.length, rows.length + 499);
      if (error || !data) throw new Error("Property data unavailable.");
      rows.push(...data);
      if (data.length < 500) return rows;
    }
  }
  if (options?.propertyIds && options.propertyIds.length > 100) {
    const all: PropertyWithIntelligence[] = [];
    for (let i = 0; i < options.propertyIds.length; i += 100) {
      all.push(...await hydratePropertiesFromSupabase(supabase, {
        ...options, propertyIds: options.propertyIds.slice(i, i + 100)
      }));
    }
    return all;
  }
  const props = await pages<RawPropertyRow>((start, end) => {
    let q = supabase.from("properties").select("*")
      .order("city").order("property_name").order("id");
    if (options?.propertyId) q = q.eq("id", options.propertyId);
    if (options?.propertyIds?.length) q = q.in("id", options.propertyIds);
    if (options?.city && options.city !== "ALL") {
      q = q.ilike("city", escapeIlikeLiteral(options.city));
    }
    if (options?.onlyActive) {
      q = q.in("property_status", ["ACTIVE", "LEASE_UP"]).eq("is_demo_seed", false);
    }
    return q.range(start, end);
  });
  const targetCity =
    options?.city && options.city !== "ALL" ? options.city.toLowerCase() : null;
  const filteredProps = targetCity
    ? props.filter((p) => (p.city ?? "").toLowerCase() === targetCity)
    : props;
  const result: PropertyWithIntelligence[] = [];
  for (let i = 0; i < filteredProps.length; i += 100) {
    const group = filteredProps.slice(i, i + 100);
    const ids = group.map((p) => p.id);
    const related = (table: string) => supabase.from(table).select("*").in("property_id", ids);
    const [plans, sources, pricing, notes] = await Promise.all([
      pages<FloorPlanRecord>((a,b) => related("floor_plans").order("bedrooms").order("pricing_min").order("id").range(a,b)),
      pages<PropertySourceRecord>((a,b) => related("property_sources").order("last_checked_at", {ascending:false}).order("id").range(a,b)),
      pages<PropertyPricingRecord>((a,b) => related("property_pricing").order("created_at", {ascending:false}).order("id").range(a,b)),
      options?.includeLocatorNotes
        ? pages<PropertyLocatorNotesRecord>((a,b) => related("property_locator_notes").order("id").range(a,b))
        : [],
    ]);
    result.push(...assembleHydratedProperties(group, plans, sources, pricing, notes));
  }
  return result;
}

export async function hydratePropertiesFromExecutor(
  tx: SqlExecutor,
  options?: {
    propertyId?: string;
    propertyIds?: string[];
    city?: string;
    onlyActive?: boolean;
    includeLocatorNotes?: boolean;
  }
): Promise<PropertyWithIntelligence[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options?.propertyId) {
    params.push(options.propertyId);
    conditions.push(`id = $${params.length}`);
  }
  if (options?.propertyIds && options.propertyIds.length > 0) {
    params.push(options.propertyIds);
    conditions.push(`id = ANY($${params.length}::uuid[])`);
  }
  if (options?.city && options.city !== "ALL") {
    params.push(options.city);
    conditions.push(`LOWER(city) = LOWER($${params.length})`);
  }
  if (options?.onlyActive) {
    conditions.push(`property_status IN ('ACTIVE', 'LEASE_UP')`);
  }

  const whereSql =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const propRes = await tx.query<RawPropertyRow>(
    `SELECT * FROM public.properties ${whereSql} ORDER BY city ASC, property_name ASC`,
    params
  );

  if (propRes.rows.length === 0) {
    return [];
  }

  const ids = propRes.rows.map((p) => p.id);

  const [fpRes, srcRes, priceRes, notesRes] = await Promise.all([
    tx.query<FloorPlanRecord>(
      `SELECT * FROM public.floor_plans WHERE property_id = ANY($1::uuid[]) ORDER BY bedrooms ASC, pricing_min ASC NULLS LAST`,
      [ids]
    ),
    tx.query<PropertySourceRecord>(
      `SELECT * FROM public.property_sources WHERE property_id = ANY($1::uuid[]) ORDER BY last_checked_at DESC`,
      [ids]
    ),
    tx.query<PropertyPricingRecord>(
      `SELECT * FROM public.property_pricing WHERE property_id = ANY($1::uuid[]) ORDER BY created_at DESC`,
      [ids]
    ),
    options?.includeLocatorNotes
      ? tx.query<PropertyLocatorNotesRecord>(
          `SELECT * FROM public.property_locator_notes WHERE property_id = ANY($1::uuid[])`,
          [ids]
        )
      : Promise.resolve({ rows: [] as PropertyLocatorNotesRecord[] }),
  ]);

  return assembleHydratedProperties(
    propRes.rows,
    fpRes.rows,
    srcRes.rows,
    priceRes.rows,
    notesRes.rows
  );
}

export async function listSharedPropertiesForAgent(
  authUserId: string,
  filters?: { city?: string; verificationStatus?: string; search?: string }
): Promise<PropertyWithIntelligence[]> {
  let all: PropertyWithIntelligence[];

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    all = supabase
      ? await hydratePropertiesFromSupabase(supabase, {
          city: filters?.city,
          includeLocatorNotes: true,
        })
      : [];
  } else {
    all = await withTenantDb(authUserId, (tx) =>
      hydratePropertiesFromExecutor(tx, {
        city: filters?.city,
        includeLocatorNotes: true,
      })
    );
  }

  return all.filter((p) => {
    if (
      filters?.verificationStatus &&
      filters.verificationStatus !== "ALL" &&
      p.effective_verification_status !== filters.verificationStatus
    ) {
      return false;
    }
    if (filters?.search && filters.search.trim()) {
      const q = filters.search.toLowerCase();
      const hay = `${p.property_name} ${p.city} ${p.neighborhood || ""} ${p.address} ${p.amenities.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export async function listPublicActiveProperties(): Promise<
  PropertyWithIntelligence[]
> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    return supabase
      ? hydratePropertiesFromSupabase(supabase, { onlyActive: true })
      : [];
  }
  return withAnonDb((tx) =>
    hydratePropertiesFromExecutor(tx, { onlyActive: true })
  );
}

export async function getPropertyByIdForAgent(
  authUserId: string,
  propertyId: string
): Promise<PropertyWithIntelligence | null> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    const list = await hydratePropertiesFromSupabase(supabase, {
      propertyId,
      includeLocatorNotes: true,
    });
    return list[0] ?? null;
  }
  const list = await withTenantDb(authUserId, (tx) =>
    hydratePropertiesFromExecutor(tx, {
      propertyId,
      includeLocatorNotes: true,
    })
  );
  return list[0] ?? null;
}

/**
 * Local PGlite write context. Without the admin boundary the write runs as
 * `authenticated` (unchanged). With "local-admin" (only after the intake-admin
 * guard passed) it runs in the owner/system context, the local equivalent of
 * the service role.
 */
function localCatalogWrite<T>(
  authUserId: string,
  adminDb: CatalogAdminDb | undefined,
  callback: (tx: SqlExecutor) => Promise<T>
): Promise<T> {
  if (adminDb === "local-admin") return withSystemAuthDb(callback);
  return withTenantDb(authUserId, callback);
}

export async function upsertPropertyLocatorNotes(
  authUserId: string,
  propertyId: string,
  input: {
    management_company?: string | null;
    send_commission_pct?: number | null;
    escort_commission_pct?: number | null;
    flat_bonus_amount?: number | null;
    min_lease_months?: number | null;
    income_requirement_multiplier?: number | null;
    guest_card_rules?: string | null;
    payout_speed_rating?: PropertyLocatorNotesRecord["payout_speed_rating"];
    min_credit_score?: number | null;
    accepts_broken_leases?: boolean;
    broken_lease_conditions?: string | null;
    accepts_evictions?: boolean;
    eviction_conditions?: string | null;
    accepts_criminal_background?: boolean;
    background_conditions?: string | null;
    accepts_co_signers?: boolean;
    restricted_dog_breeds?: string | null;
  },
  adminDb?: CatalogAdminDb
): Promise<PropertyLocatorNotesRecord> {
  if (isSupabaseServerConfigured()) {
    const supabase =
      adminDb && adminDb !== "local-admin"
        ? adminDb
        : await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data } = assertSupabaseWrite(await supabase
      .from("property_locator_notes")
      .upsert(
        {
          property_id: propertyId,
          management_company: input.management_company?.trim() || null,
          send_commission_pct: input.send_commission_pct ?? null,
          escort_commission_pct: input.escort_commission_pct ?? null,
          flat_bonus_amount: input.flat_bonus_amount ?? null,
          min_lease_months: input.min_lease_months ?? 12,
          income_requirement_multiplier:
            input.income_requirement_multiplier ?? 3.0,
          guest_card_rules: input.guest_card_rules?.trim() || null,
          payout_speed_rating: input.payout_speed_rating ?? null,
          min_credit_score: input.min_credit_score ?? null,
          accepts_broken_leases: input.accepts_broken_leases ?? false,
          broken_lease_conditions: input.broken_lease_conditions?.trim() || null,
          accepts_evictions: input.accepts_evictions ?? false,
          eviction_conditions: input.eviction_conditions?.trim() || null,
          accepts_criminal_background: input.accepts_criminal_background ?? false,
          background_conditions: input.background_conditions?.trim() || null,
          accepts_co_signers: input.accepts_co_signers ?? true,
          restricted_dog_breeds: input.restricted_dog_breeds?.trim() || null,
        },
        { onConflict: "property_id" }
      )
      .select("*")
      .single(), "upsert", "property_locator_notes");
    if (!data) {
      throw new Error("Failed to save locator commission notes.");
    }
    return data as PropertyLocatorNotesRecord;
  }

  return localCatalogWrite(authUserId, adminDb, async (tx) => {
    const res = await tx.query<PropertyLocatorNotesRecord>(
      `INSERT INTO public.property_locator_notes (
         property_id, management_company, send_commission_pct, escort_commission_pct,
         flat_bonus_amount, min_lease_months, income_requirement_multiplier, guest_card_rules,
         payout_speed_rating, min_credit_score, accepts_broken_leases, broken_lease_conditions,
         accepts_evictions, eviction_conditions, accepts_criminal_background, background_conditions,
         accepts_co_signers, restricted_dog_breeds
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (property_id) DO UPDATE SET
         management_company = EXCLUDED.management_company,
         send_commission_pct = EXCLUDED.send_commission_pct,
         escort_commission_pct = EXCLUDED.escort_commission_pct,
         flat_bonus_amount = EXCLUDED.flat_bonus_amount,
         min_lease_months = EXCLUDED.min_lease_months,
         income_requirement_multiplier = EXCLUDED.income_requirement_multiplier,
         guest_card_rules = EXCLUDED.guest_card_rules,
         payout_speed_rating = EXCLUDED.payout_speed_rating,
         min_credit_score = EXCLUDED.min_credit_score,
         accepts_broken_leases = EXCLUDED.accepts_broken_leases,
         broken_lease_conditions = EXCLUDED.broken_lease_conditions,
         accepts_evictions = EXCLUDED.accepts_evictions,
         eviction_conditions = EXCLUDED.eviction_conditions,
         accepts_criminal_background = EXCLUDED.accepts_criminal_background,
         background_conditions = EXCLUDED.background_conditions,
         accepts_co_signers = EXCLUDED.accepts_co_signers,
         restricted_dog_breeds = EXCLUDED.restricted_dog_breeds
       RETURNING *`,
      [
        propertyId,
        input.management_company?.trim() || null,
        input.send_commission_pct ?? null,
        input.escort_commission_pct ?? null,
        input.flat_bonus_amount ?? null,
        input.min_lease_months ?? 12,
        input.income_requirement_multiplier ?? 3.0,
        input.guest_card_rules?.trim() || null,
        input.payout_speed_rating ?? null,
        input.min_credit_score ?? null,
        input.accepts_broken_leases ?? false,
        input.broken_lease_conditions?.trim() || null,
        input.accepts_evictions ?? false,
        input.eviction_conditions?.trim() || null,
        input.accepts_criminal_background ?? false,
        input.background_conditions?.trim() || null,
        input.accepts_co_signers ?? true,
        input.restricted_dog_breeds?.trim() || null,
      ]
    );
    return res.rows[0];
  });
}

export async function createSharedProperty(
  authUserId: string,
  input: {
    property_name: string;
    address: string;
    city: string;
    state?: string;
    postal_code: string;
    neighborhood?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    website_url?: string | null;
    phone?: string | null;
    description?: string | null;
    pet_policy?: string | null;
    parking_information?: string | null;
    amenities?: string[];
    property_status?: PropertyStatus;
    source_name?: string;
    source_url?: string | null;
    source_type?: PropertySourceRecord["source_type"];
    verification_status?: VerificationStatus;
    verification_notes?: string | null;
    verification_source?: VerificationSource | null;
    verified_at?: string | null;
    fee_schedule?: FeeSchedule | null;
  },
  adminDb?: CatalogAdminDb
): Promise<PropertyWithIntelligence> {
  const baseSlug = slugify(`${input.property_name}-${input.city}`);
  const uniqueSlug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;
  const normalizedVerifiedAt = input.verified_at?.trim() || null;

  if (isSupabaseServerConfigured()) {
    const supabase =
      adminDb && adminDb !== "local-admin"
        ? adminDb
        : await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data: createdRow } = assertSupabaseWrite(await supabase
      .from("properties")
      .insert({
        property_name: input.property_name.trim(),
        slug: uniqueSlug,
        address: input.address.trim(),
        city: input.city.trim(),
        state: input.state?.trim() || "TX",
        postal_code: input.postal_code.trim(),
        neighborhood: input.neighborhood?.trim() || null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        website_url: input.website_url?.trim() || null,
        phone: input.phone?.trim() || null,
        description: input.description?.trim() || null,
        pet_policy: input.pet_policy?.trim() || null,
        parking_information: input.parking_information?.trim() || null,
        amenities: input.amenities ?? [],
        property_status: input.property_status || "ACTIVE",
        verification_source: input.verification_source ?? null,
        verified_at: normalizedVerifiedAt,
        fee_schedule: input.fee_schedule ?? null,
        is_demo_seed: false,
      })
      .select("id")
      .single(), "insert", "properties");

    if (!createdRow) {
      throw new Error("Failed to create property.");
    }

    assertSupabaseWrite(await supabase.from("property_sources").insert({
      property_id: createdRow.id,
      source_name: input.source_name || "Agent Direct Entry",
      source_url: input.source_url?.trim() || input.website_url?.trim() || null,
      source_type: input.source_type || "MANUAL_ENTRY",
      verification_notes: input.verification_notes?.trim() || null,
      verification_status: input.verification_status || "NEEDS_CONFIRMATION",
    }), "insert", "property_sources");

    const reloaded = await getPropertyByIdForAgent(authUserId, createdRow.id);
    if (!reloaded) throw new Error("Failed to reload created property.");
    return reloaded;
  }

  const propId = await localCatalogWrite(authUserId, adminDb, async (tx) => {
    const res = await tx.query<{ id: string }>(
      `INSERT INTO public.properties (
         property_name, slug, address, city, state, postal_code, neighborhood,
         latitude, longitude, website_url, phone, description, pet_policy,
         parking_information, amenities, property_status,
         verification_source, verified_at, fee_schedule, is_demo_seed
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,FALSE)
       RETURNING id`,
      [
        input.property_name.trim(),
        uniqueSlug,
        input.address.trim(),
        input.city.trim(),
        input.state?.trim() || "TX",
        input.postal_code.trim(),
        input.neighborhood?.trim() || null,
        input.latitude ?? null,
        input.longitude ?? null,
        input.website_url?.trim() || null,
        input.phone?.trim() || null,
        input.description?.trim() || null,
        input.pet_policy?.trim() || null,
        input.parking_information?.trim() || null,
        input.amenities ?? [],
        input.property_status || "ACTIVE",
        input.verification_source ?? null,
        normalizedVerifiedAt,
        input.fee_schedule ? JSON.stringify(input.fee_schedule) : null,
      ]
    );
    const id = res.rows[0].id;

    await tx.query(
      `INSERT INTO public.property_sources (
         property_id, source_name, source_url, source_type, verification_notes,
         last_checked_at, verification_status
       ) VALUES ($1, $2, $3, $4, $5, NOW(), $6)`,
      [
        id,
        input.source_name || "Agent Direct Entry",
        input.source_url?.trim() || input.website_url?.trim() || null,
        input.source_type || "MANUAL_ENTRY",
        input.verification_notes?.trim() || null,
        input.verification_status || "NEEDS_CONFIRMATION",
      ]
    );

    return id;
  });

  const created = await getPropertyByIdForAgent(authUserId, propId);
  if (!created) {
    throw new Error("Failed to reload created property.");
  }
  return created;
}

export async function updateSharedProperty(
  authUserId: string,
  propertyId: string,
  updates: Partial<{
    property_name: string;
    address: string;
    city: string;
    postal_code: string;
    neighborhood: string | null;
    website_url: string | null;
    phone: string | null;
    description: string | null;
    pet_policy: string | null;
    parking_information: string | null;
    amenities: string[];
    property_status: PropertyStatus;
    verification_source: VerificationSource | null;
    verified_at: string | null;
    fee_schedule: FeeSchedule | null;
  }>,
  adminDb?: CatalogAdminDb
): Promise<PropertyWithIntelligence | null> {
  if (isSupabaseServerConfigured()) {
    const supabase =
      adminDb && adminDb !== "local-admin"
        ? adminDb
        : await createSupabaseServerClient();
    if (!supabase) return null;
    const patch: Record<string, unknown> = {};
    if (updates.property_name !== undefined)
      patch.property_name = updates.property_name.trim();
    if (updates.address !== undefined) patch.address = updates.address.trim();
    if (updates.city !== undefined) patch.city = updates.city.trim();
    if (updates.postal_code !== undefined)
      patch.postal_code = updates.postal_code.trim();
    if (updates.neighborhood !== undefined)
      patch.neighborhood = updates.neighborhood?.trim() || null;
    if (updates.website_url !== undefined)
      patch.website_url = updates.website_url?.trim() || null;
    if (updates.phone !== undefined) patch.phone = updates.phone?.trim() || null;
    if (updates.description !== undefined)
      patch.description = updates.description?.trim() || null;
    if (updates.pet_policy !== undefined)
      patch.pet_policy = updates.pet_policy?.trim() || null;
    if (updates.parking_information !== undefined)
      patch.parking_information = updates.parking_information?.trim() || null;
    if (updates.amenities !== undefined) patch.amenities = updates.amenities;
    if (updates.property_status !== undefined)
      patch.property_status = updates.property_status;
    if (updates.verification_source !== undefined)
      patch.verification_source = updates.verification_source ?? null;
    if (updates.verified_at !== undefined)
      patch.verified_at = updates.verified_at?.trim() || null;
    if (updates.fee_schedule !== undefined)
      patch.fee_schedule = updates.fee_schedule ?? null;

    if (Object.keys(patch).length === 0) {
      return getPropertyByIdForAgent(authUserId, propertyId);
    }

    assertSupabaseUpdateMatched(await supabase.from("properties").update(patch).eq("id", propertyId).select("id"), "properties");
    return getPropertyByIdForAgent(authUserId, propertyId);
  }

  await localCatalogWrite(authUserId, adminDb, async (tx) => {
    const curRes = await tx.query<RawPropertyRow>(
      "SELECT * FROM public.properties WHERE id = $1 LIMIT 1",
      [propertyId]
    );
    const cur = curRes.rows[0];
    if (!cur) return;

    const nextFeeSchedule =
      updates.fee_schedule !== undefined
        ? updates.fee_schedule
          ? JSON.stringify(updates.fee_schedule)
          : null
        : cur.fee_schedule
          ? JSON.stringify(cur.fee_schedule)
          : null;

    await tx.query(
      `UPDATE public.properties
       SET property_name = $1,
           address = $2,
           city = $3,
           postal_code = $4,
           neighborhood = $5,
           website_url = $6,
           phone = $7,
           description = $8,
           pet_policy = $9,
           parking_information = $10,
           amenities = $11,
           property_status = $12,
           verification_source = $13,
           verified_at = $14,
           fee_schedule = $15::jsonb
       WHERE id = $16`,
      [
        updates.property_name?.trim() ?? cur.property_name,
        updates.address?.trim() ?? cur.address,
        updates.city?.trim() ?? cur.city,
        updates.postal_code?.trim() ?? cur.postal_code,
        updates.neighborhood !== undefined
          ? updates.neighborhood?.trim() || null
          : cur.neighborhood,
        updates.website_url !== undefined
          ? updates.website_url?.trim() || null
          : cur.website_url,
        updates.phone !== undefined
          ? updates.phone?.trim() || null
          : cur.phone,
        updates.description !== undefined
          ? updates.description?.trim() || null
          : cur.description,
        updates.pet_policy !== undefined
          ? updates.pet_policy?.trim() || null
          : cur.pet_policy,
        updates.parking_information !== undefined
          ? updates.parking_information?.trim() || null
          : cur.parking_information,
        updates.amenities ?? cur.amenities,
        updates.property_status ?? cur.property_status,
        updates.verification_source !== undefined
          ? updates.verification_source ?? null
          : cur.verification_source ?? null,
        updates.verified_at !== undefined
          ? updates.verified_at?.trim() || null
          : cur.verified_at ?? null,
        nextFeeSchedule,
        propertyId,
      ]
    );
  });

  return getPropertyByIdForAgent(authUserId, propertyId);
}

export async function addFloorPlanToProperty(
  authUserId: string,
  propertyId: string,
  input: {
    floor_plan_name: string;
    bedrooms: number;
    bathrooms: number;
    square_feet?: number | null;
    pricing_min?: number | null;
    pricing_max?: number | null;
    availability_status?: FloorPlanRecord["availability_status"];
  },
  adminDb?: CatalogAdminDb
): Promise<FloorPlanRecord> {
  if (isSupabaseServerConfigured()) {
    const supabase =
      adminDb && adminDb !== "local-admin"
        ? adminDb
        : await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data } = assertSupabaseWrite(await supabase
      .from("floor_plans")
      .insert({
        property_id: propertyId,
        floor_plan_name: input.floor_plan_name.trim(),
        bedrooms: input.bedrooms,
        bathrooms: input.bathrooms,
        square_feet: input.square_feet ?? null,
        pricing_min: input.pricing_min ?? null,
        pricing_max: input.pricing_max ?? null,
        availability_status: input.availability_status || "AVAILABLE",
      })
      .select("*")
      .single(), "insert", "floor_plans");
    if (!data) {
      throw new Error("Failed to add floor plan.");
    }
    return {
      ...(data as FloorPlanRecord),
      bedrooms: Number(data.bedrooms),
      bathrooms: Number(data.bathrooms),
    };
  }

  return localCatalogWrite(authUserId, adminDb, async (tx) => {
    const res = await tx.query<FloorPlanRecord>(
      `INSERT INTO public.floor_plans (
         property_id, floor_plan_name, bedrooms, bathrooms, square_feet,
         pricing_min, pricing_max, availability_status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING *`,
      [
        propertyId,
        input.floor_plan_name.trim(),
        input.bedrooms,
        input.bathrooms,
        input.square_feet ?? null,
        input.pricing_min ?? null,
        input.pricing_max ?? null,
        input.availability_status || "AVAILABLE",
      ]
    );
    return res.rows[0];
  });
}

export async function recordPropertyVerificationAndPricing(
  authUserId: string,
  propertyId: string,
  input: {
    floor_plan_id?: string | null;
    minimum_price?: number | null;
    maximum_price?: number | null;
    special_offer?: string | null;
    fee_notes?: string | null;
    verification_status: VerificationStatus;
    source_name: string;
    source_type: PropertySourceRecord["source_type"];
    source_url?: string | null;
    verification_notes?: string | null;
  },
  adminDb?: CatalogAdminDb
): Promise<PropertyWithIntelligence | null> {
  if (isSupabaseServerConfigured()) {
    const supabase =
      adminDb && adminDb !== "local-admin"
        ? adminDb
        : await createSupabaseServerClient();
    if (!supabase) return null;

    const { data: srcRow } = assertSupabaseWrite(await supabase
      .from("property_sources")
      .insert({
        property_id: propertyId,
        source_name: input.source_name.trim(),
        source_url: input.source_url?.trim() || null,
        source_type: input.source_type,
        verification_notes: input.verification_notes?.trim() || null,
        last_checked_at: new Date().toISOString(),
        verification_status: input.verification_status,
      })
      .select("id")
      .single(), "insert", "property_sources");

    if (!srcRow) {
      throw new Error("Failed to record source.");
    }

    if (
      input.minimum_price !== null ||
      input.maximum_price !== null ||
      input.special_offer ||
      input.fee_notes
    ) {
      assertSupabaseWrite(await supabase.from("property_pricing").insert({
        property_id: propertyId,
        floor_plan_id: input.floor_plan_id || null,
        minimum_price: input.minimum_price ?? null,
        maximum_price: input.maximum_price ?? null,
        special_offer: input.special_offer?.trim() || null,
        fee_notes: input.fee_notes?.trim() || null,
        effective_date: new Date().toISOString().slice(0, 10),
        source_id: srcRow.id,
        verification_status: input.verification_status,
      }), "insert", "property_pricing");
    }

    return getPropertyByIdForAgent(authUserId, propertyId);
  }

  await localCatalogWrite(authUserId, adminDb, async (tx) => {
    const srcRes = await tx.query<{ id: string }>(
      `INSERT INTO public.property_sources (
         property_id, source_name, source_url, source_type, verification_notes,
         last_checked_at, verification_status
       ) VALUES ($1,$2,$3,$4,$5,NOW(),$6)
       RETURNING id`,
      [
        propertyId,
        input.source_name.trim(),
        input.source_url?.trim() || null,
        input.source_type,
        input.verification_notes?.trim() || null,
        input.verification_status,
      ]
    );

    const sourceId = srcRes.rows[0].id;

    if (
      input.minimum_price !== null ||
      input.maximum_price !== null ||
      input.special_offer ||
      input.fee_notes
    ) {
      await tx.query(
        `INSERT INTO public.property_pricing (
           property_id, floor_plan_id, minimum_price, maximum_price,
           special_offer, fee_notes, effective_date, source_id, verification_status
         ) VALUES ($1,$2,$3,$4,$5,$6,CURRENT_DATE,$7,$8)`,
        [
          propertyId,
          input.floor_plan_id || null,
          input.minimum_price ?? null,
          input.maximum_price ?? null,
          input.special_offer?.trim() || null,
          input.fee_notes?.trim() || null,
          sourceId,
          input.verification_status,
        ]
      );
    }
  });

  return getPropertyByIdForAgent(authUserId, propertyId);
}
