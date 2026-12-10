# AI Workflows & Grounding Architecture

**Module:** `src/lib/services/ai-locator.ts` & `src/lib/services/matching.ts`

---

## 1. Core Principles

1. **Database Grounding Only:** The LLM never generates apartment names, addresses, prices, specials, fees, or unit availability from parametric memory. It receives only structured JSON representations of actual PostgreSQL property records.
2. **Deterministic First, AI Second:** Property filtering, hard-requirement checks, and heuristic fit scoring are computed deterministically in `matching.ts`. AI is used to parse natural-language renter transcripts into Zod-validated schemas and to synthesize clear, human-friendly explanations of why a property fits or misses specific criteria.
3. **Strict Schema Validation:** Every AI function validates outputs against a Zod schema before returning data to the application.
4. **Honest Fallback Mode:** When `OPENAI_API_KEY` is not set in `.env.local`, the service never fakes a remote LLM response. It runs a deterministic NLP extraction & template explanation engine and tags metadata with `provider: "deterministic-fallback"` so agents and developers always know whether live OpenAI inference is active.
5. **Fair Housing Guardrails:** Neither prompts nor deterministic rules accept, extract, score, or rank based on protected classes (race, color, religion, national origin, sex, familial status, disability, or proxies such as "safe/good demographics").

## 2. The Eight Required Server-Side AI Functions

1. **`extractRenterPreferences(conversationText)`**
   - Parses conversational renter text into validated `ExtractedPreferences` (cities, DFW neighborhoods, commute destination, max commute minutes, min/max budget, bedrooms, bathrooms, amenities, parking, pets, move-in date, lifestyle notes).
2. **`generateFollowUpQuestions(preferences, conversationHistory)`**
   - Identifies at most 2-3 high-impact missing fields (e.g., max budget, bedroom count, move-in timeframe, pet details) so the renter is never overwhelmed by a long questionnaire.
3. **`searchProperties(criteria, dbContext)`**
   - Queries active shared PostgreSQL `properties` + `floor_plans` + `property_pricing` + `property_sources`, computing live verification status (`VERIFIED`, `NEEDS_CONFIRMATION`, `OUTDATED`).
4. **`matchApartments(criteria, candidateProperties)`**
   - Evaluates deterministic fit across 8 dimensions: Budget fit, Geographic/commute fit, Bedroom requirements, Bathroom requirements, Amenity fit, Parking fit, Pet requirements, and Move-in/availability compatibility. Flags any hard-requirement violation explicitly in `mismatch_reasons` so AI can never silently override a hard constraint.
5. **`explainPropertyMatch(criteria, scoredMatch)`**
   - Produces grounded natural-language trade-off explanations referencing only the property's verified database fields and explicitly calling out any `mismatch_reasons` or `NEEDS_CONFIRMATION` / `OUTDATED` pricing caveats.
6. **`generateComparisonReport(clientCriteria, propertiesWithMatches)`**
   - Synthesizes concise property-by-property pros, cons, and verification reminders for an agent's shareable comparison report without inventing fees.
7. **`summarizeClientConversation(transcriptOrInteractions)`**
   - Condenses multi-turn renter concierge messages or CRM interaction logs into an actionable locator brief.
8. **`draftClientFollowUp(clientProfile, topMatches, channel)`**
   - Drafts an authentic SMS or email follow-up referencing selected properties and asking to confirm tour times, clearly disclosing pricing verification status.
