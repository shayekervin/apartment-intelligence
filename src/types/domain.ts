export type ClientStatus =
  | "New Lead"
  | "Contacted"
  | "Searching"
  | "Shortlist Sent"
  | "Tour Scheduled"
  | "Applied"
  | "Leased"
  | "Lost"
  | "Inactive";

export const CLIENT_STATUSES: ClientStatus[] = [
  "New Lead",
  "Contacted",
  "Searching",
  "Shortlist Sent",
  "Tour Scheduled",
  "Applied",
  "Leased",
  "Lost",
  "Inactive",
];

export type VerificationStatus = "VERIFIED" | "NEEDS_CONFIRMATION" | "OUTDATED";

export type MatchTier = "verified" | "unconfirmed";

export type PropertyStatus = "ACTIVE" | "LEASE_UP" | "INACTIVE";

export type FloorPlanAvailability = "AVAILABLE" | "LIMITED" | "WAITLIST" | "UNKNOWN";

export type PropertySourceType =
  | "PROPERTY_WEBSITE"
  | "LEASING_OFFICE"
  | "AUTHORIZED_FEED"
  | "AGENT_TOUR"
  | "MANUAL_ENTRY";

export type SearchStatus = "DRAFT" | "ACTIVE" | "COMPLETED" | "ARCHIVED";

export type ComparisonStatus = "DRAFT" | "SHARED" | "ARCHIVED";

export type InteractionType =
  | "NOTE"
  | "CALL"
  | "EMAIL"
  | "SMS"
  | "CONCIERGE_INTAKE"
  | "COMPARISON_SHARED"
  | "TOUR_UPDATE";

export type TaskStatus = "PENDING" | "IN_PROGRESS" | "COMPLETED";

export type TourStatus = "REQUESTED" | "CONFIRMED" | "COMPLETED" | "CANCELLED";

export type LeadSource = "RENTER_CONCIERGE" | "MANUAL" | "REFERRAL" | "WEBSITE";

export type LeadStatus = "NEW" | "CONTACTED" | "QUALIFIED" | "CONVERTED" | "ARCHIVED";

export type ConsentStatus = "GRANTED" | "PENDING" | "DECLINED";

export type RenterReaction = "LOVE" | "LIKE" | "PASS";

export type CommissionStatus =
  | "PENDING_MOVE_IN"
  | "INVOICE_SENT"
  | "OVERDUE"
  | "PAID"
  | "DISPUTED";

export type CommissionReferralType = "SEND" | "ESCORT" | "FLAT";

export type PayoutSpeedRating =
  | "FAST_UNDER_30D"
  | "STANDARD_30_60D"
  | "SLOW_60_90D"
  | "DIFFICULT";

export type PetsRequired = "none" | "dog" | "cat" | "other" | "unknown";

export type ProvenanceMethod = "literal" | "inferred" | "default";

export interface FieldProvenanceEntry {
  source_span: string | null;
  confidence: number;
  method: ProvenanceMethod;
}

export type BudgetBasis = "base_rent" | "total_monthly" | "unknown";

export type CriteriaFieldProvenance = Record<string, FieldProvenanceEntry> & {
  budget_basis?: FieldProvenanceEntry;
};

export type VerificationSource =
  | "leasing_office"
  | "mls"
  | "website"
  | "manual";

export interface FeeScheduleItem {
  required?: boolean;
  label: string;
  amount: number;
  frequency: "one_time" | "monthly" | "conditional";
  notes?: string | null;
}

export type MonthlyFeesStatus = "verified" | "none" | "unknown";

export interface FeeSchedule {
  monthly_fees_status?: MonthlyFeesStatus | null;
  application_fee?: number | null;
  admin_fee?: number | null;
  security_deposit?: number | null;
  pet_fee?: number | null;
  pet_deposit?: number | null;
  pet_rent?: number | null;
  parking_fee?: number | null;
  trash_fee?: number | null;
  amenity_fee?: number | null;
  other_fees?: FeeScheduleItem[];
  notes?: string | null;
  [key: string]:
    | number
    | string
    | boolean
    | null
    | undefined
    | FeeScheduleItem[];
}

export interface AgentProfile {
  id: string;
  auth_user_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  agent_slug: string;
  business_name: string | null;
  profile_image: string | null;
  bio: string | null;
  market_focus: string;
  trec_license_number?: string | null;
  sponsoring_broker_name?: string | null;
  iabs_url?: string | null;
  consumer_protection_url?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicAgentProfile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  agent_slug: string;
  business_name: string | null;
  profile_image: string | null;
  bio: string | null;
  market_focus: string;
  trec_license_number?: string | null;
  sponsoring_broker_name?: string | null;
  iabs_url?: string | null;
  consumer_protection_url?: string | null;
}

