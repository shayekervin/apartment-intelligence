# PostgreSQL schema and ownership

The [migrations](../supabase/migrations/) are authoritative. This checkout contains 20 SQL files, including `20261226223000_security_medium_fixes.sql` on main and `20261227000000_pilot_integrity.sql` on the pilot branch. The local runner applies them in filename order. Hosted history is a separate question. See the [provider handoff](PROVIDER_HANDOFF.md).

## Application tables

All 17 application tables in `public` enable and force RLS. The identity function is `private.current_agent_profile_id()`. It maps `auth.uid()` through `profiles.auth_user_id`. Some earlier instructions name the public schema. Use the private helper in SQL.

| Tables | Ownership and integrity |
| --- | --- |
| `profiles` | One profile per auth identity. Slug lookup projects renter-facing contact, branding, broker and TREC fields. |
| `clients`, `renter_preferences` | Owner-scoped contacts and one preference record per client. Lease fields include property, start, end and renewal tracking. |
| `leads` | Client, owner, source, workflow status, created time, consent status/text and intake metadata. A manual record starts pending. The public RPC writes a receipt on explicit acceptance. Agents may update only the status column. |
| `searches`, `matches` | Searches belong to the agent and can reference an owned client. Match access follows the parent search. Conversation text belongs to the private intake. |
| `tasks`, `interactions` | Private follow-ups and timeline entries. Booking changes and renter feedback create timeline events. A timeline is operational history, not an immutable audit archive. |
| `properties`, `floor_plans`, `property_pricing`, `property_sources` | Shared market records. Intake administrators can insert and update. Ordinary locators read. Anonymous source reads omit verification notes. Eligibility for matching has an additional gate. |
| `property_locator_notes` | Unique per `(agent_id, property_id)`. Private rates, bonuses, screening and guest-card instructions. Old rows with no known author stay unassigned and invisible to app roles. Do not guess an owner. |
| `comparisons`, `comparison_properties` | The parent belongs to one locator. Items follow that owner. A shared token grants access to the public introduction, selected community notes and reactions while all selections remain approved. |
| `tours` | Owned client and community, preferred or confirmed date, status, token, directions and feedback. Referral method, confirmation timestamp and evidence, guest card and office contacts remain private. |
| `commissions` | Private invoice, gross, split, agent net, lease terms, payout window and status. Linked records require the same owner, client, property, eligible completed tour and method. An external deal has no links. Unique invoice per agent and at most one commission per tour. |

## Approval and booking

`intake` holds restricted provider observations, independent evidence, reviewer membership, authorizations and `plan_checks`. Directory release alone confers no matching or referral right. `intake.current_checks` validates the source, plan snapshot, authorization, property identity, inventory state and seven-day check window. `matchable_plans()` returns eligible identifiers. `pilot_referral_rules()` exposes policy codes only to authenticated callers. The practice seed assigns policies to its fictional checks. New checks otherwise default to `UNKNOWN`. There is no general reviewer UI to assign these codes.

Tours start at `REQUESTED`. The preferred date has no agreed time. A locator records property confirmation, a valid time and the required evidence. Only `CONFIRMED` reserves an agent’s start time. Rescheduling resets the current confirmation and retains history. `CANCELLED` stays visible. `COMPLETED` requires a confirmed visit that has started. Send referrals require logged registration. Escort referrals require accompaniment. Unknown and no-referral visits cannot earn linked commissions.

## Private storage and migration notes

`private.local_sessions` stores a random session identifier, user reference and expiry. No app role can read it. `public._schema_migrations` is local bookkeeping with app privileges revoked. The pilot migration invalidates preexisting local sessions by requiring a live identifier. It leaves legacy share tokens in place, changes the known manual-entry consent default, and preserves unassigned notes. Review legacy data explicitly before a hosted migration. Never replay initialization against an existing hosted project.
