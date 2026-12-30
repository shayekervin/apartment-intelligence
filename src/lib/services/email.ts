import {
  extractCriteriaRecordFields,
  mergeRecordFields,
  warnFairHousingProse,
} from "@/lib/fair-housing-lint";
import type { ExtractedSearchCriteria, PublicAgentProfile } from "@/types/domain";

export interface EmailSendResult {
  sent: boolean;
  provider: "resend" | "unconfigured" | "error";
  id?: string;
  error?: string;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getAppBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return "http://localhost:3000";
}

function formatCriteriaRows(criteria: ExtractedSearchCriteria): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const areas = [
    ...(criteria.preferred_neighborhoods || []),
    ...(criteria.preferred_cities || []),
  ];
  if (areas.length > 0) {
    rows.push(["Target Areas", areas.join(", ")]);
  }
  if (criteria.commute_destination) {
    rows.push(["Commute", criteria.commute_destination]);
  }
  if (criteria.bedroom_count !== null && criteria.bedroom_count !== undefined) {
    rows.push([
      "Layout",
      criteria.bedroom_count === 0 ? "Studio" : `${criteria.bedroom_count} Bedroom`,
    ]);
  }
  if (criteria.budget_max) {
    rows.push(["Max Budget", `$${criteria.budget_max.toLocaleString()}/mo`]);
  }
  if (criteria.move_in_date) {
    rows.push(["Move-In Target", criteria.move_in_date]);
  }
  if (criteria.parking_requirements) {
    rows.push(["Parking", criteria.parking_requirements]);
  }
  if (criteria.pet_requirements) {
    rows.push(["Pets", criteria.pet_requirements]);
  }
  if (criteria.amenities?.length > 0) {
    rows.push(["Must-Have Amenities", criteria.amenities.join(", ")]);
  }
  return rows;
}

