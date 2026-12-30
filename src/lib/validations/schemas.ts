import { z } from "zod";
import { SOFT_BUDGET_CAP } from "@/lib/config/budget";
import { CLIENT_STATUSES } from "@/types/domain";

const httpUrl = (message: string) =>
  z
    .string()
    .trim()
    .url(message)
    .refine(
      (value) => {
        try {
          const protocol = new URL(value).protocol;
          return protocol === "https:" || protocol === "http:";
        } catch {
          return false;
        }
      },
      { message: "Enter a valid http:// or https:// URL" }
    );

export const uuidParamSchema = z.string().uuid("Invalid identifier.");

const isoDateSchema = z
  .string()
  .trim()
  .date("Enter a valid date (YYYY-MM-DD)");

const optionalIsoDateSchema = isoDateSchema
  .optional()
  .nullable()
  .or(z.literal(""));

const isoDateOrDateTimeSchema = z.union(
  [
    isoDateSchema,
    z
      .string()
      .trim()
      .datetime({ offset: true })
      .refine(
        (value) => z.string().date().safeParse(value.slice(0, 10)).success,
        { message: "Enter a valid calendar date" }
      ),
  ],
  {
    errorMap: () => ({
      message: "Enter a valid ISO date (YYYY-MM-DD) or ISO timestamp",
    }),
  }
);

const optionalIsoDateOrDateTimeSchema = isoDateOrDateTimeSchema
  .optional()
  .nullable()
  .or(z.literal(""));

export const signupSchema = z.object({
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(100),
  email: z.string().trim().email("Enter a valid email address").toLowerCase(),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  businessName: z.string().trim().max(120).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  agentSlug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]*$/, "Slug can only contain lowercase letters, numbers, and hyphens")
    .max(50)
    .optional()
    .or(z.literal("")),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").toLowerCase(),
  password: z.string().min(1, "Password is required").max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").toLowerCase(),
});

export const newPasswordSchema = z.string().min(8, "Password must be at least 8 characters").max(128)
  .refine(value => new TextEncoder().encode(value).length <= 72, "Password must be at most 72 bytes");
export const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/), password: newPasswordSchema,
}).strict();

export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  businessName: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  agentSlug: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9-]+$/, "Use lowercase letters, numbers, and hyphens only"),
  bio: z.string().trim().max(600).optional().nullable(),
  marketFocus: z.string().trim().min(2).max(100).optional(),
  trecLicenseNumber: z.string().trim().max(40).optional().nullable(),
  sponsoringBrokerName: z.string().trim().max(140).optional().nullable(),
  iabsUrl: httpUrl("Enter a valid https:// URL for your IABS form")
    .optional()
    .nullable()
    .or(z.literal("")),
  consumerProtectionUrl: httpUrl(
    "Enter a valid https:// URL for the TREC Consumer Protection Notice"
  )
    .optional()
    .nullable()
    .or(z.literal("")),
});

export const locatorNotesUpdateSchema = z.object({
  management_company: z.string().trim().max(140).optional().nullable(),
  send_commission_pct: z.coerce.number().min(0).max(200).optional().nullable(),
  escort_commission_pct: z.coerce.number().min(0).max(200).optional().nullable(),
  flat_bonus_amount: z.coerce.number().int().min(0).max(25000).optional().nullable(),
  min_lease_months: z.coerce.number().int().min(1).max(36).optional().nullable(),
  income_requirement_multiplier: z.coerce.number().min(1).max(10).optional().nullable(),
  guest_card_rules: z.string().trim().max(2000).optional().nullable(),
  payout_speed_rating: z
    .enum(["FAST_UNDER_30D", "STANDARD_30_60D", "SLOW_60_90D", "DIFFICULT"])
    .optional()
    .nullable(),
  min_credit_score: z.coerce.number().int().min(300).max(850).optional().nullable(),
  accepts_broken_leases: z.boolean().optional(),
  broken_lease_conditions: z.string().trim().max(1000).optional().nullable(),
  accepts_evictions: z.boolean().optional(),
  eviction_conditions: z.string().trim().max(1000).optional().nullable(),
  accepts_criminal_background: z.boolean().optional(),
  background_conditions: z.string().trim().max(1000).optional().nullable(),
  accepts_co_signers: z.boolean().optional(),
  restricted_dog_breeds: z.string().trim().max(1000).optional().nullable(),
});

