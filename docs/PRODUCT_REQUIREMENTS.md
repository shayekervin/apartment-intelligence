# Product Requirements Document (PRD)

**Project:** AI Apartment Locating Platform (`Project Apartment Intelligence`)
**Version:** 1.0 (MVP)
**Business Model:** B2B SaaS (Independent Apartment Locators) + Free B2C Renter Concierge
**Initial Market:** Dallas–Fort Worth (DFW), Texas

---

## 1. Executive Summary

Independent apartment locators spend disproportionate time manually interviewing leads, cross-referencing fragmented property websites, verifying rapidly changing pricing/concessions, and formatting client shortlists. **Project Apartment Intelligence** provides an AI-powered operating system that gives a solo locator the operational throughput of an entire brokerage while keeping human judgment, property verification, and client relationships at the center.

## 2. Target Personas

1. **Primary Customer — Independent Apartment Locator (B2B SaaS)**
   - Licensed real estate agent operating independently or on a boutique locating team in DFW.
   - Needs fast lead capture, structured renter preference extraction, reliable property verification tracking, shareable comparison reports, and tour/follow-up tracking.
2. **Secondary User — Renter (B2C Concierge)**
   - Prospective tenant relocating to or moving within Dallas–Fort Worth.
   - Wants a low-friction, mobile-first conversational search without creating an account upfront, transparent AI disclosure, clear consent controls, and trustworthy pricing disclaimers.

## 3. Core Functional Experiences

### A. Agent Workspace (`/dashboard/*`)
- **Authentication & Onboarding:** Email/password signup, automatic agent slug generation (e.g., `/search/alex-rivera`), business branding settings, protected session middleware.
- **Dashboard Overview (`/dashboard`):** Live PostgreSQL counts and actionable queues for active leads, active clients, searches in progress, follow-ups due, upcoming tours, and recent activity. Zero fabricated metrics; helpful onboarding empty states for new accounts.
- **Lead & Client CRM (`/dashboard/leads`, `/dashboard/clients`, `/dashboard/clients/[id]`):**
  - Pipeline statuses: `New Lead`, `Contacted`, `Searching`, `Shortlist Sent`, `Tour Scheduled`, `Applied`, `Leased`, `Lost`, `Inactive`.
  - Linked structured `renter_preferences`, saved `searches`, scored `matches`, logged `interactions`, follow-up `tasks`, and scheduled `tours`.
  - Soft archive / delete safeguards.
- **AI Apartment Search (`/dashboard/search`):**
  - Conversational or paste-in renter intake transcript analysis.
  - Structured preference extraction, missing-criteria follow-up prompts, editable criteria form, deterministic + AI-explained apartment matching against shared property records.
- **Property Intelligence Engine (`/dashboard/properties`, `/dashboard/properties/[id]`):**
  - Shared market catalog (initially DFW submarkets: Uptown, Deep Ellum, Victory Park, Las Colinas, Frisco, Fort Worth, Bishop Arts, Knox-Henderson, Addison).
  - Floor plans, pricing snapshots, move-in specials, source attribution (`property_sources`), and explicit verification states:
    - `VERIFIED` (confirmed within 14 days by an authorized source)
    - `NEEDS CONFIRMATION` (unconfirmed or between 14 and 30 days)
    - `OUTDATED` (past 30-day verification window)
- **Apartment Comparison Reports (`/dashboard/comparisons`, `/comparisons/[shareToken]`):**
  - Curated property shortlist with ordered cards, agent personal notes, floor plan ranges, amenities, pet/parking policies, verification badges, source links, and unguessable public share URLs.
- **Tours & Tasks (`/dashboard/tours`, `/dashboard/tasks`):**
  - Schedule, update, and complete property tours and client follow-up tasks.

### B. Renter Concierge (`/search/[agentSlug]`)
- Mobile-first agent-branded conversational search experience.
- Explicit AI assistant disclosure badge.
- Conversational preference extraction + concise follow-up questions (no overwhelming multi-page form).
- Grounded DFW property recommendations with transparent verification status badges (`VERIFIED`, `NEEDS CONFIRMATION`, `OUTDATED`) and non-guaranteed pricing disclaimers.
- Explicit consent checkbox before capturing renter contact info, saving a Lead + Client + Preferences into the locator's private CRM, or requesting tours.

## 4. Non-Functional & Compliance Requirements

- **Zero Hallucination Guarantee:** AI never invents apartment communities, pricing, fees, or unit availability. Every match and report cites underlying PostgreSQL records and verification dates.
- **Fair Housing Compliance:** Deterministic matching and AI explanations strictly evaluate housing criteria (budget, geography/commute, beds/baths, amenities, parking, pets, move-in timing) and never use protected characteristics.
- **Strict Multi-Tenant Isolation:** Every agent-owned table enforces ownership (`agent_id`) via PostgreSQL Row Level Security (`auth.uid()`) and server-side validation.
