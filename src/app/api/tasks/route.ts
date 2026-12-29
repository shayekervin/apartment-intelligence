import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAgentSession } from "@/lib/auth/service";
import {
  createTaskRecord,
  listTasks,
  updateTaskStatus,
} from "@/lib/services/crm";
import { taskCreateSchema } from "@/lib/validations/schemas";
import { supabaseWriteErrorResponse } from "@/lib/supabase/write-error-response";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/security/headers";
import { toSafeErrorMessage } from "@/lib/security/api-errors";

const TASK_POST_KNOWN_ERRORS = ["Client not found.", "Invalid due date."] as const;
const TASK_PATCH_KNOWN_ERRORS = [
  "Unable to read the existing record. Please try again.",
] as const;

const taskPatchSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["PENDING", "IN_PROGRESS", "COMPLETED"]),
});

export async function GET() {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
  const tasks = await listTasks(session.authUserId);
  return NextResponse.json({ tasks }, { headers: PRIVATE_NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const parsed = taskCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid task." },
        { status: 400 }
      );
    }
    const task = await createTaskRecord(
      session.authUserId,
      session.profile.id,
      parsed.data
    );
    return NextResponse.json({ task }, { status: 201 });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to create task.",
      TASK_POST_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const session = await getCurrentAgentSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const parsed = taskPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid task update." },
        { status: 400 }
      );
    }
    const task = await updateTaskStatus(
      session.authUserId,
      parsed.data.id,
      parsed.data.status
    );
    if (!task) {
      return NextResponse.json({ error: "Task not found." }, { status: 404 });
    }
    return NextResponse.json({ task });
  } catch (err) {
    const writeErrorResponse = supabaseWriteErrorResponse(err);
    if (writeErrorResponse) return writeErrorResponse;

    const message = toSafeErrorMessage(
      err,
      "Failed to update task.",
      TASK_PATCH_KNOWN_ERRORS
    );
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