export interface PropertyLocatorNotesRecord {
  id: string;
  property_id: string;
  management_company: string | null;
  send_commission_pct: number | null;
  escort_commission_pct: number | null;
  flat_bonus_amount: number | null;
  min_lease_months: number | null;
  income_requirement_multiplier: number | null;
  guest_card_rules: string | null;
  payout_speed_rating?: PayoutSpeedRating | null;
  min_credit_score?: number | null;
  accepts_broken_leases?: boolean;
  broken_lease_conditions?: string | null;
  accepts_evictions?: boolean;
  eviction_conditions?: string | null;
  accepts_criminal_background?: boolean;
  background_conditions?: string | null;
  accepts_co_signers?: boolean;
  restricted_dog_breeds?: string | null;
  updated_at: string;
}

export interface ClientRecord {
  id: string;
  agent_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  status: ClientStatus;
  move_in_date: string | null;
  budget_min: number | null;
  budget_max: number | null;
  preferred_locations: string[];
  bedroom_count: number | null;
  bathroom_count: number | null;
  notes: string | null;
  is_archived: boolean;
  leased_property_id?: string | null;
  lease_start_date?: string | null;
  lease_end_date?: string | null;
  renewal_reminder_sent?: boolean;
  leased_property_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RenterPreferencesRecord {
  id: string;
  client_id: string;
  agent_id: string;
  preferred_cities: string[];
  preferred_neighborhoods: string[];
  commute_destination: string | null;
  maximum_commute_minutes: number | null;
  budget_min: number | null;
  budget_max: number | null;
  budget_soft?: number | null;
  budget_basis?: BudgetBasis;
  bedroom_count: number | null;
  bathroom_count: number | null;
  amenities: string[];
  pet_requirements: string | null;
  pets_required?: PetsRequired;
  parking_requirements: string | null;
  parking_required?: boolean | null;
  lifestyle_preferences: string | null;
  move_in_date: string | null;
  move_in_month?: number | null;
  move_in_year?: number | null;
  move_in_flexible?: boolean;
  additional_requirements: string | null;
  field_provenance?: CriteriaFieldProvenance;
  created_at: string;
  updated_at: string;
}

export interface ExtractedSearchCriteria {
  preferred_cities: string[];
  preferred_neighborhoods: string[];
  commute_destination: string | null;
  maximum_commute_minutes: number | null;
  budget_min: number | null;
  budget_max: number | null;
  budget_soft?: number | null;
  budget_basis?: BudgetBasis;
  bedroom_count: number | null;
  bathroom_count: number | null;
  amenities: string[];
  pet_requirements: string | null;
  pets_required?: PetsRequired;
  parking_requirements: string | null;
  parking_required?: boolean | null;
  lifestyle_preferences: string | null;
  move_in_date: string | null;
  move_in_month?: number | null;
  move_in_year?: number | null;
  move_in_flexible?: boolean;
  additional_requirements: string | null;
  field_provenance?: CriteriaFieldProvenance;
}

export interface FloorPlanRecord {
  feed_observed_at?: string | null;
  feed_confidence?: number | null;
  id: string;
  property_id: string;
  floor_plan_name: string;
  bedrooms: number;
  bathrooms: number;
  square_feet: number | null;
  pricing_min: number | null;
  pricing_max: number | null;
  availability_status: FloorPlanAvailability;
  created_at: string;
  updated_at: string;
}

export interface PropertySourceRecord {
  feed_confidence?: number | null;
  id: string;
  property_id: string;
  source_name: string;
  source_url: string | null;
  source_type: PropertySourceType;
  verification_notes: string | null;
  last_checked_at: string;
  verification_status: VerificationStatus;
}

export interface PropertyPricingRecord {
  id: string;
  property_id: string;
  floor_plan_id: string | null;
  minimum_price: number | null;
  maximum_price: number | null;
  special_offer: string | null;
  fee_notes: string | null;
  effective_date: string | null;
  expiration_date: string | null;
  source_id: string | null;
  verification_status: VerificationStatus;
  created_at: string;
}

export interface PropertyWithIntelligence {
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
  created_at: string;
  updated_at: string;
  floor_plans: FloorPlanRecord[];
  sources: PropertySourceRecord[];
  pricing_records: PropertyPricingRecord[];
  effective_verification_status: VerificationStatus;
  last_verified_at: string | null;
  days_since_verified: number | null;
  min_rent: number | null;
  max_rent: number | null;
  active_special: string | null;
  verified_fee_notes: string | null;
  verification_source?: VerificationSource | null;
  verified_at?: string | null;
  fee_schedule?: FeeSchedule | null;
  locator_notes?: PropertyLocatorNotesRecord | null;
}

export interface MatchCounts {
  verified_evaluated_count: number;
  verified_in_budget_count: number;
  unconfirmed_evaluated_count: number;
  unconfirmed_in_budget_count: number;
  evaluated_count: number;
  in_budget_count: number;
}

export interface MatchScoreBreakdown {
  budget: number;
  geography: number;
  bedrooms: number;
  bathrooms: number;
  amenities: number;
  parking: number;
  pets: number;
  moveIn: number;
}

export interface RationaleCriterionResult {
  field: string;
  required: string;
  actual: string;
  pass: boolean;
  source_field: string;
}

export interface RationaleCitedItem {
  text: string;
  source_field: string;
}

export interface MatchRationale {
  criterion_results: RationaleCriterionResult[];
  differentiators: RationaleCitedItem[];
  caveats: RationaleCitedItem[];
}

export type MatchReasonChipKind = "delta" | "criterion" | "record";

export interface MatchReasonChip {
  label: string;
  source_field: string;
  kind: MatchReasonChipKind;
}

export interface FollowUpClientContext {
  full_name: string;
  move_in_date: string | null;
  budget_min?: number | null;
  budget_max: number | null;
  budget_soft?: number | null;
  bedroom_count?: number | null;
  move_in_month?: number | null;
  move_in_year?: number | null;
}

export interface FollowUpPriceRecord {
  floor_plan_name: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  minimum_price: number | null;
  maximum_price: number | null;
  special_offer: string | null;
  verification_status: VerificationStatus;
  verification_date: string | null;
  source_field: "floor_plans.pricing_min" | "property_pricing.minimum_price";
}

export interface FollowUpFeeEntry {
  key: string;
  label: string;
  amount: number;
  frequency: "one_time" | "monthly" | "conditional";
  source_field: string;
  verification_date: string | null;
}

export interface FollowUpMatchRecord {
  property_id?: string;
  property_name: string;
  city: string;
  neighborhood?: string | null;
  verification_status: string;
  verification_date?: string | null;
  min_rent?: number | null;
  max_rent?: number | null;
  rent_source_field?:
    | "floor_plans.pricing_min"
    | "property_pricing.minimum_price"
    | null;
  price_records?: FollowUpPriceRecord[];
  fee_schedule?: FeeSchedule | null;
  fee_entries?: FollowUpFeeEntry[];
  verified_fee_notes?: string | null;
  fee_verification_date?: string | null;
  active_special?: string | null;
}

export interface DraftFieldCitation {
  property_name: string | null;
  label: string;
  formatted_value: string;
  source_field: string;
  marker: string;
  verification_date: string | null;
}

export interface UngroundedNumberFlag {
  id: string;
  raw: string;
  value: number;
  start: number;
  end: number;
  isCurrency: boolean;
  reason: string;
}

export interface DraftNumberLintResult {
  clean: boolean;
  flags: UngroundedNumberFlag[];
}

export interface DraftChannelMetrics {
  charCount: number;
  encoding: "GSM-7" | "UCS-2";
  unitCount: number;
  segmentCount: number;
  perSegmentLimit: number;
  warnsAboveLimit: boolean;
}

export interface ComparisonPropertySnapshot {
  min_rent: number | null;
  max_rent: number | null;
  effective_verification_status: VerificationStatus;
  verification_date: string | null;
  active_special: string | null;
  verified_fee_notes: string | null;
  fee_schedule: FeeSchedule | null;
  pet_policy: string | null;
  parking_information: string | null;
  amenities: string[];
  property_status: PropertyStatus;
  floor_plans: Array<{
    id: string;
    floor_plan_name: string;
    bedrooms: number;
    bathrooms: number;
    square_feet: number | null;
    pricing_min: number | null;
    pricing_max: number | null;
    availability_status: FloorPlanAvailability;
  }>;
}

export interface ApartmentMatchResult {
  id?: string;
  search_id?: string;
  property_id: string;
  property: PropertyWithIntelligence;
  matching_floor_plans: FloorPlanRecord[];
  rank: number;
  reason_chips: MatchReasonChip[];
  match_score: number;
  match_explanation: string;
  rationale: MatchRationale;
  mismatch_reasons: string[];
  hard_requirement_passed: boolean;
  is_stretch?: boolean;
  stretch_over_by?: number | null;
  score_breakdown: MatchScoreBreakdown;
  verification_status: VerificationStatus;
  match_tier: MatchTier | null;
  ai_provider?: "openai" | "deterministic-fallback";
}

export interface SearchRecord {
  id: string;
  agent_id: string;
  client_id: string | null;
  client_name?: string | null;
  search_name: string;
  raw_conversation: string | null;
  search_criteria: ExtractedSearchCriteria;
  follow_up_questions: string[];
  status: SearchStatus;
  created_at: string;
  updated_at: string;
}

export interface ComparisonPropertyItem {
  id: string;
  comparison_id: string;
  property_id: string;
  display_order: number;
  agent_notes: string | null;
  pros: string[];
  cons: string[];
  estimated_monthly_note: string | null;
  verified_move_in_fees_note: string | null;
  shared_snapshot?: ComparisonPropertySnapshot | null;
  updated_since_shared?: boolean;
  updated_fields?: string[];
  renter_reaction?: RenterReaction | null;
  renter_comment?: string | null;
  renter_reacted_at?: string | null;
  property: PropertyWithIntelligence;
}

export interface ComparisonReportRecord {
  id: string;
  agent_id: string;
  client_id: string | null;
  client_name?: string | null;
  title: string;
  summary_note: string | null;
  share_token: string;
  status: ComparisonStatus;
  created_at: string;
  has_updates_since_shared?: boolean;
  items: ComparisonPropertyItem[];
  agent?: PublicAgentProfile;
}

export interface InteractionRecord {
  id: string;
  agent_id: string;
  client_id: string;
  client_name?: string | null;
  interaction_type: InteractionType;
  content: string;
  interaction_date: string;
  created_at: string;
}

export interface TaskRecord {
  id: string;
  agent_id: string;
  client_id: string | null;
  client_name?: string | null;
  title: string;
  description: string | null;
  due_date: string | null;
  status: TaskStatus;
  created_at: string;
}

export interface TourRecord {
  id: string;
  agent_id: string;
  client_id: string;
  client_name?: string | null;
  property_id: string;
  property_name?: string | null;
  scheduled_at: string;
  status: TourStatus;
  notes: string | null;
  passport_token?: string | null;
  guest_card_registered?: boolean;
  guest_card_confirmation_note?: string | null;
  leasing_contact_name?: string | null;
  leasing_contact_phone?: string | null;
  post_tour_rating?: number | null;
  post_tour_feedback?: string | null;
  created_at: string;
}

export interface CommissionRecord {
  tour_id?: string | null;
  id: string;
  agent_id: string;
  client_id: string | null;
  client_name?: string | null;
  property_id: string | null;
  property_name?: string | null;
  invoice_number: string;
  unit_number: string | null;
  lease_term_months: number | null;
  monthly_rent: number;
  referral_type: CommissionReferralType;
  commission_pct: number | null;
  flat_bonus_amount: number;
  gross_commission_amount: number;
  brokerage_split_pct: number;
  agent_net_amount: number;
  move_in_date: string | null;
  lease_end_date: string | null;
  invoice_sent_at: string | null;
  expected_payout_days: number;
  paid_at: string | null;
  status: CommissionStatus;
  property_accounting_email: string | null;
  guest_card_confirmed: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicTourPassport {
  id: string;
  scheduled_at: string;
  status: TourStatus;
  notes: string | null;
  passport_token: string;
  guest_card_registered: boolean;
  guest_card_confirmation_note: string | null;
  leasing_contact_name: string | null;
  leasing_contact_phone: string | null;
  post_tour_rating: number | null;
  post_tour_feedback: string | null;
  client_first_name: string;
  property: {
    id: string;
    property_name: string;
    address: string;
    city: string;
    state: string;
    postal_code: string;
    neighborhood: string | null;
    website_url: string | null;
    phone: string | null;
    parking_information: string | null;
    pet_policy: string | null;
  };
  agent: PublicAgentProfile;
}

export interface LeadRecord {
  id: string;
  agent_id: string;
  client_id: string;
  search_id?: string | null;
  client_name?: string | null;
  client_email?: string | null;
  client_phone?: string | null;
  source: LeadSource;
  status: LeadStatus;
  consent_status: ConsentStatus;
  consent_text: string | null;
  intake_transcript: string | null;
  created_at: string;
}

export type LeadSummaryFieldKey =
  | "criteria"
  | "consent"
  | "renter_pick"
  | "renter_reaction"
  | "tour"
  | "last_activity"
  | "verification_gaps";

export interface LeadSummaryField {
  key: LeadSummaryFieldKey;
  label: string;
  value: string;
  source_field: string;
}

export type LeadNextActionRuleId =
  | "unverified_rate"
  | "renter_picked"
  | "no_response_48h"
  | "initial_follow_up";

export type LeadNextActionLabel = "confirm rate" | "book tour" | "follow up";

export interface LeadSuggestedNextAction {
  ruleId: LeadNextActionRuleId;
  actionLabel: LeadNextActionLabel;
  reason: string;
  source_field: string;
  taskTitle: string;
  taskDescription: string;
  dueDateIso: string;
}

export interface LeadReactionSummary {
  property_name: string;
  reaction: RenterReaction;
  reacted_at: string | null;
}

export interface LeadVerificationGap {
  property_name: string;
  gap_type: "unverified_rate" | "stale_verification" | "missing_fee_schedule";
  detail: string;
  source_field: string;
}
