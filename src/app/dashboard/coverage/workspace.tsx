"use client";
import Inventory from "./inventory";
import RentCastReview from "./rentcast-review";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/workspace-primitives";

type Site = { id: string; name: string; address: string; city: string };
type Provider = {
  code: string;
  label: string;
  kind: string;
  enabled: boolean;
  display_ok: boolean;
  match_ok: boolean;
  scheduled: boolean;
  last_status: string;
  last_success: string;
  records: number;
  communities: number;
  used: number;
  allowance: number;
  window_start: string;
  window_end: string;
};
type Run = {
  id: string;
  provider: string;
  started: string;
  status: string;
  accepted: number;
  held: number;
  errors: { row: number; message: string }[];
};
export type Report = {
  total: number;
  demo: number;
  completeness: number | null;
  count: number;
  stale: number;
  outreach: number;
  duplicates: number;
  conflict_count: number;
  rows: (Site & {
    zip: string;
    neighborhood: string;
    missing: string[];
    verified: string;
    checked: string;
    providers: string[];
    phone: string;
    stale: boolean;
    completeness: number;
  })[];
  areas: { area: string; total: number; completeness: number }[];
  review: {
    id: string;
    name: string;
    address: string;
    provider: string;
    external_id: string;
    candidates: Site[];
  }[];
  conflicts: {
    id: string;
    property_id: string;
    name: string;
    scope: string;
    field: string;
    current_val: unknown;
    proposed: unknown;
    provider: string;
  }[];
  providers: Provider[];
  runs: Run[];
};
type Detail = {
  facts: {
    scope: string;
    field: string;
    val: unknown;
    confidence: number;
    observed: string;
    provider: string;
    external_id: string;
  }[];
  history: {
    scope: string;
    field: string;
    old_val: unknown;
    new_val: unknown;
    changed: string;
    provider: string;
  }[];
};
const blank = {
  group: "city",
  area: "",
  provider: "",
  issue: "",
  search: "",
  offset: 0,
};
const input =
  "max-w-full min-w-0 rounded-lg border border-input bg-white px-3 py-2 text-sm";
const date = (v: string) =>
  v
    ? new Date(v).toLocaleString("en-US", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "America/Chicago",
      })
    : "—";
