import { NextResponse } from "next/server";
import { SupabaseReadError, SupabaseWriteError } from "@/lib/supabase/write-error";

export function supabaseWriteErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof SupabaseWriteError || err instanceof SupabaseReadError) {
    console.error(err.message, err, { cause: err.cause });
    return NextResponse.json(
      { error: "Unable to save changes. Please try again." },
      { status: 500 }
    );
  }
  return null;
}