export const clientCreateSchema = z.object({
  full_name: z.string().trim().min(2, "Client name is required").max(120),
  email: z.string().trim().email("Invalid email").optional().nullable().or(z.literal("")),
  phone: z.string().trim().max(30).optional().nullable(),
  status: z.enum(CLIENT_STATUSES as [string, ...string[]]).default("New Lead"),
  move_in_date: z.string().trim().max(60).optional().nullable(),
  budget_min: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  budget_max: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  preferred_locations: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  bedroom_count: z.coerce.number().min(0).max(10).optional().nullable(),
  bathroom_count: z.coerce.number().min(0).max(10).optional().nullable(),
  notes: z.string().trim().max(4000).optional().nullable(),
});

export const clientUpdateSchema = clientCreateSchema.partial().extend({
  is_archived: z.boolean().optional(),
  leased_property_id: z.string().uuid().optional().nullable().or(z.literal("")),
  lease_start_date: optionalIsoDateSchema,
  lease_end_date: optionalIsoDateSchema,
  renewal_reminder_sent: z.boolean().optional(),
});

export const petsRequiredSchema = z.enum([
  "none",
  "dog",
  "cat",
  "other",
  "unknown",
]);

export const provenanceMethodSchema = z.enum([
  "literal",
  "inferred",
  "default",
]);

export const fieldProvenanceEntrySchema = z.object({
  source_span: z.string().max(500).nullable(),
  confidence: z.number().min(0).max(1),
  method: provenanceMethodSchema,
});

export const criteriaFieldProvenanceSchema = z
  .record(z.string().min(1).max(64), fieldProvenanceEntrySchema)
  .refine(
    (o) => Object.keys(o).length <= 30,
    "Too many provenance entries"
  );

export const verificationSourceSchema = z.enum([
  "leasing_office",
  "mls",
  "website",
  "manual",
]);

const feeScheduleItemSchema = z.object({
  required: z.boolean().optional(),
  label: z.string().trim().min(1).max(120),
  amount: z.number().min(0).max(50000),
  frequency: z.enum(["one_time", "monthly", "conditional"]),
  notes: z.string().trim().max(300).optional().nullable(),
});

const feeAmountSchema = z.number().min(0).max(50000).optional().nullable();

export const monthlyFeesStatusSchema = z.enum(["verified", "none", "unknown"]);

export const feeScheduleSchema = z
  .object({
    monthly_fees_status: monthlyFeesStatusSchema.optional().nullable(),
    application_fee: feeAmountSchema,
    admin_fee: feeAmountSchema,
    security_deposit: feeAmountSchema,
    pet_fee: feeAmountSchema,
    pet_deposit: feeAmountSchema,
    pet_rent: feeAmountSchema,
    parking_fee: feeAmountSchema,
    trash_fee: feeAmountSchema,
    amenity_fee: feeAmountSchema,
    other_fees: z.array(feeScheduleItemSchema).max(20).optional(),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .catchall(
    z.union([
      z.number().min(0).max(50000),
      z.string().trim().max(300),
      z.boolean(),
      z.null(),
    ])
  )
  .refine(
    (o) => Object.keys(o).length <= 30,
    "Too many fee schedule entries"
  )
  .superRefine((schedule, ctx) => {
    const hasTrash = typeof schedule.trash_fee === "number";
    const hasAmenity = typeof schedule.amenity_fee === "number";
    const requiredOther = (schedule.other_fees ?? []).filter(
      (f) => f.frequency === "monthly" && f.required !== false
    );
    const hasMandatoryEntry = hasTrash || hasAmenity || requiredOther.length > 0;
    const hasPositiveMandatory =
      (schedule.trash_fee ?? 0) > 0 ||
      (schedule.amenity_fee ?? 0) > 0 ||
      requiredOther.some((f) => f.amount > 0);
    if (schedule.monthly_fees_status === "none" && hasPositiveMandatory) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["monthly_fees_status"],
        message:
          "monthly_fees_status cannot be 'none' when positive mandatory monthly fees are recorded",
      });
    }
    if (schedule.monthly_fees_status === "verified" && !hasMandatoryEntry) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["monthly_fees_status"],
        message:
          "Use monthly_fees_status 'none' when no mandatory monthly fees apply, or record mandatory monthly fee amounts",
      });
    }
  });