const fmt = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
const link = "text-brand-blue-hover font-medium hover:underline";
async function post<T>(body: object): Promise<T> {
  const response = await fetch("/api/intake", {
    method: "POST",
    ...(body instanceof FormData
      ? { body }
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  if (!response.ok)
    throw Error(
      "Request failed. Check the file, permissions or review status and refresh.",
    );
  return response.json();
}
export default function Coverage({
  initial,
  startView,
}: {
  initial: Report;
  startView?: string;
}) {
  const [data, set] = useState(initial),
    [filters, filter] = useState(blank),
    [query, search] = useState("");
  const [tab, show] = useState(startView==="inventory"?"Matching":startView==="rentcast" ? "RentCast" : "Communities"),
    [busy, lock] = useState(false),
    [notice, say] = useState("");
  const [detail, inspect] = useState<{ id: string; info: Detail }>();
  const enabled = data.providers.filter(
    (p) => p.enabled && p.code !== "rentcast",
  );
  const rentcastRows =
    data.providers.find((p) => p.code === "rentcast")?.records ?? 0;
  async function run(job: () => Promise<void>) {
    if (busy) return;
    lock(true);
    say("");
    try {
      await job();
    } catch (e) {
      say(e instanceof Error ? e.message : "Please refresh.");
    } finally {
      lock(false);
    }
  }
  async function reload(next = filters) {
    const report = await post<Report>({ action: "report", ...next });
    set(report);
    filter(next);
    inspect(undefined);
  }
  function change(next: Partial<typeof blank>) {
    void run(() => reload({ ...filters, offset: 0, ...next }));
  }
  function resolve(id: string, choice?: string) {
    if (
      !confirm(
        choice === "reject"
          ? "Reject this source record?"
          : choice === "separate"
            ? "Create a separate community?"
            : choice
              ? "Link this source to the selected community?"
              : "Close this conflict and keep the current value?",
      )
    )
      return;
    void run(async () => {
      await post(
        choice ? { action: "review", id, choice } : { action: "keep", id },
      );
      await reload();
      say("Review saved.");
    });
  }
  return (
    <div className="space-y-5 text-sm text-brand-charcoal" aria-busy={busy}>
      <PageHeader
        title="Data coverage"
        eyebrow="Dallas–Fort Worth · Administration"
        description={
          data.demo + " demo communities excluded. All times are Central."
        }
        actions={
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => run(() => reload())}
          >
            Refresh
          </Button>
        }
      />
      {tab !== "Matching" && tab !== "RentCast" && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(
            [
              ["Communities", data.total, ""],
              [
                "Completeness",
                data.completeness == null ? "—" : data.completeness + "%",
                "incomplete",
              ],
              ["Stale", data.stale, "stale"],
              ["Needs outreach", data.outreach, "outreach"],
            ] as const
          ).map(([label, value, issue]) => (
            <button
              key={label}
              className="rounded-xl border bg-white p-4 text-left shadow-subtle hover:border-brand-blue"
              disabled={busy}
              onClick={() => {
                show("Communities");
                search("");
                change({ ...blank, issue });
              }}
            >
              <span className="block text-xs font-medium text-brand-slate">
                {label}
              </span>
              <strong className="mt-1 block text-2xl tabular-nums">
                {value}
              </strong>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {["Communities", "Matching", "RentCast", "Review", "Providers", "Import log"].map(
          (t) => (
            <Button
              variant={t === tab ? "dark" : "outline"}
              size="sm"
              key={t}
              onClick={() => show(t)}
            >
              {t}
              {t === "Review"
                ? " (" + (data.duplicates + data.conflict_count) + ")"
                : ""}
            </Button>
          ),
        )}
      </div>
      <div role="status" className="text-brand-slate empty:hidden">
        {busy ? "Updating…" : notice}
      </div>
      {tab === "Matching" && <Inventory changed={()=>reload()} />}
      {tab === "RentCast" && (
        <RentCastReview key={rentcastRows} onLink={() => reload()} />
      )}
      {tab === "Communities" && (
        <>
          {rentcastRows > 0 && (
            <button
              onClick={() => show("RentCast")}
              className="w-full rounded-xl border border-brand-blue/30 bg-white p-4 text-left shadow-subtle"
            >
              <strong className="text-brand-blue-hover">
                Review {rentcastRows.toLocaleString("en-US")} RentCast source
                records →
              </strong>
              <span className="mt-1 block text-xs text-brand-slate">
                Listing snapshots stay private until reviewed. The community
                count above only includes saved properties.
              </span>
            </button>
          )}
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Market coverage</h2>
              <select
                className={input}
                aria-label="Group by"
                value={filters.group}
                onChange={(e) => change({ group: e.target.value, area: "" })}
              >
                <option value="city">City</option>
                <option value="zip">ZIP code</option>
                <option value="neighborhood">Neighborhood</option>
              </select>
            </div>
            <div className="grid max-h-48 gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {data.areas.map((a) => (
                <button
                  key={a.area}
                  className="space-y-2 rounded-lg bg-brand-gray-canvas p-3 text-left hover:bg-brand-gray"
                  onClick={() => change({ area: a.area })}
                >
                  <span className="flex justify-between gap-2">
                    <b>
                      {a.area} · {a.total}
                    </b>
                    {a.completeness}% complete
                  </span>
                  <span className="block h-1 rounded bg-brand-gray-border">
                    <span
                      className="block h-1 rounded bg-brand-blue"
                      style={{ width: a.completeness + "%" }}
                    />
                  </span>
                </button>
              ))}
            </div>
            <p className="text-xs text-brand-slate">
              Completeness measures 10 fields per community. Outreach includes
              missing fields, stale data or no verification in 14 days.
            </p>
          </Card>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              change({ search: query });
            }}
          >
            <input
              aria-label="Search communities"
              placeholder="Name, address or area"
              className={input + " grow"}
              value={query}
              maxLength={100}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="Issue"
              className={input}
              value={filters.issue}
              onChange={(e) => change({ issue: e.target.value })}
            >
              <option value="">All conditions</option>
              <option value="outreach">Outreach</option>
              <option value="stale">Stale</option>
              <option value="incomplete">Incomplete</option>
            </select>
            <select
              aria-label="Filter provider"
              className={input}
              value={filters.provider}
              onChange={(e) => change({ provider: e.target.value })}
            >
              <option value="">All sources</option>
              <option value="manual">Manual</option>
              {data.providers.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.label}
                </option>
              ))}
            </select>
            <Button disabled={busy}>Search</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                search("");
                change(blank);
              }}
            >
              Reset
            </Button>
          </form>
          <p>
            {filters.area && filters.area + " · "}
            {data.count} results
          </p>
          {data.rows.length === 0 && (
            <Card className="space-y-3 p-6">
              <h2 className="font-semibold">
                {data.total
                  ? "No communities match these filters"
                  : "No confirmed communities yet"}
              </h2>
              <p>
                Check RentCast for addresses to verify. Enter a community under
                Properties or upload an approved file under Providers.
              </p>
              <Link className={link} href="/dashboard/properties">
                Open Properties →
              </Link>
            </Card>
          )}
          {data.rows.map((x) => (
            <Card className="space-y-2 break-words p-4" key={x.id}>
              <div className="flex flex-wrap justify-between gap-2">
                <Link href={"/dashboard/properties/" + x.id} className={link}>
                  {x.name} ↗
                </Link>
                <b>
                  {x.stale ? "Stale · " : ""}
                  {x.completeness}% complete
                </b>
              </div>
              <p>
                {[x.address, x.city, x.zip, x.neighborhood]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p className="text-xs text-brand-slate">
                {x.providers.join(", ")} · Last check {date(x.checked)} · Last
                verified {date(x.verified)}
              </p>
              {!!x.missing.length && <p>Missing {x.missing.join(", ")}</p>}
              <div className="flex flex-wrap items-center gap-4">
                {x.phone && (
                  <a
                    className={link}
                    href={"tel:" + x.phone.replace(/[^0-9+]/g, "")}
                  >
                    Call {x.phone}
                  </a>
                )}
                <button
                  className={link}
                  onClick={() =>
                    detail?.id === x.id
                      ? inspect(undefined)
                      : run(async () =>
                          inspect({
                            id: x.id,
                            info: await post<Detail>({
                              action: "detail",
                              id: x.id,
                            }),
                          }),
                        )
                  }
                >
                  Facts & history
                </button>
              </div>
              {detail?.id === x.id && (
                <div className="space-y-2 bg-brand-gray-canvas p-3 text-xs">
                  <b>Imported fields</b>
                  {!detail.info.facts.length && (
                    <p>See the property for manually entered facts.</p>
                  )}
                  {detail.info.facts.map((f, i) => (
                    <p key={i}>
                      {f.scope} · {f.field} · {fmt(f.val)} — {f.provider} #
                      {f.external_id} · {f.confidence}% confidence ·{" "}
                      {date(f.observed)}
                    </p>
                  ))}
                  <b>Recent changes</b>
                  {detail.info.history.map((h, i) => (
                    <p key={i}>
                      {date(h.changed)} · {h.provider} · {h.scope} · {h.field} ·{" "}
                      {fmt(h.old_val)} → {fmt(h.new_val)}
                    </p>
                  ))}
                </div>
              )}
            </Card>
          ))}
          <div className="flex gap-3">
            {filters.offset > 0 && (
              <Button onClick={() => change({ offset: filters.offset - 30 })}>
                Previous
              </Button>
            )}
            {filters.offset + 30 < data.count && (
              <Button onClick={() => change({ offset: filters.offset + 30 })}>
                Next
              </Button>
            )}
          </div>
        </>
      )}
      {tab === "Review" && (
        <>
          <h2 className="font-semibold">
            Possible duplicates · {data.duplicates}
          </h2>
          {data.review.map((r) => (
            <Card className="space-y-3 p-4" key={r.id}>
              <b>
                {r.name} · {r.address}
              </b>
              <p>
                {r.provider} · {r.external_id}
              </p>
              {r.candidates.map((c) => (
                <div className="flex flex-wrap items-center gap-2" key={c.id}>
                  <Link className={link} href={"/dashboard/properties/" + c.id}>
                    {c.name} · {c.address}, {c.city}
                  </Link>
                  <Button size="sm" onClick={() => resolve(r.id, c.id)}>
                    Link here
                  </Button>
                </div>
              ))}
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => resolve(r.id, "separate")}
                >
                  Create separate
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => resolve(r.id, "reject")}
                >
                  Reject
                </Button>
              </div>
            </Card>
          ))}
          <h2 className="font-semibold">
            Conflicting fields · {data.conflict_count}
          </h2>
          <p>
            Verify changes with leasing before editing the property. Close each
            review once the saved value is correct.
          </p>
          {data.conflicts.map((c) => (
            <Card key={c.id} className="space-y-2 break-words p-4">
              <Link
                className={link}
                href={"/dashboard/properties/" + c.property_id}
              >
                {c.name} ↗
              </Link>
              <p>
                {c.scope} · {c.field}
              </p>
              <p>Saved at review time · {fmt(c.current_val)}</p>
              <p>
                {c.provider} suggests · {fmt(c.proposed)}
              </p>
              <Button size="sm" onClick={() => resolve(c.id)}>
                Keep saved value
              </Button>
            </Card>
          ))}
        </>
      )}
      {tab === "Providers" && (
        <>
          <Card className="p-4">
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const body = new FormData(form);
                void run(async () => {
                  const result = await post<Run>(body);
                  form.reset();
                  await reload({ ...filters, provider: "", offset: 0 });
                  show("Import log");
                  say(
                    result.accepted +
                      " linked · " +
                      result.held +
                      " held · " +
                      result.errors.length +
                      " errors",
                  );
                });
              }}
            >
              <h2 className="font-semibold">Import approved data</h2>
              <p>
                CSV or JSON array · Up to 250 rows and 1 MB. Use one row per
                layout or unit with the same community ID.
              </p>
              <p className="break-words text-xs">
                Direct fields include external_id, observed_at (ISO time with
                zone), property_name, address, city, state (TX) and postal_code.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className={input}
                  aria-label="Import provider"
                  name="provider"
                  required
                >
                  {enabled.map((p) => (
                    <option value={p.code} key={p.code}>
                      {p.label}
                      {p.display_ok && p.match_ok && p.kind === "community"
                        ? " · publish"
                        : " · private staging"}
                    </option>
                  ))}
                </select>
                <input
                  className="max-w-full"
                  type="file"
                  name="file"
                  accept=".csv,.json"
                  required
                />
              </div>
              <label className="block">
                <input type="checkbox" required name="permission" /> I have
                permission for this use. This file contains no credentials,
                renter details or test records.
              </label>
              <Button disabled={busy || !enabled.length}>Import file</Button>
            </form>
          </Card>
          <div className="grid gap-3 sm:grid-cols-2">
            {data.providers.map((p) => (
              <Card key={p.code} className="space-y-2 p-4">
                <div className="flex flex-wrap justify-between gap-1">
                  <b>{p.label}</b>
                  <span>
                    {p.code === "rentcast" && p.enabled
                      ? "Private staging"
                      : !p.enabled
                        ? "Blocked"
                        : p.scheduled
                          ? "Scheduled"
                          : "File only"}
                  </span>
                </div>
                <p>
                  {p.records} source rows · {p.communities} communities
                </p>
                <p>
                  Last run · {p.last_status ?? "None"} · Last success{" "}
                  {date(p.last_success)}
                </p>
                <p>
                  {p.allowance
                    ? p.used +
                      " attempts counted · " +
                      (p.enabled &&
                      (p.scheduled || p.code === "rentcast") &&
                      new Date(p.window_start).getTime() <= Date.now() &&
                      new Date(p.window_end).getTime() > Date.now()
                        ? Math.max(0, p.allowance - p.used)
                        : 0) +
                      " remaining · Ends " +
                      date(p.window_end)
                    : "API disabled · 0 calls allowed"}
                </p>
                <button
                  className={link}
                  onClick={() => {
                    change({ provider: p.code });
                    show("Import log");
                  }}
                >
                  View runs
                </button>
              </Card>
            ))}
          </div>
        </>
      )}
      {tab === "Import log" && (
        <>
          <div className="flex items-center gap-3">
            <h2 className="font-semibold">
              Latest 20 runs · {filters.provider || "All sources"}
            </h2>
            <button className={link} onClick={() => change({ provider: "" })}>
              Show all
            </button>
          </div>
          {!data.runs.length && <p>No runs recorded for this selection.</p>}
          {data.runs.map((r) => (
            <Card key={r.id} className="space-y-2 p-4">
              <b>
                {r.provider} · {date(r.started)} · {r.status}
              </b>
              <p>
                {r.accepted} linked · {r.held} held · {r.errors.length} errors
              </p>
              {r.errors.map((e) => (
                <p key={e.row}>
                  Row {e.row} · {e.message}
                </p>
              ))}
              {!!r.errors.length && (
                <button className={link} onClick={() => show("Providers")}>
                  Upload corrected rows
                </button>
              )}
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
