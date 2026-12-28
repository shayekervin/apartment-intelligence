# Apartment Intelligence — Official UI/UX Design Standard (Version 1.0)

Status: **Official Foundational Design Specification (Version 1.0)**

All future development across both the **Locator Workspace** (`/dashboard/*`) and the **Renter Experience** (`/search/[agentSlug]`, `/comparisons/[shareToken]`, `/tours/[passportToken]`) must follow this standard unless explicitly approved otherwise.

---

## 1. Overall Design Direction

- **Aesthetic**: Premium B2B SaaS combined with modern residential real estate design and subtle, explainable AI elements (Stripe, Linear, and Notion quality bar).
- **Principles**: Sophisticated, polished, trustworthy, intelligent, and intuitive. Avoid generic templates, cluttered layouts, decorative vanity charts, and excessive visual effects.

## 2. Official Color Palette (Charcoal & Electric Blue)

Defined centrally via CSS custom properties in `src/app/globals.css` and Tailwind tokens in `tailwind.config.ts`:

| Token | Hex | Role & Usage |
| :--- | :--- | :--- |
| `--brand-charcoal` / `brand-charcoal` | `#17191F` | Primary text, dark sidebar surface, high-contrast workspace badges |
| `--brand-slate` / `brand-slate` | `#343943` | Secondary interface text, secondary dark controls, subtle dark borders |
| `--brand-electric-blue` / `brand-blue` | `#2864F0` | Primary actions, active navigation states, focus rings, primary links |
| `--brand-electric-blue-hover` / `brand-blue-hover` | `#1E54D4` | Hover states and accessible small link text on subtle gray/blue surfaces |
| `--brand-light-gray` / `brand-gray` | `#E9EDF5` | Subtle structural surfaces, table headers, secondary badges, dividers |
| `--surface-canvas` / `brand-gray-canvas` | `#F4F6FA` | Light Gray page canvas providing contrast for `#FFFFFF` cards |
| `--brand-white` / `brand-white` | `#FFFFFF` | Content cards, forms, modals, and primary reading surfaces |
| Semantic Green / Amber / Red | Emerald / Amber / Red | Meaningful status indicators only (`VERIFIED`, `NEEDS CONFIRMATION`, `OUTDATED`, `PAID`, `OVERDUE`, errors, consent) |

## 3. Typography (`Inter`)

`Inter` is self-hosted from the committed `src/app/fonts/inter-variable-latin.woff2` asset via `next/font/local` in `src/app/layout.tsx` (`--font-inter`, weights 100–900). Its OFL license ships alongside it as `src/app/fonts/OFL-Inter.txt`; the `@fontsource-variable/inter` dev dependency supplies the source asset for refreshes. Standardized scale classes live in `src/app/globals.css`:

- `.type-page-title` — Page titles (`20px–24px`, semibold, tight tracking)
- `.type-section-heading` — Section headings (`16px–18px`, semibold, tight tracking)
- `.type-subheading` — Card and sub-section headings (`14px`, semibold)
- `.type-body` — Standard readable body copy (`14px`, Slate `#343943`, relaxed leading)
- `.type-supporting` — Helper, meta, and contextual captions (`12px`, accessible muted slate)
- `.type-label` — Form labels (`12px`, medium weight, Charcoal `#17191F`)
- `.type-nav` — Navigation items (`14px`, medium weight)
- `.type-data` — Tabular numerical values (`tabular-nums`, semibold, Charcoal)

## 4. Hybrid Navigation

- **Desktop (`lg+`)**: Persistent Charcoal (`#17191F`) left sidebar with logical feature groupings (*Workspace*, *Client Pipeline*, *Intelligence & Matching*, *Operations & Revenue*, *System*), Electric Blue active state (`aria-current="page"`), quick Renter Concierge share link, and a `Cmd/Ctrl + K` AI Assistant launcher.
- **Mobile (`< lg`)**: Sticky compact top header with 1-tap AI Assistant button and menu trigger, accessible slide-over navigation drawer (`Escape` + backdrop dismiss), and a touch-friendly bottom quick-nav bar for core field workflows (*Overview*, *Clients*, *AI Search*, *Tours*, *More*).

## 5. Component Design

Centralized reusable primitives in `src/components/ui/`:
- `button.tsx` (`default` Electric Blue, `secondary` Light Gray, `dark` Charcoal, `outline`, `ghost`, `destructive`, plus exported `buttonVariants` for `<Link>`)
- `card.tsx` (balanced `12px` radius, `1px` border, subtle shadow `0 1px 2px rgba(23,25,31,0.05)`)
- `primitives.tsx` (`Input`, `Textarea`, `Select`, `Label`, `Checkbox`, `Badge`, `VerificationBadge`)
- `dialog.tsx` (accessible modal `<Dialog>` with `role="dialog"`, `aria-modal="true"`, Escape & backdrop handling)
- `workspace-primitives.tsx` (`PageHeader`, `StatCard`, `EmptyState`, `StatusBanner`, `SkipToContentLink`)

## 6. Unified Dashboard Architecture

`src/app/dashboard/page.tsx` and `src/lib/services/dashboard.ts` unify three pillars using strictly real PostgreSQL records:
1. **Business Performance**: Active clients, property matches, scheduled tours, lease conversion funnel metrics, and commission pipeline tracking (Pending, Invoiced, Paid Net).
2. **Actionable Priorities**: Recommended next actions, overdue follow-ups & incomplete tasks, priority clients & upcoming lease renewals, and tour guest-card alerts.
3. **Activity**: New inquiries (leads + consent status), recent client updates & interactions, upcoming appointments, and property verification activity.

## 7. Responsive Design & Progressive Disclosure

- Every workflow adapts explicitly across **Desktop**, **Tablet**, and **Mobile** (e.g., data tables switch to structured mobile cards rather than shrinking horizontally).
- Essential information and primary actions appear first; advanced options (such as second-chance screening details or advanced search filters) use clean progressive disclosure.

## 8. Integrated Intelligence (3 Layers)

1. **Background Intelligence & Automation**: Auto-syncing preferences, 75-day lease renewal task scheduling, deterministic Fair-Housing-compliant scoring, and fresh-verification status computation.
2. **Accessible AI Assistant**: Global `LocatorAiAssistant` slide-over (`Cmd/Ctrl + K` or navigation button) providing intake extraction/quick-matching and grounded SMS/email follow-up drafting from any workspace route.
3. **Contextual AI Recommendations**: Inline recommendations inside Client CRM, AI Search, and Dashboard priorities with transparent rationale — users always review and confirm important edits or outgoing actions.

## 9. Separate User Experiences

- **Locator Workspace (`/dashboard/*`)**: High-efficiency Charcoal + Electric Blue business operating system with private commission intel, screening notes, and CRM operations.
- **Renter Experience (`/search/[agentSlug]`, `/comparisons/[shareToken]`, `/tours/[passportToken]`)**: Welcoming, calm White & Light Gray discovery surfaces with Electric Blue clarity, transparent TREC & non-guaranteed pricing disclosures, and **strict zero exposure** of private locator commissions, splits, or business notes.

## 10. Accessibility & Quality Bar

- Reference **WCAG 2.2 Level AA**, **Nielsen’s 10 Usability Heuristics**, and **ISO 9241** human-centered interaction principles.
- Require skip links, visible `#2864F0` focus rings, explicit `<Label htmlFor>` associations, `aria-live` / `role="alert"` status feedback, non-blocking accessible dialogs (never browser `alert`/`confirm`), loading/saving states, empty states, and verified build + test + responsive QA before completion.
