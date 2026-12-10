-- =============================================================================
-- Migration 0001: Normalized Core Schema for Project Apartment Intelligence
-- Compatible with Hosted Supabase PostgreSQL & Embedded Local PostgreSQL 16+
-- =============================================================================

-- Bootstrap Supabase-compatible auth roles/functions when running in raw Postgres / PGlite
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'auth' AND table_name = 'users'
  ) THEN
    CREATE TABLE auth.users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT UNIQUE NOT NULL,
      encrypted_password TEXT NOT NULL,
      raw_user_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb,
      reset_token TEXT,
      reset_token_expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'auth' AND p.proname = 'uid'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION auth.uid() RETURNS UUID AS $body$
        SELECT NULLIF(
          COALESCE(
            current_setting('request.jwt.claim.sub', true),
            (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
          ),
          ''
        )::UUID;
      $body$ LANGUAGE sql STABLE;
    $fn$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Automatic updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. profiles (Independent Apartment Locator accounts)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  agent_slug TEXT UNIQUE NOT NULL,
  business_name TEXT,
  profile_image TEXT,
  bio TEXT,
  market_focus TEXT NOT NULL DEFAULT 'Dallas–Fort Worth, TX',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_auth_user_id ON public.profiles(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_profiles_agent_slug ON public.profiles(agent_slug);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. clients (Agent-owned CRM records)
CREATE TABLE IF NOT EXISTS public.clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'New Lead' CHECK (
    status IN (
      'New Lead',
      'Contacted',
      'Searching',
      'Shortlist Sent',
      'Tour Scheduled',
      'Applied',
      'Leased',
      'Lost',
      'Inactive'
    )
  ),
  move_in_date TEXT,
  budget_min INTEGER CHECK (budget_min IS NULL OR budget_min >= 0),
  budget_max INTEGER CHECK (budget_max IS NULL OR budget_max >= 0),
  preferred_locations TEXT[] NOT NULL DEFAULT '{}',
  bedroom_count NUMERIC(3,1),
  bathroom_count NUMERIC(3,1),
  notes TEXT,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clients_agent_id ON public.clients(agent_id);
CREATE INDEX IF NOT EXISTS idx_clients_status ON public.clients(agent_id, status);

DROP TRIGGER IF EXISTS trg_clients_updated_at ON public.clients;
CREATE TRIGGER trg_clients_updated_at
  BEFORE UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. renter_preferences (Structured housing requirements linked to client & agent)
CREATE TABLE IF NOT EXISTS public.renter_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL UNIQUE REFERENCES public.clients(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  preferred_cities TEXT[] NOT NULL DEFAULT '{}',
  preferred_neighborhoods TEXT[] NOT NULL DEFAULT '{}',
  commute_destination TEXT,
  maximum_commute_minutes INTEGER CHECK (maximum_commute_minutes IS NULL OR maximum_commute_minutes > 0),
  budget_min INTEGER CHECK (budget_min IS NULL OR budget_min >= 0),
  budget_max INTEGER CHECK (budget_max IS NULL OR budget_max >= 0),
  bedroom_count NUMERIC(3,1),
  bathroom_count NUMERIC(3,1),
  amenities TEXT[] NOT NULL DEFAULT '{}',
  pet_requirements TEXT,
  parking_requirements TEXT,
  lifestyle_preferences TEXT,
  move_in_date TEXT,
  additional_requirements TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_renter_preferences_agent_id ON public.renter_preferences(agent_id);
CREATE INDEX IF NOT EXISTS idx_renter_preferences_client_id ON public.renter_preferences(client_id);

DROP TRIGGER IF EXISTS trg_renter_preferences_updated_at ON public.renter_preferences;
CREATE TRIGGER trg_renter_preferences_updated_at
  BEFORE UPDATE ON public.renter_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. properties (Shared market intelligence — not duplicated per agent)
CREATE TABLE IF NOT EXISTS public.properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'TX',
  postal_code TEXT NOT NULL,
  neighborhood TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  website_url TEXT,
  phone TEXT,
  description TEXT,
  pet_policy TEXT,
  parking_information TEXT,
  amenities TEXT[] NOT NULL DEFAULT '{}',
  property_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    property_status IN ('ACTIVE', 'LEASE_UP', 'INACTIVE')
  ),
  is_demo_seed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_properties_city ON public.properties(city);
CREATE INDEX IF NOT EXISTS idx_properties_status ON public.properties(property_status);

DROP TRIGGER IF EXISTS trg_properties_updated_at ON public.properties;
CREATE TRIGGER trg_properties_updated_at
  BEFORE UPDATE ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. floor_plans
CREATE TABLE IF NOT EXISTS public.floor_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  floor_plan_name TEXT NOT NULL,
  bedrooms NUMERIC(3,1) NOT NULL,
  bathrooms NUMERIC(3,1) NOT NULL,
  square_feet INTEGER,
  pricing_min INTEGER CHECK (pricing_min IS NULL OR pricing_min >= 0),
  pricing_max INTEGER CHECK (pricing_max IS NULL OR pricing_max >= 0),
  availability_status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (
    availability_status IN ('AVAILABLE', 'LIMITED', 'WAITLIST', 'UNKNOWN')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_floor_plans_property_id ON public.floor_plans(property_id);
CREATE INDEX IF NOT EXISTS idx_floor_plans_bedrooms ON public.floor_plans(bedrooms);

DROP TRIGGER IF EXISTS trg_floor_plans_updated_at ON public.floor_plans;
CREATE TRIGGER trg_floor_plans_updated_at
  BEFORE UPDATE ON public.floor_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. property_sources (Source attribution & verification audit timestamps)
CREATE TABLE IF NOT EXISTS public.property_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL,
  source_url TEXT,
  source_type TEXT NOT NULL CHECK (
    source_type IN ('PROPERTY_WEBSITE', 'LEASING_OFFICE', 'AUTHORIZED_FEED', 'AGENT_TOUR', 'MANUAL_ENTRY')
  ),
  verification_notes TEXT,
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_CONFIRMATION' CHECK (
    verification_status IN ('VERIFIED', 'NEEDS_CONFIRMATION', 'OUTDATED')
  )
);

CREATE INDEX IF NOT EXISTS idx_property_sources_property_id ON public.property_sources(property_id);

-- 7. property_pricing (Historical & active pricing/concessions tied to source)
CREATE TABLE IF NOT EXISTS public.property_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  floor_plan_id UUID REFERENCES public.floor_plans(id) ON DELETE SET NULL,
  minimum_price INTEGER CHECK (minimum_price IS NULL OR minimum_price >= 0),
  maximum_price INTEGER CHECK (maximum_price IS NULL OR maximum_price >= 0),
  special_offer TEXT,
  fee_notes TEXT,
  effective_date DATE,
  expiration_date DATE,
  source_id UUID REFERENCES public.property_sources(id) ON DELETE SET NULL,
  verification_status TEXT NOT NULL DEFAULT 'NEEDS_CONFIRMATION' CHECK (
    verification_status IN ('VERIFIED', 'NEEDS_CONFIRMATION', 'OUTDATED')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_property_pricing_property_id ON public.property_pricing(property_id);
CREATE INDEX IF NOT EXISTS idx_property_pricing_floor_plan_id ON public.property_pricing(floor_plan_id);
CREATE INDEX IF NOT EXISTS idx_property_pricing_source_id ON public.property_pricing(source_id);

-- 8. searches (Agent or Renter Concierge search executions)
CREATE TABLE IF NOT EXISTS public.searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  search_name TEXT NOT NULL,
  raw_conversation TEXT,
  search_criteria JSONB NOT NULL DEFAULT '{}'::jsonb,
  follow_up_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_searches_agent_id ON public.searches(agent_id);
CREATE INDEX IF NOT EXISTS idx_searches_client_id ON public.searches(client_id);

DROP TRIGGER IF EXISTS trg_searches_updated_at ON public.searches;
CREATE TRIGGER trg_searches_updated_at
  BEFORE UPDATE ON public.searches
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 9. matches (Deterministic + AI-explained apartment match records)
CREATE TABLE IF NOT EXISTS public.matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  search_id UUID NOT NULL REFERENCES public.searches(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  match_score INTEGER NOT NULL CHECK (match_score >= 0 AND match_score <= 100),
  match_explanation TEXT NOT NULL,
  mismatch_reasons TEXT[] NOT NULL DEFAULT '{}',
  score_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  verification_status TEXT NOT NULL CHECK (
    verification_status IN ('VERIFIED', 'NEEDS_CONFIRMATION', 'OUTDATED')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_matches_search_id ON public.matches(search_id);
CREATE INDEX IF NOT EXISTS idx_matches_property_id ON public.matches(property_id);

-- 10. comparisons (Shareable apartment comparison reports)
CREATE TABLE IF NOT EXISTS public.comparisons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary_note TEXT,
  share_token TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'SHARED' CHECK (
    status IN ('DRAFT', 'SHARED', 'ARCHIVED')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comparisons_agent_id ON public.comparisons(agent_id);
CREATE INDEX IF NOT EXISTS idx_comparisons_client_id ON public.comparisons(client_id);
CREATE INDEX IF NOT EXISTS idx_comparisons_share_token ON public.comparisons(share_token);

-- 11. comparison_properties
CREATE TABLE IF NOT EXISTS public.comparison_properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  comparison_id UUID NOT NULL REFERENCES public.comparisons(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  display_order INTEGER NOT NULL DEFAULT 0,
  agent_notes TEXT,
  pros TEXT[] NOT NULL DEFAULT '{}',
  cons TEXT[] NOT NULL DEFAULT '{}',
  estimated_monthly_note TEXT,
  verified_move_in_fees_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_comparison_properties_comparison_id ON public.comparison_properties(comparison_id);
CREATE INDEX IF NOT EXISTS idx_comparison_properties_property_id ON public.comparison_properties(property_id);

-- 12. interactions (CRM activity log)
CREATE TABLE IF NOT EXISTS public.interactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  interaction_type TEXT NOT NULL CHECK (
    interaction_type IN (
      'NOTE',
      'CALL',
      'EMAIL',
      'SMS',
      'CONCIERGE_INTAKE',
      'COMPARISON_SHARED',
      'TOUR_UPDATE'
    )
  ),
  content TEXT NOT NULL,
  interaction_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interactions_agent_id ON public.interactions(agent_id);
CREATE INDEX IF NOT EXISTS idx_interactions_client_id ON public.interactions(client_id);

-- 13. tasks (Agent follow-up reminders)
CREATE TABLE IF NOT EXISTS public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID REFERENCES public.clients(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  due_date TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_agent_id ON public.tasks(agent_id);
CREATE INDEX IF NOT EXISTS idx_tasks_client_id ON public.tasks(client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON public.tasks(agent_id, status, due_date);

-- 14. tours (Scheduled or requested apartment tours)
CREATE TABLE IF NOT EXISTS public.tours (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  property_id UUID NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (
    status IN ('REQUESTED', 'CONFIRMED', 'COMPLETED', 'CANCELLED')
  ),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tours_agent_id ON public.tours(agent_id);
CREATE INDEX IF NOT EXISTS idx_tours_client_id ON public.tours(client_id);
CREATE INDEX IF NOT EXISTS idx_tours_property_id ON public.tours(property_id);
CREATE INDEX IF NOT EXISTS idx_tours_scheduled_at ON public.tours(agent_id, scheduled_at);

-- 15. leads (Inbound Concierge & manual lead records with explicit consent audit)
CREATE TABLE IF NOT EXISTS public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'RENTER_CONCIERGE' CHECK (
    source IN ('RENTER_CONCIERGE', 'MANUAL', 'REFERRAL', 'WEBSITE')
  ),
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (
    status IN ('NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'ARCHIVED')
  ),
  consent_status TEXT NOT NULL DEFAULT 'GRANTED' CHECK (
    consent_status IN ('GRANTED', 'PENDING', 'DECLINED')
  ),
  consent_text TEXT,
  intake_transcript TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leads_agent_id ON public.leads(agent_id);
CREATE INDEX IF NOT EXISTS idx_leads_client_id ON public.leads(client_id);
CREATE INDEX IF NOT EXISTS idx_leads_status ON public.leads(agent_id, status);

-- Grant table privileges to roles so PostgreSQL RLS policies govern row visibility.
-- Note: anon has NO direct SELECT on comparisons/comparison_properties to prevent
-- token enumeration; public shared reports are retrieved strictly by share_token RPC.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON public.properties, public.floor_plans, public.property_sources, public.property_pricing TO anon;
