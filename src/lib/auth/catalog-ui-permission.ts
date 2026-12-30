import "server-only";
import { requireIntakeAdmin } from "@/lib/auth/intake-admin";

// Presentation only: every catalog write route still enforces requireIntakeAdmin().
export async function canEditCatalog(): Promise<boolean> {
  try {
    const guard = await requireIntakeAdmin();
    return guard.ok === true;
  } catch {
    return false;
  }
}
