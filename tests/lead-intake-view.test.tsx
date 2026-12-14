import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { LeadsManager } from "@/components/dashboard/leads-manager";
import type { LeadListItem } from "@/lib/services/lead-intake";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

it("renders essentials and a closed disclosure, not raw transcript or consent text", () => {
  const lead: LeadListItem & { intake_transcript: string; consent_text: string } = {
    id:"lead", agent_id:"agent", client_id:"client", client_name:"Test renter", source:"RENTER_CONCIERGE",
    status:"NEW", consent_status:"GRANTED", created_at:"2026-12-13T12:00:00Z", tourStatus:"REQUESTED", tourPropertyName:"Fixture Apartments",
    summary:[{label:"Budget & timing",value:"Up to $1,700/mo · Move-in: February"}],
    intake_transcript:"THIS_RAW_TRANSCRIPT_MUST_NOT_RENDER", consent_text:"THIS_CONSENT_COPY_MUST_NOT_RENDER"
  };
  const html=renderToStaticMarkup(<LeadsManager initialLeads={[lead]} />);
  expect(html).toContain("Intake summary");
  expect(html).toContain("Up to $1,700/mo");
  expect(html).toContain("Tour requested");
  expect(html).toContain("Fixture Apartments");
  expect(html).toContain("View transcript");
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain("THIS_RAW_TRANSCRIPT");
  expect(html).not.toContain("THIS_CONSENT_COPY");
});