export function buildRenterConfirmationEmail(input: {
  agent: PublicAgentProfile;
  renterName: string;
  criteria: ExtractedSearchCriteria;
  requestedTourDate?: string | null;
  appBaseUrl?: string;
}): { subject: string; html: string; text: string } {
  const baseUrl = (input.appBaseUrl || getAppBaseUrl()).replace(/\/+$/, "");
  const firstName = input.renterName.trim().split(/\s+/)[0] || "there";
  const brandName = input.agent.business_name || input.agent.full_name;
  const rows = formatCriteriaRows(input.criteria);

  const checklistUrl = `${baseUrl}/guides/move-in-checklist`;
  const budgetUrl = `${baseUrl}/guides/total-rent-budget`;
  const specialsUrl = `${baseUrl}/guides/leasing-specials`;
  const conciergeUrl = `${baseUrl}/search/${input.agent.agent_slug}`;

  const subject = `You're connected with ${input.agent.full_name} — next steps for your ${input.agent.market_focus} apartment search`;

  const criteriaText =
    rows.length > 0
      ? rows.map(([label, val]) => `- ${label}: ${val}`).join("\n")
      : "- Flexible preferences (your locator will confirm details directly)";

  const text = [
    `Hi ${firstName},`,
    "",
    `You're one step closer to your next apartment in ${input.agent.market_focus}.`,
    "",
    `${input.agent.full_name} (${brandName}) has received your apartment search preferences and will reach out directly by text or email within the next 24 hours to verify live rates, specials, and availability.`,
    "",
    "Don't see a message? Check your spam or unknown sender filter.",
    "",
    "What to expect:",
    "1. Live pricing & special verification directly with leasing offices.",
    "2. A personalized comparison shortlist tailored to your priorities.",
    input.requestedTourDate
      ? `3. Tour scheduling (preferred date noted: ${input.requestedTourDate}), application guidance, and move-in checklist.`
      : "3. Tour scheduling, application guidance, and move-in checklist.",
    "",
    "Your search summary:",
    criteriaText,
    "",
    "Helpful guides while we confirm live availability:",
    `- Move-In Checklist: ${checklistUrl}`,
    `- Building a Total Monthly Rent Budget: ${budgetUrl}`,
    `- How Leasing Specials & Net Effective Rent Work: ${specialsUrl}`,
    "",
    `Direct contact: ${input.agent.email}${input.agent.phone ? ` | ${input.agent.phone}` : ""}`,
    `Revisit your concierge link: ${conciergeUrl}`,
    "",
    "Equal Housing Opportunity. Apartment rates, concessions, and availability are non-guaranteed snapshots subject to leasing office confirmation.",
  ].join("\n");

  const criteriaHtml =
    rows.length > 0
      ? rows
          .map(
            ([label, val]) =>
              `<tr><td style="padding:6px 0;color:#343943;font-size:13px;font-weight:600;width:160px;">${escapeHtml(
                label
              )}</td><td style="padding:6px 0;color:#17191F;font-size:13px;">${escapeHtml(
                val
              )}</td></tr>`
          )
          .join("")
      : `<tr><td style="padding:6px 0;color:#343943;font-size:13px;">Flexible preferences — your locator will confirm details directly.</td></tr>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background-color:#F4F6FA;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#17191F;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #DCE2EE;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#17191F;padding:24px 28px;color:#FFFFFF;">
              <p style="margin:0;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#C7D7FB;">${escapeHtml(
                brandName
              )}</p>
              <h1 style="margin:8px 0 0;font-size:22px;font-weight:600;line-height:1.3;color:#FFFFFF;">You&rsquo;re one step closer to your next apartment.</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#343943;">Hi ${escapeHtml(
                firstName
              )},</p>
              <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#343943;">
                <strong style="color:#17191F;">${escapeHtml(
                  input.agent.full_name
                )}</strong> has received your ${escapeHtml(
                  input.agent.market_focus
                )} apartment preferences and will reach out directly by text or email within the next <strong style="color:#17191F;">24 hours</strong> to verify live rates, specials, and availability.
              </p>
              <div style="margin:0 0 22px;padding:12px 14px;background-color:#EEF3FE;border:1px solid #C7D7FB;border-radius:8px;font-size:13px;color:#17191F;line-height:1.5;">
                <strong>Not seeing our message?</strong> Check your spam folder or unknown sender filter in your text messages.
              </div>

              <h2 style="margin:0 0 10px;font-size:15px;font-weight:600;color:#17191F;">What to expect next</h2>
              <ol style="margin:0 0 22px;padding-left:20px;font-size:13px;line-height:1.7;color:#343943;">
                <li><strong style="color:#17191F;">Direct verification:</strong> Live pricing, specials, and fees confirmed with leasing offices.</li>
                <li><strong style="color:#17191F;">Curated shortlist:</strong> A mobile-friendly comparison report built around your priorities.</li>
                <li><strong style="color:#17191F;">Tours &amp; move-in support:</strong> Scheduling tours${
                  input.requestedTourDate
                    ? ` (preferred date noted: ${escapeHtml(input.requestedTourDate)})`
                    : ""
                }, applying smoothly, and preparing for move-in.</li>
              </ol>

              <div style="margin:0 0 22px;padding:16px;background-color:#F4F6FA;border:1px solid #DCE2EE;border-radius:8px;">
                <p style="margin:0 0 8px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:#343943;">Your Search Summary</p>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  ${criteriaHtml}
                </table>
              </div>

              <h2 style="margin:0 0 10px;font-size:15px;font-weight:600;color:#17191F;">Helpful guides while we verify availability</h2>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:22px;">
                <tr>
                  <td style="padding:10px 12px;border:1px solid #DCE2EE;border-radius:8px;">
                    <a href="${escapeHtml(
                      checklistUrl
                    )}" style="font-size:13px;font-weight:600;color:#1E54D4;text-decoration:none;">The Move-In Checklist &rarr;</a>
                    <p style="margin:4px 0 0;font-size:12px;color:#343943;">Documents, screening basics, and hidden fees to check before you apply.</p>
                  </td>
                </tr>
                <tr><td style="height:8px;"></td></tr>
                <tr>
                  <td style="padding:10px 12px;border:1px solid #DCE2EE;border-radius:8px;">
                    <a href="${escapeHtml(
                      budgetUrl
                    )}" style="font-size:13px;font-weight:600;color:#1E54D4;text-decoration:none;">Building a Total Rent Budget &rarr;</a>
                    <p style="margin:4px 0 0;font-size:12px;color:#343943;">See every monthly cost beyond base rent — parking, trash, utilities, and pets.</p>
                  </td>
                </tr>
                <tr><td style="height:8px;"></td></tr>
                <tr>
                  <td style="padding:10px 12px;border:1px solid #DCE2EE;border-radius:8px;">
                    <a href="${escapeHtml(
                      specialsUrl
                    )}" style="font-size:13px;font-weight:600;color:#1E54D4;text-decoration:none;">How Leasing Specials Work &rarr;</a>
                    <p style="margin:4px 0 0;font-size:12px;color:#343943;">Calculate net effective rent and compare 12-month vs. 15-month concessions.</p>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 6px;font-size:13px;color:#343943;">
                Questions in the meantime? Reply directly to <a href="mailto:${escapeHtml(
                  input.agent.email
                )}" style="color:#1E54D4;font-weight:600;text-decoration:none;">${escapeHtml(
                  input.agent.email
                )}</a>${
                  input.agent.phone
                    ? ` or call/text <strong style="color:#17191F;">${escapeHtml(
                        input.agent.phone
                      )}</strong>`
                    : ""
                }.
              </p>
              <p style="margin:14px 0 0;">
                <a href="${escapeHtml(
                  conciergeUrl
                )}" style="display:inline-block;padding:10px 18px;background-color:#2864F0;color:#FFFFFF;font-size:13px;font-weight:600;text-decoration:none;border-radius:8px;">Revisit Your Search Concierge</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background-color:#F4F6FA;border-top:1px solid #DCE2EE;font-size:11px;line-height:1.5;color:#343943;">
              Equal Housing Opportunity. All apartment rates, specials, and availability are non-guaranteed database snapshots subject to leasing office confirmation.${
                input.agent.trec_license_number
                  ? ` TREC License #${escapeHtml(input.agent.trec_license_number)}.`
                  : ""
              }${
                input.agent.sponsoring_broker_name
                  ? ` Sponsoring Broker: ${escapeHtml(
                      input.agent.sponsoring_broker_name
                    )}.`
                  : ""
              }
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  warnFairHousingProse("renter_confirmation_email", [subject, text], {
    recordFields: mergeRecordFields(extractCriteriaRecordFields(input.criteria), {
      "agent_profiles.full_name": input.agent.full_name,
      "agent_profiles.business_name": input.agent.business_name,
      "agent_profiles.market_focus": input.agent.market_focus,
    }),
  });

  return { subject, html, text };
}

