import { parse } from "csv-parse/sync";
import { z } from "zod";
import {
  propertyCreateSchema,
  floorPlanCreateSchema,
  pricingCreateSchema,
  locatorNotesUpdateSchema,
} from "@/lib/validations/schemas";

const identity = z.object({
  external_id: z
    .union([z.number().int(), z.string()])
    .transform(String)
    .pipe(z.string().trim().min(1).max(200)),
  observed_at: z
    .string()
    .datetime({ offset: true })
    .refine((s) => Date.parse(s) <= Date.now() + 60000),
});
const community = propertyCreateSchema
  .omit({
    property_status: true,
    source_name: true,
    source_type: true,
    source_url: true,
    verification_status: true,
    verification_notes: true,
  })
  .extend({
    state: z.literal("TX"),
    postal_code: z
      .string()
      .regex(/^\d{5}(?:-\d{4})?$/)
      .transform((v) => v.slice(0, 5)),
    website_url: z
      .string()
      .url()
      .regex(/^https?:\/\//)
      .optional(),
    amenities: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
  })
  .merge(identity)
  .merge(floorPlanCreateSchema.partial())
  .merge(
    pricingCreateSchema.pick({
      minimum_price: true,
      maximum_price: true,
      special_offer: true,
      fee_notes: true,
    }),
  )
  .merge(locatorNotesUpdateSchema.omit({ payout_speed_rating: true }))
  .extend({
    unit_number: z.string().trim().min(1).max(60).optional(),
    building: z.string().trim().max(60).optional(),
    unit_rent: z.coerce.number().int().positive().max(50000).optional(),
    available_on: z.string().date().optional(),
    unit_status: z
      .enum(["AVAILABLE", "LEASED", "WAITLIST", "UNKNOWN"])
      .optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const invalid = (field: string) =>
      ctx.addIssue({
        code: "custom",
        path: [field],
        message: "Invalid combination",
      });
    if (v.floor_plan_name && (v.bedrooms == null || v.bathrooms == null))
      invalid("bedrooms/bathrooms");
    if (
      !v.floor_plan_name &&
      [
        v.bedrooms,
        v.bathrooms,
        v.square_feet,
        v.pricing_min,
        v.pricing_max,
        v.availability_status,
      ].some((x) => x != null)
    )
      invalid("floor_plan_name");
    if (
      !v.unit_number &&
      (v.unit_rent || v.unit_status || v.available_on || v.building)
    )
      invalid("unit_number");
    if (
      (v.minimum_price ?? 0) > (v.maximum_price ?? Infinity) ||
      (v.pricing_min ?? 0) > (v.pricing_max ?? Infinity)
    )
      invalid("price range");
    if ((v.latitude == null) !== (v.longitude == null)) invalid("coordinates");
    if (/\[(?:demo|synthetic)/i.test(v.property_name)) invalid("demo data");
  });
export type Config = {
  kind: "community" | "context";
  mapping: Record<string, string>;
};
export const maxBytes = 1_000_000;
function pathValue(row: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (v, key) =>
        v && typeof v === "object" && Object.hasOwn(v, key)
          ? (v as Record<string, unknown>)[key]
          : undefined,
      row,
    );
}
export function normalize(text: string, format: string, config: Config) {
  try {
    if (Buffer.byteLength(text) > maxBytes)
      return [{ error: "Split files into 1 MB batches" }];
    const rows: unknown[] =
      format === "csv"
        ? parse(text, {
            bom: true,
            columns: (headers: string[]) => {
              if (
                new Set(headers).size !== headers.length ||
                headers.includes("")
              )
                throw Error();
              return headers;
            },
            trim: true,
            skip_empty_lines: true,
          })
        : JSON.parse(text);
    if (!Array.isArray(rows) || !rows.length || rows.length > 250)
      return [{ error: "Expected 1–250 rows" }];
    return rows.map((original) => {
      if (!original || typeof original !== "object" || Array.isArray(original))
        return { error: "Expected an object" };
      if (
        /"(?:authorization|password|secret|token|api[_-]?key|access_token|is_demo_seed|synthetic)"\s*:/i.test(
          JSON.stringify(original),
        )
      )
        return { error: "Sensitive or test column rejected" };
      const pairs = Object.keys(config.mapping).length
        ? Object.entries(config.mapping).map(
            ([name, path]) => [name, pathValue(original, path)] as const,
          )
        : Object.entries(original);
      const record: Record<string, unknown> = Object.create(null);
      for (const [k, value] of pairs) {
        let v = typeof value === "string" ? value.trim() : value;
        if (v == null || v === "") continue;
        if (k === "amenities" && typeof v === "string") v = v.split("|");
        if (
          k.startsWith("accepts_") &&
          typeof v === "string" &&
          /^(true|false)$/i.test(v)
        )
          v = v.toLowerCase() === "true";
        if (k === "unit_number" || k === "building") v = String(v);
        if (k === "state" && typeof v === "string") v = v.toUpperCase();
        record[k] = v;
      }
      const result = (
        config.kind === "community" ? community : identity.passthrough()
      ).safeParse(record);
      return result.success
        ? { original, mapped: result.data }
        : {
            error:
              "Check " +
              (result.error.issues[0].path.join(".") || "unmapped columns"),
          };
    });
  } catch {
    return [{ error: "Malformed file or invalid provider mapping" }];
  }
}
