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
  bedroom_count: number | null;
  bathroom_count: number | null;
  amenities: string[];
  pet_requirements: string | null;
  parking_requirements: string | null;
  lifestyle_preferences: string | null;
  move_in_date: string | null;
  additional_requirements: string | null;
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
  bedroom_count: number | null;
  bathroom_count: number | null;
  amenities: string[];
  pet_requirements: string | null;
  parking_requirements: string | null;
  lifestyle_preferences: string | null;
  move_in_date: string | null;
  additional_requirements: string | null;
}

export interface FloorPlanRecord {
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
  locator_notes?: PropertyLocatorNotesRecord | null;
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

export interface ApartmentMatchResult {
  id?: string;
  search_id?: string;
  property_id: string;
  property: PropertyWithIntelligence;
  matching_floor_plans: FloorPlanRecord[];
  match_score: number;
  match_explanation: string;
  mismatch_reasons: string[];
  hard_requirement_passed: boolean;
  score_breakdown: MatchScoreBreakdown;
  verification_status: VerificationStatus;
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
  created_at: string;
}

export interface LeadRecord {
  id: string;
  agent_id: string;
  client_id: string;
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
