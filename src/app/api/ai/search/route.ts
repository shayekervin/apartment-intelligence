import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAgentSession } from "@/lib/auth/service";
import { getMissingRequiredFields } from "@/lib/config/completeness";
import { upsertRenterPreferences } from "@/lib/services/crm";
import {
  executeAndPersistAgentSearch,
  extractRenterPreferences,
  generateFollowUpQuestions,
} from "@/lib/services/ai-locator";
import { extractedPreferencesSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const AI_SEARCH_KNOWN_ERRORS = [
  "Client not found or access denied.",
  { match: "Could not verify inventory", message: "Could not verify inventory." },
] as const;

const searchPostSchema = z.object({
  mode: z.enum(["extract_only", "execute_search"]).default("execute_search"),
  clientId: z.string().uuid().optional().nullable().or(z.literal("")),
  searchName: z.string().max(160).optional(),
  rawConversation: z.string().max(8000).optional().nullable(),
  criteriaOverrides: extractedPreferencesSchema.partial().optional(),
  syncClientPreferences: z.boolean().default(true),
  forceMatch: z.boolean().default(false),
});

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = searchPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid search payload." },
        { status: 400 }
      );
    }

    if (parsed.data.mode === "extract_only") {
      const { preferences, provider } = await extractRenterPreferences(
        parsed.data.rawConversation || "",
        parsed.data.criteriaOverrides
      );
      const followUps = await generateFollowUpQuestions(preferences);
      return NextResponse.json({
        criteria: preferences,
        followUpQuestions: followUps.questions,
        missingRequiredFields: getMissingRequiredFields(preferences),
        provider,
      });
    }

    const result = await executeAndPersistAgentSearch(
      session.authUserId,
      session.profile.id,
      {
        clientId: parsed.data.clientId || null,
        searchName: parsed.data.searchName,
        rawConversation: parsed.data.rawConversation || null,
        criteriaOverrides: parsed.data.criteriaOverrides,
        forceMatch: parsed.data.forceMatch,
      }
    );

    if (
      parsed.data.clientId &&
      parsed.data.syncClientPreferences &&
      !result.gated
    ) {
      await upsertRenterPreferences(
        session.authUserId,
        session.profile.id,
        parsed.data.clientId,
        result.criteria
      );
    }

    return NextResponse.json(result);
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to run AI apartment search.",
      AI_SEARCH_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
