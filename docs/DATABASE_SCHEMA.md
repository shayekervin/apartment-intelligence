# Database Schema Specification

**Engine:** PostgreSQL 16+ (Supabase / PGlite)
**Migrations Directory:** `supabase/migrations/`

---

## 1. Ownership & Multi-Tenancy Model

- **Tenant Anchor:** `profiles.id` (UUID), linked 1:1 with `auth_user_id` (`auth.users.id`).
- **Private Agent-Owned Tables:** `clients`, `renter_preferences`, `searches`, `matches` (via `searches.agent_id`), `comparisons`, `comparison_properties` (via `comparisons.agent_id`), `interactions`, `tasks`, `tours`, `leads`. Every private record carries `agent_id` (or strict parent FK) protected by PostgreSQL Row Level Security.
- **Shared Market Intelligence Tables:** `properties`, `floor_plans`, `property_sources`, `property_pricing`. Shared across locators to eliminate duplicate data entry while tracking verification timestamps and source attribution.

## 2. Normalized Tables (15 Core Tables)

1. **`profiles`**
   - `id` (UUID PK), `auth_user_id` (UUID UNIQUE NOT NULL), `full_name`, `email`, `phone`, `agent_slug` (TEXT UNIQUE NOT NULL), `business_name`, `profile_image`, `created_at`, `updated_at`.
2. **`clients`**
   - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `full_name`, `email`, `phone`, `status` (CHECK constraint on CRM pipeline stages), `move_in_date`, `budget_min`, `budget_max`, `preferred_locations` (TEXT[]), `bedroom_count`, `bathroom_count`, `notes`, `is_archived` (BOOLEAN DEFAULT FALSE), `created_at`, `updated_at`.
3. **`renter_preferences`**
   - `id` (UUID PK), `client_id` (UUID FK -> `clients.id` ON DELETE CASCADE UNIQUE), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `preferred_cities` (TEXT[]), `preferred_neighborhoods` (TEXT[]), `commute_destination`, `maximum_commute_minutes`, `budget_min`, `budget_max`, `bedroom_count`, `bathroom_count`, `amenities` (TEXT[]), `pet_requirements`, `parking_requirements`, `lifestyle_preferences`, `move_in_date`, `additional_requirements`, `created_at`, `updated_at`.
4. **`properties`**
   - `id` (UUID PK), `property_name`, `slug` (TEXT UNIQUE), `address`, `city`, `state`, `postal_code`, `neighborhood`, `latitude`, `longitude`, `website_url`, `phone`, `description`, `pet_policy`, `parking_information`, `amenities` (TEXT[]), `property_status` (`ACTIVE` | `INACTIVE` | `LEASE_UP`), `is_demo_seed` (BOOLEAN DEFAULT FALSE), `created_by_agent_id` (UUID NULL FK -> `profiles.id`), `created_at`, `updated_at`.
5. **`floor_plans`**
   - `id` (UUID PK), `property_id` (UUID FK -> `properties.id` ON DELETE CASCADE), `floor_plan_name`, `bedrooms` (NUMERIC), `bathrooms` (NUMERIC), `square_feet` (INTEGER), `pricing_min` (INTEGER), `pricing_max` (INTEGER), `availability_status` (`AVAILABLE` | `LIMITED` | `WAITLIST` | `UNKNOWN`), `created_at`, `updated_at`.
6. **`property_sources`**
   - `id` (UUID PK), `property_id` (UUID FK -> `properties.id` ON DELETE CASCADE), `source_name`, `source_url`, `source_type` (`PROPERTY_WEBSITE` | `LEASING_OFFICE` | `AUTHORIZED_FEED` | `AGENT_TOUR`), `verified_by_note`, `last_checked_at` (TIMESTAMPTZ), `verification_status` (`VERIFIED` | `NEEDS_CONFIRMATION` | `OUTDATED`).
7. **`property_pricing`**
   - `id` (UUID PK), `property_id` (UUID FK -> `properties.id` ON DELETE CASCADE), `floor_plan_id` (UUID NULL FK -> `floor_plans.id` ON DELETE SET NULL), `minimum_price`, `maximum_price`, `special_offer`, `estimated_fees_note`, `effective_date`, `expiration_date`, `source_id` (UUID NULL FK -> `property_sources.id` ON DELETE SET NULL), `verification_status` (`VERIFIED` | `NEEDS_CONFIRMATION` | `OUTDATED`), `created_at`.
8. **`searches`**
   - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `client_id` (UUID NULL FK -> `clients.id` ON DELETE SET NULL), `search_name`, `raw_intake_text`, `search_criteria` (JSONB NOT NULL), `ai_follow_up_questions` (JSONB), `status` (`DRAFT` | `ACTIVE` | `COMPLETED` | `ARCHIVED`), `created_at`, `updated_at`.
9. **`matches`**
   - `id` (UUID PK), `search_id` (UUID FK -> `searches.id` ON DELETE CASCADE), `property_id` (UUID FK -> `properties.id` ON DELETE CASCADE), `match_score` (INTEGER 0..100), `match_explanation` (TEXT), `mismatch_reasons` (TEXT[]), `score_breakdown` (JSONB), `verification_status` (`VERIFIED` | `NEEDS_CONFIRMATION` | `OUTDATED`), `created_at`.