export const RESEND_TIMEOUT_MS = 5000;

export async function sendRenterConfirmationEmail(input: {
  agent: PublicAgentProfile;
  renterName: string;
  renterEmail: string;
  criteria: ExtractedSearchCriteria;
  requestedTourDate?: string | null;
}): Promise<EmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return { sent: false, provider: "unconfigured" };
  }

  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    "Apartment Intelligence <onboarding@resend.dev>";

  const { subject, html, text } = buildRenterConfirmationEmail({
    agent: input.agent,
    renterName: input.renterName,
    criteria: input.criteria,
    requestedTourDate: input.requestedTourDate,
  });

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [input.renterEmail],
        reply_to: input.agent.email,
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => "Unknown Resend error");
      return {
        sent: false,
        provider: "error",
        error: `Resend HTTP ${res.status}: ${errorText.slice(0, 200)}`,
      };
    }

    const data = (await res.json()) as { id?: string };
    return {
      sent: true,
      provider: "resend",
      id: data.id,
    };
  } catch (err) {
    const errName =
      err && typeof err === "object" && "name" in err
        ? String((err as { name: unknown }).name)
        : "";
    if (errName === "TimeoutError" || errName === "AbortError") {
      return {
        sent: false,
        provider: "error",
        error: `Resend request timed out after ${RESEND_TIMEOUT_MS}ms`,
      };
    }
    return {
      sent: false,
      provider: "error",
      error: err instanceof Error ? err.message : "Network error sending email",
    };
  }
}
