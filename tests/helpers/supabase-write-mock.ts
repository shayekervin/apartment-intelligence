export const ID = "11111111-1111-4111-8111-111111111111";
export const MARKER = "RAW_POSTGRES_ERROR_MARKER";

export type WriteOperation = "insert" | "update" | "delete" | "upsert";
type Operation = WriteOperation | "select";

export interface MockCall {
  table: string;
  operation: Operation;
  selected?: string;
}

export interface MockResult {
  data: unknown;
  error: unknown;
}

export function createSupabaseWriteMock() {
  const calls: MockCall[] = [];
  let overrides = new Map<string, MockResult>();
  let existingRenewal = false;

  const row = {
    id: ID,
    agent_id: ID,
    client_id: ID,
    property_id: ID,
    property_name: "Test Property",
    full_name: "Test Client",
    is_archived: true,
    amenities: [],
    bedrooms: 1,
    bathrooms: 1,
    monthly_rent: 1500,
    commission_pct: 50,
    brokerage_split_pct: 80,
    status: "NEW",
    invoice_sent_at: null,
    paid_at: null,
  };

  const client = {
    from(table: string) {
      const call: MockCall = { table, operation: "select" };
      let single = false;

      const query: Record<string, unknown> = {};
      for (const method of ["eq", "in", "ilike", "neq", "order", "range", "limit"]) {
        query[method] = () => query;
      }
      query.select = (columns?: string) => {
        call.selected = columns;
        return query;
      };
      for (const operation of ["insert", "update", "delete", "upsert"] as const) {
        query[operation] = () => {
          call.operation = operation;
          return query;
        };
      }
      query.single = () => {
        single = true;
        return query;
      };
      query.maybeSingle = () => {
        single = true;
        return query;
      };
      query.then = (
        resolve: (value: MockResult) => unknown,
        reject?: (reason: unknown) => unknown
      ) => {
        calls.push({ ...call });
        const override = overrides.get(table + ":" + call.operation);
        let result: MockResult;
        if (override) {
          result = override;
        } else if (call.operation === "select") {
          let data: unknown;
          if (single) data = { ...row };
          else if (table === "properties") data = [{ ...row }];
          else if (table === "tasks" && existingRenewal) data = [{ ...row }];
          else data = [];
          result = { data, error: null };
        } else if (call.selected !== undefined) {
          result = { data: single ? { ...row } : [{ ...row }], error: null };
        } else {
          result = { data: null, error: null };
        }
        return Promise.resolve(result).then(resolve, reject);
      };
      return query;
    },
    rpc() {
      throw new Error("Unexpected RPC call in write-error test.");
    },
  };

  return {
    client,
    calls,
    reset() {
      calls.length = 0;
      overrides = new Map();
      existingRenewal = false;
    },
    override(table: string, operation: WriteOperation, result: MockResult) {
      overrides.set(table + ":" + operation, result);
    },
    setExistingRenewal(value: boolean) {
      existingRenewal = value;
    },
  };
}

export type SupabaseWriteMock = ReturnType<typeof createSupabaseWriteMock>;

export function injectedError(extra = "") {
  return {
    code: "XX000",
    message: MARKER + (extra ? " " + extra : ""),
    details: MARKER + " details",
    hint: null,
  };
}
