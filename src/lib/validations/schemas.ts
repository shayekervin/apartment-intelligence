import { z } from "zod";
import { CLIENT_STATUSES } from "@/types/domain";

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
  iabsUrl: z
    .string()
    .trim()
    .url("Enter a valid https:// URL for your IABS form")
    .optional()
    .nullable()
    .or(z.literal("")),
  consumerProtectionUrl: z
    .string()
    .trim()
    .url("Enter a valid https:// URL for the TREC Consumer Protection Notice")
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
});

export const clientCreateSchema = z.object({
  full_name: z.string().trim().min(2, "Client name is required").max(120),
  email: z.string().trim().email("Invalid email").optional().nullable().or(z.literal("")),
  phone: z.string().trim().max(30).optional().nullable(),
  status: z.enum(CLIENT_STATUSES as [string, ...string[]]).default("New Lead"),
  move_in_date: z.string().trim().max(60).optional().nullable(),
  budget_min: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  budget_max: z.coerce.number().int().min(0).max(50000).optional().nullable(),
  preferred_locations: z.array(z.string().trim().min(1)).default([]),
  bedroom_count: z.coerce.number().min(0).max(10).optional().nullable(),
  bathroom_count: z.coerce.number().min(0).max(10).optional().nullable(),
  notes: z.string().trim().max(4000).optional().nullable(),
});

export const clientUpdateSchema = clientCreateSchema.partial().extend({
  is_archived: z.boolean().optional(),
});

export const extractedPreferencesSchema = z.object({
  preferred_cities: z.array(z.string()).default([]),
  preferred_neighborhoods: z.array(z.string()).default([]),
  commute_destination: z.string().nullable().default(null),
  maximum_commute_minutes: z.number().int().positive().max(180).nullable().default(null),
  budget_min: z.number().int().min(0).max(50000).nullable().default(null),
  budget_max: z.number().int().min(0).max(50000).nullable().default(null),
  bedroom_count: z.number().min(0).max(10).nullable().default(null),
  bathroom_count: z.number().min(0).max(10).nullable().default(null),
  amenities: z.array(z.string()).default([]),
  pet_requirements: z.string().nullable().default(null),
  parking_requirements: z.string().nullable().default(null),
  lifestyle_preferences: z.string().nullable().default(null),
  move_in_date: z.string().nullable().default(null),
  additional_requirements: z.string().nullable().default(null),
});

export const followUpQuestionsSchema = z.object({
  questions: z.array(z.string().min(5).max(300)).max(3),
  missing_critical_fields: z.array(z.string()),
});

export const matchExplanationSchema = z.object({
  explanation: z.string().min(10).max(1200),
});

export const comparisonSynthesisSchema = z.object({
  summary_note: z.string().max(1000),
  items: z.array(
    z.object({
      property_id: z.string(),
      pros: z.array(z.string()).max(5),
      cons: z.array(z.string()).max(5),
      estimated_monthly_note: z.string().max(400),
      verified_move_in_fees_note: z.string().max(400),
    })
  ),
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
  website_url: z.string().trim().url("Enter a valid https:// URL").optional().nullable().or(z.literal("")),
  phone: z.string().trim().max(30).optional().nullable(),
  description: z.string().trim().max(3000).optional().nullable(),
  pet_policy: z.string().trim().max(1500).optional().nullable(),
  parking_information: z.string().trim().max(1500).optional().nullable(),
  amenities: z.array(z.string().trim().min(1)).default([]),
  property_status: z.enum(["ACTIVE", "LEASE_UP", "INACTIVE"]).default("ACTIVE"),
  source_name: z.string().trim().min(2).max(160).default("Agent Direct Entry"),
  source_url: z.string().trim().url().optional().nullable().or(z.literal("")),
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
  source_url: z.string().trim().url().optional().nullable().or(z.literal("")),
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
  due_date: z.string().trim().optional().nullable(),
  status: z.enum(["PENDING", "IN_PROGRESS", "COMPLETED"]).default("PENDING"),
});

export const tourCreateSchema = z.object({
  client_id: z.string().uuid(),
  property_id: z.string().uuid(),
  scheduled_at: z.string().min(4, "Scheduled date/time is required"),
  status: z.enum(["REQUESTED", "CONFIRMED", "COMPLETED", "CANCELLED"]).default("CONFIRMED"),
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
  message: z.string().trim().min(2, "Tell us a little about what you are looking for").max(2500),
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

export const conciergeLeadCaptureSchema = z.object({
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
  requestedTourPropertyId: z.string().uuid().optional().nullable().or(z.literal("")),
  preferredTourDate: z.string().max(80).optional().nullable(),
});