10. **`comparisons`**
    - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `client_id` (UUID NULL FK -> `clients.id` ON DELETE SET NULL), `title`, `intro_note`, `share_token` (TEXT UNIQUE NOT NULL, 256-bit CSPRNG hex/base64url), `status` (`DRAFT` | `SHARED` | `ARCHIVED`), `created_at`.
11. **`comparison_properties`**
    - `id` (UUID PK), `comparison_id` (UUID FK -> `comparisons.id` ON DELETE CASCADE), `property_id` (UUID FK -> `properties.id` ON DELETE CASCADE), `display_order` (INTEGER), `agent_notes`, `pros_summary`, `cons_summary`.
12. **`interactions`**
    - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `client_id` (UUID FK -> `clients.id` ON DELETE CASCADE), `interaction_type` (`CALL` | `EMAIL` | `SMS` | `NOTE` | `CONCIERGE_INTAKE` | `REPORT_SHARED` | `TOUR`), `content`, `interaction_date` (TIMESTAMPTZ), `created_at`.
13. **`tasks`**
    - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `client_id` (UUID NULL FK -> `clients.id` ON DELETE SET NULL), `title`, `description`, `due_date` (TIMESTAMPTZ), `status` (`PENDING` | `IN_PROGRESS` | `COMPLETED`), `created_at`.
14. **`tours`**
    - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `client_id` (UUID FK -> `clients.id` ON DELETE CASCADE), `property_id` (UUID FK -> `properties.id` ON DELETE CASCADE), `scheduled_at` (TIMESTAMPTZ), `status` (`REQUESTED` | `CONFIRMED` | `COMPLETED` | `CANCELLED`), `notes`, `passport_token` (TEXT UNIQUE), `guest_card_registered` (BOOLEAN), `guest_card_confirmation_note`, `leasing_contact_name`, `leasing_contact_phone`, `post_tour_rating` (INTEGER 1..5), `post_tour_feedback`, `created_at`.
15. **`leads`**
    - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `client_id` (UUID FK -> `clients.id` ON DELETE CASCADE), `source` (`RENTER_CONCIERGE` | `MANUAL` | `REFERRAL` | `WEBSITE`), `status` (`NEW` | `CONTACTED` | `QUALIFIED` | `CONVERTED` | `ARCHIVED`), `consent_status` (`GRANTED` | `PENDING` | `DECLINED`), `consent_text` (TEXT), `intake_transcript` (TEXT), `created_at`.
16. **`property_locator_notes`** *(Private Locator-Only Commission, Screening & Guest-Card Intelligence — `REVOKE ALL FROM anon` + `FORCE ROW LEVEL SECURITY` for `authenticated` locators only)*
    - `id` (UUID PK), `property_id` (UUID UNIQUE FK -> `properties.id` ON DELETE CASCADE), `management_company`, `send_commission_pct`, `escort_commission_pct`, `flat_bonus_amount`, `min_lease_months`, `income_requirement_multiplier`, `guest_card_rules`, `payout_speed_rating`, `min_credit_score`, `accepts_broken_leases`, `broken_lease_conditions`, `accepts_evictions`, `eviction_conditions`, `accepts_criminal_background`, `background_conditions`, `accepts_co_signers`, `restricted_dog_breeds`, `updated_at`.
17. **`commissions`** *(Private Tenant-Isolated Deal Invoicing & Payout Pipeline — `REVOKE ALL FROM anon` + `FORCE ROW LEVEL SECURITY` scoped by `agent_id`)*
    - `id` (UUID PK), `agent_id` (UUID FK -> `profiles.id` ON DELETE CASCADE), `client_id` (UUID NULL FK -> `clients.id` ON DELETE SET NULL), `property_id` (UUID NULL FK -> `properties.id` ON DELETE SET NULL), `invoice_number`, `unit_number`, `lease_term_months`, `monthly_rent`, `referral_type` (`SEND` | `ESCORT` | `FLAT`), `commission_pct`, `flat_bonus_amount`, `gross_commission_amount`, `brokerage_split_pct`, `agent_net_amount`, `move_in_date`, `lease_end_date`, `invoice_sent_at`, `expected_payout_days`, `paid_at`, `status` (`PENDING_MOVE_IN` | `INVOICE_SENT` | `OVERDUE` | `PAID` | `DISPUTED`), `property_accounting_email`, `guest_card_confirmed`, `notes`, `created_at`, `updated_at`.
    - Note: `profiles` also includes Texas TREC compliance fields (`trec_license_number`, `sponsoring_broker_name`, `iabs_url`, `consumer_protection_url`).
    - Note: `clients` also includes lease renewal tracking fields (`leased_property_id`, `lease_start_date`, `lease_end_date`, `renewal_reminder_sent`) and `comparison_properties` includes interactive feedback fields (`renter_reaction`, `renter_comment`, `renter_reacted_at`).
