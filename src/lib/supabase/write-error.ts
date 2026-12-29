export type SupabaseWriteOperation = "insert" | "update" | "delete" | "upsert";

export type SupabaseWriteConflict =
  | "commissions_one_per_tour"
  | "tours_confirmed_slot";

const conflicts: readonly SupabaseWriteConflict[] = [
  "commissions_one_per_tour",
  "tours_confirmed_slot",
];

export class SupabaseWriteError extends Error {
  readonly operation: SupabaseWriteOperation;
  readonly table: string;
  readonly conflict: SupabaseWriteConflict | null;
  readonly zeroRows: boolean;

  constructor(
    operation: SupabaseWriteOperation,
    table: string,
    options: { cause?: unknown; zeroRows?: boolean } = {}
  ) {
    super(
      `Supabase ${operation} failed on ${table}`,
      { cause: options.cause }
    );
    this.name = "SupabaseWriteError";
    this.operation = operation;
    this.table = table;
    this.zeroRows = options.zeroRows ?? false;

    const cause = options.cause;
    const message =
      cause !== null &&
      typeof cause === "object" &&
      "message" in cause &&
      typeof cause.message === "string"
        ? cause.message
        : "";
    this.conflict = conflicts.find((name) => message.includes(name)) ?? null;
  }
}

export class SupabaseReadError extends Error {
  readonly table: string;

  constructor(table: string, options: { cause: unknown }) {
    super(`Supabase read failed on ${table}`, { cause: options.cause });
    this.name = "SupabaseReadError";
    this.table = table;
  }
}

export function assertSupabaseWrite<T extends { error: unknown }>(
  result: T,
  operation: SupabaseWriteOperation,
  table: string
): T {
  if (result.error) {
    throw new SupabaseWriteError(operation, table, { cause: result.error });
  }
  return result;
}

export function assertSupabaseUpdateMatched<
  T extends { data: unknown; error: unknown },
>(result: T, table: string): T {
  assertSupabaseWrite(result, "update", table);
  if (!Array.isArray(result.data) || result.data.length === 0) {
    throw new SupabaseWriteError("update", table, { zeroRows: true });
  }
  return result;
}
