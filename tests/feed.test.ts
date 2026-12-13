import { it, expect, vi, afterEach } from "vitest";
import { normalize, type Config } from "@/lib/intake/normalize";
import { fetchBatch } from "@/lib/intake/feed";
import { evaluateDeterministicMatches } from "@/lib/services/matching";
import type {
  ExtractedSearchCriteria,
  PropertyWithIntelligence,
} from "@/types/domain";

const config: Config = { kind: "community", mapping: {} };
const row = {
  external_id: "test",
  property_name: "Fixture Oaks",
  city: "Dallas",
  address: "1 Fixture Drive",
  state: "TX",
  postal_code: "75201",
  observed_at: "2026-01-02T00:00:00Z",
};
it("normalizes quoted CSV, booleans and lists without manufacturing availability", () => {
  const [item] = normalize(
    Object.keys(row).join(",") +
      ",amenities,description,accepts_evictions\n" +
      Object.values(row).join(",") +
      ',Gym|Pool,"Dogs, cats",false',
    "csv",
    config,
  );
  expect(item.mapped).toMatchObject({
    amenities: ["Gym", "Pool"],
    description: "Dogs, cats",
    accepts_evictions: false,
  });
  expect(item.mapped).not.toHaveProperty("availability_status");
});
it("rejects unsupported, confidential and malformed records without logging input", () => {
  for (const extra of [
    { api_key: "hidden" },
    { is_demo_seed: true },
    { unit_status: "AVAILABLE" },
    { state: "CA" },
    { website_url: "javascript:alert(1)" },
    { minimum_price: 1600, maximum_price: 1000 },
    { observed_at: "2099-01-01T00:00:00Z" },
  ]) {
    const [result] = normalize(
      JSON.stringify([{ ...row, ...extra }]),
      "json",
      config,
    );
    expect(result.error).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain("hidden");
  }
  expect(normalize("bad", "json", config)[0].error).toBeTruthy();
});
afterEach(() => vi.unstubAllGlobals());
it("maps a nested API envelope and makes exactly one call with redirects disabled", async () => {
  const mock = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ items: [{ community: row }] })),
    );
  vi.stubGlobal("fetch", mock);
  const mapped = await fetchBatch(
    JSON.stringify({
      url: "https://example.invalid/path",
      header: "X-Api-Key",
      secret: "fixture",
      items: "items",
    }),
    {
      ...config,
      mapping: Object.fromEntries(
        Object.keys(row).map((k) => [k, "community." + k]),
      ),
    },
  );
  expect(mock).toHaveBeenCalledTimes(1);
  expect(mock.mock.calls[0][1].redirect).toEqual("error");
  expect(mapped[0].mapped).toEqual(row);
});
it("does not persist HTTP error bodies or follow billable retries", async () => {
  const mock = vi
    .fn()
    .mockResolvedValue(new Response("private", { status: 429 }));
  vi.stubGlobal("fetch", mock);
  expect(await fetchBatch('{"url":"https://example.invalid"}', config)).toEqual(
    [{ error: "HTTP 429" }],
  );
  expect(mock).toHaveBeenCalledTimes(1);
});
it("adjusts only readiness for stale and uncertain layouts, retaining hard constraints", () => {
  const criteria = {
    preferred_cities: [],
    preferred_neighborhoods: [],
    amenities: [],
    budget_max: 1500,
  } as unknown as ExtractedSearchCriteria;
  const match = (confidence: number, time: string) =>
    evaluateDeterministicMatches(criteria, [
      {
        ...row,
        id: "test",
        floor_plans: [
          {
            bedrooms: 1,
            bathrooms: 1,
            availability_status: "AVAILABLE",
            pricing_min: 1750,
            feed_observed_at: time,
            feed_confidence: confidence,
          },
        ],
        sources: [],
        effective_verification_status: "NEEDS_CONFIRMATION",
      } as unknown as PropertyWithIntelligence,
    ])[0];
  const now = new Date().toISOString(),
    current = match(90, now);
  for (const lower of [match(40, now), match(90, "2000-01-01")]) {
    expect(lower.hard_requirement_passed).toBe(false);
    expect(lower.score_breakdown).toEqual({
      ...current.score_breakdown,
      moveIn: 1,
    });
    expect(lower.match_score).toBeLessThan(current.match_score);
  }
});
