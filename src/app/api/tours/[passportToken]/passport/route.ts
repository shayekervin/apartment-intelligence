import { NextResponse } from "next/server";
import { toSafeErrorMessage } from "@/lib/security/api-errors";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { submitPublicTourPassportUpdate } from "@/lib/services/crm";
import { tourPassportUpdateSchema } from "@/lib/validations/schemas";

const TOUR_PASSPORT_KNOWN_ERRORS = [
  "Invalid tour passport token.",
  "Rating must be between 1 and 5.",
  "Tour passport not found.",
  "Cancelled tours cannot be updated.",
] as const;

export async function POST(
  request: Request,
  context: { params: Promise<{ passportToken: string }> }
) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`tour-passport:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit reached. Please wait a moment." },
      { status: 429 }
    );
  }

  const { passportToken } = await context.params;
  try {
    const body = await request.json();
    const parsed = tourPassportUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid tour passport update.",
        },
        { status: 400 }
      );
    }

    const passport = await submitPublicTourPassportUpdate(
      passportToken,
      parsed.data
    );
    return NextResponse.json({ passport });
  } catch (err) {
    const message = toSafeErrorMessage(
      err,
      "Unable to update Tour Passport.",
      TOUR_PASSPORT_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
