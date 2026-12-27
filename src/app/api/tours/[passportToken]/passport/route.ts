import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp, readBoundedJson } from "@/lib/security/rate-limit";
import { submitPublicTourPassportUpdate } from "@/lib/services/crm";
import { tourPassportUpdateSchema } from "@/lib/validations/schemas";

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
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(passportToken)) return NextResponse.json({error:"Invalid tour link."},{status:400});
  try {
    const body = await readBoundedJson(request);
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
    const message =
      "Only completed tours accept feedback. Refresh your tour link.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