export const extractedPreferencesSchema = z.object({
  preferred_cities: z.array(z.string().max(80)).max(20).default([]),
  preferred_neighborhoods: z.array(z.string().max(80)).max(20).default([]),
  commute_destination: z.string().max(200).nullable().default(null),
  maximum_commute_minutes: z.number().int().positive().max(180).nullable().default(null),
  budget_min: z.number().int().min(0).max(50000).nullable().default(null),
  budget_max: z.number().int().min(0).max(50000).nullable().default(null),
  budget_basis: z.enum(["base_rent", "total_monthly", "unknown"]).default("unknown"),
  budget_soft: z.number().min(0).max(50000 + SOFT_BUDGET_CAP).nullable().default(null),
  bedroom_count: z.number().min(0).max(10).nullable().default(null),
  bathroom_count: z.number().min(0).max(10).nullable().default(null),
  amenities: z.array(z.string().max(80)).max(30).default([]),
  pet_requirements: z.string().max(500).nullable().default(null),
  pets_required: petsRequiredSchema.default("unknown"),
  parking_requirements: z.string().max(500).nullable().default(null),
  parking_required: z.boolean().nullable().default(null),
  lifestyle_preferences: z.string().max(500).nullable().default(null),
  move_in_date: z.string().max(80).nullable().default(null),
  move_in_month: z.number().int().min(1).max(12).nullable().default(null),
  move_in_year: z.number().int().min(1900).max(2100).nullable().default(null),
  move_in_flexible: z.boolean().default(false),
  additional_requirements: z.string().max(1500).nullable().default(null),
  field_provenance: criteriaFieldProvenanceSchema.default({}),
});

export const followUpQuestionsSchema = z.object({
  questions: z.array(z.string().min(5).max(300)).max(3),
  missing_critical_fields: z.array(z.string()),
});

export const matchExplanationSchema = z.object({
  explanation: z.string().min(10).max(1200),
});

export const rationaleCriterionResultSchema = z.object({
  field: z.string().trim().min(1).max(60),
  required: z.string().trim().min(1).max(300),
  actual: z.string().trim().min(1).max(400),
  pass: z.boolean(),
  source_field: z.string().trim().min(1).max(120),
});

export const rationaleCitedItemSchema = z.object({
  text: z.string().trim().min(1).max(600),
  source_field: z.string().trim().min(1).max(120),
});

export const matchRationaleSchema = z.object({
  criterion_results: z.array(rationaleCriterionResultSchema).max(20),
  differentiators: z.array(rationaleCitedItemSchema).max(6),
  caveats: z.array(rationaleCitedItemSchema).max(6),
});

export const matchReasonChipSchema = z.object({
  label: z.string().trim().min(1).max(160),
  source_field: z.string().trim().min(1).max(120),
  kind: z.enum(["delta", "criterion", "record"]),
});

export const matchReasonChipsSchema = z.array(matchReasonChipSchema).max(3);

export const FOLLOW_UP_DRAFT_MAX_LENGTH = {
  sms: 319,
  email: 2000,
} as const;

export const followUpDraftRequestSchema = z.object({
  clientId: z.string().uuid(),
  channel: z.enum(["sms", "email"]).default("sms"),
  selectedPropertyIds: z.array(z.string().uuid()).max(10).optional(),
});

export function getFollowUpDraftSchema(channel: "sms" | "email") {
  return z
    .string()
    .trim()
    .min(10, "Draft is too short")
    .max(FOLLOW_UP_DRAFT_MAX_LENGTH[channel]);
}

export const followUpDraftSchema = getFollowUpDraftSchema("email");

export const comparisonSynthesisSchema = z.object({
  summary_note: z.string().trim().min(1).max(1000),
  items: z
    .array(
      z.object({
        property_id: z.string().trim().min(1),
        pros: z.array(z.string().max(600)).max(5),
        cons: z.array(z.string().max(600)).max(5),
        estimated_monthly_note: z.string().max(400),
        verified_move_in_fees_note: z.string().max(400),
      })
    )
    .max(20),
});

export const propertyCreateSchema = z.object({
  property_name: z.string().trim().min(2).max(160),
  address: z.string().trim().min(3).max(200),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(20).default("TX"),
  postal_code: z.string().trim().min(3).max(20),
  neighborhood: z.string().trim().max(100).optional().nullable(),
  latitude: z.coerce.number().min(-90).max(90).optional().nullable(),
  longitude: z.coerce.number().min(-180).max(180).optional().nullable(),
  website_url: httpUrl("Enter a valid https:// URL").optional().nullable().or(z.literal("")),
  phone: z.string().trim().max(30).optional().nullable(),
  description: z.string().trim().max(3000).optional().nullable(),
  pet_policy: z.string().trim().max(1500).optional().nullable(),
  parking_information: z.string().trim().max(1500).optional().nullable(),
  amenities: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  property_status: z.enum(["ACTIVE", "LEASE_UP", "INACTIVE"]).default("ACTIVE"),
  source_name: z.string().trim().min(2).max(160).default("Agent Direct Entry"),
  source_url: httpUrl("Enter a valid https:// URL").optional().nullable().or(z.literal("")),
  source_type: z
    .enum([
      "PROPERTY_WEBSITE",
      "LEASING_OFFICE",
      "AUTHORIZED_FEED",
      "AGENT_TOUR",
      "MANUAL_ENTRY",
    ])
    .default("MANUAL_ENTRY"),
  verification_status: z
    .enum(["VERIFIED", "NEEDS_CONFIRMATION", "OUTDATED"])
    .default("NEEDS_CONFIRMATION"),
  verification_notes: z.string().trim().max(1000).optional().nullable(),
  verification_source: verificationSourceSchema.optional().nullable(),
  verified_at: z
    .string()
    .trim()
    .datetime({ offset: true })
    .optional()
    .nullable()
    .or(z.literal("")),
  fee_schedule: feeScheduleSchema.optional().nullable(),
});

