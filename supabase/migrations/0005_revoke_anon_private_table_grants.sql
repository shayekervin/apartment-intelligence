-- =============================================================================
-- Migration 0005: Defense-in-Depth — Revoke Default Supabase `anon` Grants
-- Hosted Supabase default privileges grant table privileges to `anon` on newly
-- created `public` tables (relying on RLS default-deny). Revoking `anon` grants
-- on all private CRM and comparison tables enforces both table-level ACLs and RLS.
-- =============================================================================

REVOKE ALL ON TABLE
  public.profiles,
  public.clients,
  public.renter_preferences,
  public.searches,
  public.matches,
  public.comparisons,
  public.comparison_properties,
  public.interactions,
  public.tasks,
  public.tours,
  public.leads
FROM anon;
