# Product Requirements Document (PRD)

**Project:** AI Apartment Locating Platform (`Project Apartment Intelligence`)
**Version:** 1.0 (MVP)
**Business Model:** B2B SaaS (Independent Apartment Locators) + Free B2C Renter Concierge
**Initial Market:** Dallas–Fort Worth (DFW), Texas

---

## 1. Executive Summary

An independent DFW locator must be able to review an inquiry, verify fit, share a shortlist, track office-approved appointments and follow a signed lease through payout. The [20-minute exercise](PILOT_WALKTHROUGH.md) uses fictional records in a disposable local workspace. See [pilot QA](PILOT_QA.md) for the distinction between tested behavior and deployment.

## 2. Target Personas

1. **Primary Customer — Independent Apartment Locator (B2B SaaS)**
   - Licensed real estate agent operating independently or on a boutique locating team in DFW.
   - Needs fast lead capture, structured renter preference extraction, reliable property verification tracking, shareable comparison reports, and tour/follow-up tracking.
2. **Secondary User — Renter (B2C Concierge)**
   - Prospective tenant relocating to or moving within Dallas–Fort Worth.
   - Wants a low-friction, mobile-first conversational search without creating an account upfront, transparent AI disclosure, clear consent controls, and trustworthy pricing disclaimers.

## 3. Core Functional Experiences

### A. Agent Workspace (`/dashboard/*`)
- **Authentication & Onboarding:** The ordinary app supports registration and branding. The private exercise uses issued accounts, a closed signup route and server-side session checks.
- **Dashboard Overview (`/dashboard`):** Live PostgreSQL counts and actionable queues for active leads, active clients, searches in progress, follow-ups due, upcoming tours, and recent activity. Zero fabricated metrics; helpful onboarding empty states for new accounts.
- **Lead & Client CRM (`/dashboard/leads`, `/dashboard/clients`, `/dashboard/clients/[id]`):**
  - Pipeline statuses: `New Lead`, `Contacted`, `Searching`, `Shortlist Sent`, `Tour Scheduled`, `Applied`, `Leased`, `Lost`, `Inactive`.
  - Linked structured `renter_preferences`, saved `searches`, scored `matches`, logged `interactions`, follow-up `tasks`, and scheduled `tours`.
  - Soft archive / delete safeguards.
- **AI Apartment Search (`/dashboard/search`):**
  - Conversational or paste-in renter intake transcript analysis.
  - Structured preference extraction, missing-criteria follow-up prompts, editable criteria form, deterministic + AI-explained apartment matching against shared property records.
- **Property Intelligence Engine (`/dashboard/properties`, `/dashboard/properties/[id]`):**
  - Shared market records are writable only by intake administrators. Locators manage their own private property notes. A matching plan requires a separate current seven-day inventory check.
  - Floor plans, pricing snapshots, move-in specials, source attribution (`property_sources`), and explicit verification states:
    - `VERIFIED` (confirmed within 14 days by an authorized source)
    - `NEEDS CONFIRMATION` (unconfirmed or between 14 and 30 days)
    - `OUTDATED` (past 30-day verification window)
- **Apartment Comparison Reports (`/dashboard/comparisons`, `/comparisons/[shareToken]`):**
  - Curated property shortlist with ordered cards, explicitly renter-visible notes, floor plan ranges, amenities, pet/parking policies, verification badges, source links, and unguessable public share URLs.
- **Tours & Tasks (`/dashboard/tours`, `/dashboard/tasks`):**
  - Record a preferred date, get property confirmation, keep evidence private and return rescheduled visits to pending. Preserve canceled visits on Leads. The passport accepts feedback after completion.
  - Use phone and guest-card evidence for send referrals or record an escorted visit. Unknown and no-referral visits earn no linked commission.
- **Lease and commissions** (`/dashboard/commissions`)
  - Link at most one eligible deal to a completed tour. Save lease dates, calculate gross and agent share, create a printable draft and track invoicing, due dates, disputes and payment manually. External deals have no linked client, property or tour.

### B. Renter Concierge (`/search/[agentSlug]`)
- Mobile-first agent-branded conversational search experience.
- Explicit AI assistant disclosure badge.
- Conversational preference extraction + concise follow-up questions (no overwhelming multi-page form).
- Show currently checked DFW plans, or explain that no verified matches are available. Retain pricing, Equal Housing Opportunity and TREC disclosures.
- Explicit consent checkbox before capturing renter contact info, saving a Lead + Client + Preferences into the locator's private CRM, or requesting tours.

## 4. Non-Functional & Compliance Requirements

- **Grounding requirement** — Return only eligible records and reviewed costs. Explain uncertainty, require human review of generated text and never guarantee availability.
- **Fair Housing Compliance:** Deterministic matching and AI explanations strictly evaluate housing criteria (budget, geography/commute, beds/baths, amenities, parking, pets, move-in timing) and never use protected characteristics.
- **Strict Multi-Tenant Isolation:** Every agent-owned table enforces ownership (`agent_id`) via PostgreSQL Row Level Security (`auth.uid()`) and server-side validation.