export const floorPlanCreateSchema = z.object({
  floor_plan_name: z.string().trim().min(1).max(120),
  bedrooms: z.coerce.number().min(0).max(10),
  bathrooms: z.coerce.number().min(0.5).max(10),
  square_feet: z.coerce.number().int().min(100).max(20000).optional().nullable(),
  pricing_min: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  pricing_max: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  availability_status: z
    .enum(["AVAILABLE", "LIMITED", "WAITLIST", "UNKNOWN"])
    .default("AVAILABLE"),
});

export const pricingCreateSchema = z.object({
  floor_plan_id: z.string().uuid().optional().nullable().or(z.literal("")),
  minimum_price: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  maximum_price: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  special_offer: z.string().trim().max(500).optional().nullable(),
  fee_notes: z.string().trim().max(1000).optional().nullable(),
  verification_status: z
    .enum(["VERIFIED", "NEEDS_CONFIRMATION", "OUTDATED"])
    .default("VERIFIED"),
  source_name: z.string().trim().min(2).max(160).default("Leasing Office Audit"),
  source_type: z
    .enum([
      "PROPERTY_WEBSITE",
      "LEASING_OFFICE",
      "AUTHORIZED_FEED",
      "AGENT_TOUR",
      "MANUAL_ENTRY",
    ])
    .default("LEASING_OFFICE"),
  source_url: httpUrl("Enter a valid https:// URL").optional().nullable().or(z.literal("")),
  verification_notes: z.string().trim().max(1000).optional().nullable(),
});

export const interactionCreateSchema = z.object({
  client_id: z.string().uuid(),
  interaction_type: z.enum([
    "NOTE",
    "CALL",
    "EMAIL",
    "SMS",
    "CONCIERGE_INTAKE",
    "COMPARISON_SHARED",
    "TOUR_UPDATE",
  ]),
  content: z.string().trim().min(1, "Interaction content is required").max(4000),
});

export const taskCreateSchema = z.object({
  client_id: z.string().uuid().optional().nullable().or(z.literal("")),
  title: z.string().trim().min(2, "Task title is required").max(200),
  description: z.string().trim().max(2000).optional().nullable(),
  due_date: optionalIsoDateOrDateTimeSchema,
  status: z.enum(["PENDING", "IN_PROGRESS", "COMPLETED"]).default("PENDING"),
});

export const tourCreateSchema = z.object({
  client_id: z.string().uuid(),
  property_id: z.string().uuid(),
  scheduled_at: z.string().datetime({offset:true}),
  status: z.enum(["REQUESTED", "CONFIRMED", "COMPLETED", "CANCELLED"]).default("CONFIRMED"),
  notes: z.string().trim().max(2000).optional().nullable(),
  guest_card_registered: z.boolean().optional(),
  guest_card_confirmation_note: z.string().trim().max(500).optional().nullable(),
  leasing_contact_name: z.string().trim().max(120).optional().nullable(),
  leasing_contact_phone: z.string().trim().max(40).optional().nullable(),
});

export const tourUpdateSchema = z.object({
  scheduled_at: z.string().datetime({offset:true}).optional(),
  id: z.string().uuid(),
  status: z.enum(["REQUESTED", "CONFIRMED", "COMPLETED", "CANCELLED"]).optional(),
  guest_card_registered: z.boolean().optional(),
  guest_card_confirmation_note: z.string().trim().max(500).optional().nullable(),
  leasing_contact_name: z.string().trim().max(120).optional().nullable(),
  leasing_contact_phone: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const tourPassportUpdateSchema = z.object({
  guest_card_confirmed: z.boolean().optional(),
  post_tour_rating: z.coerce.number().int().min(1).max(5).optional().nullable(),
  post_tour_feedback: z.string().trim().max(1000).optional().nullable(),
});

export const comparisonFeedbackSchema = z.object({
  comparison_property_id: z.string().uuid(),
  renter_reaction: z.enum(["LOVE", "LIKE", "PASS"]).nullable(),
  renter_comment: z.string().trim().max(1000).optional().nullable(),
});

export const commissionCreateSchema = z.object({
  tour_id: z.string().uuid().optional().nullable(),
  client_id: z.string().uuid().optional().nullable().or(z.literal("")),
  property_id: z.string().uuid().optional().nullable().or(z.literal("")),
  invoice_number: z.string().trim().max(60).optional().nullable(),
  unit_number: z.string().trim().max(40).optional().nullable(),
  lease_term_months: z.coerce.number().int().min(1).max(36).default(12),
  monthly_rent: z.coerce.number().int().min(0).max(50000),
  referral_type: z.enum(["SEND", "ESCORT", "FLAT"]).default("ESCORT"),
  commission_pct: z.coerce.number().min(0).max(200).optional().nullable(),
  flat_bonus_amount: z.coerce.number().int().min(0).max(25000).default(0),
  brokerage_split_pct: z.coerce.number().min(0).max(100).default(80),
  move_in_date: optionalIsoDateSchema,
  lease_end_date: optionalIsoDateSchema,
  expected_payout_days: z.coerce.number().int().min(1).max(365).default(45),
  status: z
    .enum(["PENDING_MOVE_IN", "INVOICE_SENT", "OVERDUE", "PAID", "DISPUTED"])
    .default("PENDING_MOVE_IN"),
  property_accounting_email: z
    .string()
    .trim()
    .email("Enter a valid property accounting email")
    .optional()
    .nullable()
    .or(z.literal("")),
  guest_card_confirmed: z.boolean().default(false),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const commissionUpdateSchema = z.object({
  id: z.string().uuid(),
  status: z
    .enum(["PENDING_MOVE_IN", "INVOICE_SENT", "OVERDUE", "PAID", "DISPUTED"])
    .optional(),
  guest_card_confirmed: z.boolean().optional(),
  unit_number: z.string().trim().max(40).optional().nullable(),
  property_accounting_email: z
    .string()
    .trim()
    .email("Enter a valid property accounting email")
    .optional()
    .nullable()
    .or(z.literal("")),
  notes: z.string().trim().max(2000).optional().nullable(),
});

export const comparisonCreateSchema = z.object({
  client_id: z.string().uuid().optional().nullable().or(z.literal("")),
  title: z.string().trim().min(2, "Report title is required").max(160),
  summary_note: z.string().trim().max(2000).optional().nullable(),
  status: z.enum(["DRAFT", "SHARED", "ARCHIVED"]).default("SHARED"),
  properties: z
    .array(
      z.object({
        property_id: z.string().uuid(),
        agent_notes: z.string().trim().max(1500).optional().nullable(),
      })
    )
    .min(1, "Select at least one property for the comparison report")
    .max(10),
});

export const conciergeChatSchema = z.object({
  message: z.string().trim().min(1, "Enter a message to continue").max(2500),
  history: z
    .array(
      z.object({
        role: z.enum(["renter", "assistant"]),
        content: z.string().max(3000),
      })
    )
    .max(20)
    .default([]),
  currentCriteria: extractedPreferencesSchema.partial().optional(),
});

export const renterSessionCreateSchema = z.object({
  criteria: extractedPreferencesSchema.partial().default({}),
  shortlistIds: z.array(z.string().uuid()).max(3).default([]),
  showStretch: z.boolean().default(false),
});

export const conciergeLeadCaptureSchema = z
  .object({
    fullName: z.string().trim().min(2, "Your name is required").max(120),
    email: z.string().trim().email("Enter a valid email address").toLowerCase(),
    phone: z.string().trim().max(30).optional().nullable(),
    consentGranted: z.literal(true, {
      errorMap: () => ({
        message: "Explicit consent is required before saving your contact information.",
      }),
    }),
    consentText: z.string().trim().min(10).max(800),
    criteria: extractedPreferencesSchema,
    transcript: z.string().max(12000).optional().nullable(),
    shortlistIds: z.array(z.string().uuid()).max(3).default([]),
    requestedTourPropertyId: z.string().uuid().optional().nullable().or(z.literal("")),
    preferredTourDate: z.string().max(80).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.requestedTourPropertyId && !data.preferredTourDate?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["preferredTourDate"],
        message: "Preferred tour date is required to request a tour.",
      });
    }
  });
