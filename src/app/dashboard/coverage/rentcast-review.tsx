"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Link from "next/link";
const sources = {
  housingfeed: "HousingFeed · Dec 2026",
  portfolio: "HUD portfolio · Dec 2026",
  lihtc: "HUD tax credit projects · through 2024",
  permit: "Dallas multifamily permits",
  city: "Dallas GIS · 2026",
  outreach: "Dallas outreach sheet · Dec 2026",
};
type Site = {
  leads: { source: keyof typeof sources; name: string | null; records: number }[];
  identity_status: string;
  site: string;
  street: string;
  zip: string;
  city: string;
  n: number;
  pending: number;
  low: number | null;
  high: number | null;
  seen: string;
  matches: { id: string; name: string }[];
};
type Report = {
  listings: number;
  sites: number;
  named: number;
  unlocated: number;
  pending: number;
  cities: { city: string; n: number }[];
  count: number;
  rows: Site[];
};
type Unit = {
  price: number | null;
  unit_label: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  observed: string;
};
const money = (v: number | null) =>
  v == null ? "Unpriced" : "$" + v.toLocaleString("en-US");
const date = (s: string) =>
  new Date(s).toLocaleDateString("en-US", { timeZone: "America/Chicago" });
const input =
  "min-w-0 max-w-full rounded-lg border border-input bg-white px-3 py-2";
async function query<T>(params: object): Promise<T> {
  const res = await fetch("/api/intake", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "rentcast", query: params }),
  });
  if (!res.ok) throw Error();
  return res.json();
}
export default function RentCastReview({
  onLink,
}: {
  onLink: () => Promise<void>;
}) {
  const [data, set] = useState<Report>(),
    [search, type] = useState(""),
    [filter, change] = useState({
      city: "",
      identity: "",
      housingfeed: false,
      pending: "",
      search: "",
      offset: 0,
    });
  const [detail, open] = useState<{
      site: string;
      offset: number;
      rows: Unit[];
    }>(),
    [busy, lock] = useState(false),
    [failed, fail] = useState(false);
  useEffect(() => {
    let live = true;
    lock(true);
    fail(false);
    open(undefined);
    query<Report>({ ...filter, action: "sites" })
      .then((r) => {
        if (live) set(r);
      })
      .catch(() => {
        if (live) fail(true);
      })
      .finally(() => {
        if (live) lock(false);
      });
    return () => {
      live = false;
    };
  }, [filter]);
  async function details(site: string, offset: number) {
    lock(true);
    fail(false);
    try {
      open({
        site,
        offset,
        rows: await query<Unit[]>({ action: "units", site, offset }),
      });
    } catch {
      fail(true);
    } finally {
      lock(false);
    }
  }
  async function link(x: Site, m: { id: string; name: string }) {
    if (
      !confirm(
        "Have you verified that all pending listings at " +
          x.street +
          " belong to " +
          m.name +
          "? This links their sources without publishing listing data.",
      )
    )
      return;
    lock(true);
    fail(false);
    try {
      await query({ action: "link", site: x.site, property: m.id });
      await onLink();
      change({ ...filter, offset: 0 });
    } catch {
      fail(true);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        <h2 className="text-lg font-semibold">
          Dallas–Fort Worth rental listings
        </h2>
        <p>
          Private RentCast snapshots. Several listings can share one address.
          Confirm the community name and current availability with leasing
          before quoting rent.
        </p>
        {data && (
          <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-4">
            {[
              ["Unique listings", data.listings],
              ["Street addresses", data.sites],
              ["Pending review", data.pending],
              ["Possible names", data.named],
            ].map(([label, n]) => (
              <div className="rounded-lg bg-brand-gray-canvas p-3" key={label}>
                <span className="block text-xs text-brand-slate">{label}</span>
                <b className="text-xl">{n.toLocaleString("en-US")}</b>
              </div>
            ))}
          </div>
        )}
      </Card>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          change({ ...filter, offset: 0, search });
        }}
      >
        <input
          aria-label="Name, address or ZIP"
          className={input + " grow"}
          placeholder="Name, address or ZIP"
          value={search}
          maxLength={100}
          onChange={(e) => type(e.target.value)}
        />
        <select
          className={input}
          aria-label="City"
          value={filter.city}
          onChange={(e) =>
            change({ ...filter, city: e.target.value, offset: 0 })
          }
        >
          <option value="">All cities</option>
          {data?.cities.map((c) => (
            <option key={c.city} value={c.city}>
              {c.city} ({c.n})
            </option>
          ))}
        </select>
        <select
          className={input}
          aria-label="Community evidence"
          value={filter.identity}
          onChange={(e) => change({ ...filter, identity: e.target.value, offset: 0 })}
        >
          <option value="">All addresses</option>
          <option value="candidate">One possible name</option>
          <option value="conflict">Multiple names</option>
          <option value="permit">Permit only</option>
          <option value="missing">No supporting record</option>
        </select>
        <label>
          <input type="checkbox" checked={filter.housingfeed}
            onChange={e => change({...filter, housingfeed:e.target.checked, offset:0})} /> HousingFeed names
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!filter.pending}
            onChange={(e) =>
              change({
                ...filter,
                pending: e.target.checked ? "yes" : "",
                offset: 0,
              })
            }
          />{" "}
          Pending only
        </label>
        <Button disabled={busy}>Search</Button>
      </form>
      <p role="status">
        {failed
          ? "Could not complete the review. Refresh and try again."
          : busy
            ? "Loading…"
            : (data?.count ?? 0) + " matching addresses"}
      </p>
      {data?.rows.map((x) => (
        <Card key={x.site} className="space-y-2 p-4">
          <div className="flex flex-wrap justify-between gap-2">
            <b>
              {x.street}, {x.city} {x.zip}
            </b>
            <b>
              {money(x.low)}
              {x.high !== x.low ? " – " + money(x.high) : ""}
            </b>
          </div>
          {x.leads?.length > 0 && (
            <div className="rounded-lg bg-brand-gray-canvas p-3 text-sm">
              <b>{x.identity_status === "conflict" ? "Multiple names · verify before linking" :
                x.identity_status === "permit" ? "Permit history only · name unknown" :
                "Possible community · verify with leasing"}</b>
              {x.leads.map((l, i) => (
                <p key={i}>{l.name && <span>{l.name} · </span>}{sources[l.source]} ({l.records})</p>
              ))}
            </div>
          )}
          <p className="text-xs text-brand-slate">
            {x.n} {x.n === 1 ? "listing" : "listings"} · Last seen{" "}
            {date(x.seen)} · {x.pending ? x.pending + " pending" : "Linked"}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              disabled={busy}
              size="sm"
              variant="outline"
              onClick={() =>
                detail?.site === x.site ? open(undefined) : details(x.site, 0)
              }
            >
              {detail?.site === x.site ? "Hide" : "View listings"}
            </Button>
            {x.matches.length === 0 ? (
              <Link
                className="text-brand-blue-hover"
                href="/dashboard/properties"
              >
                Add verified community →
              </Link>
            ) : (
              x.matches.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center gap-2">
                  <Link
                    href={"/dashboard/properties/" + m.id}
                    className="text-brand-blue-hover"
                  >
                    {m.name} ↗
                  </Link>
                  {x.pending > 0 && (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => link(x, m)}
                    >
                      Confirm link
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
          {detail?.site === x.site && (
            <div className="divide-y rounded-lg bg-brand-gray-canvas px-3 text-xs">
              {detail.rows.map((u, i) => (
                <div className="flex flex-wrap gap-3 py-2" key={i}>
                  <b>{money(u.price)}</b>
                  <span>
                    {u.beds === 0 ? "Studio" : (u.beds ?? "—") + " bed"} ·{" "}
                    {u.baths ?? "—"} bath · {u.sqft ?? "—"} sq ft
                  </span>
                  <span>{u.unit_label || "Unit unknown"}</span>
                  <span>{date(u.observed)}</span>
                </div>
              ))}
              {detail.offset > 0 && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => details(x.site, detail.offset - 50)}
                >
                  Previous listings
                </Button>
              )}
              {detail.offset + 50 < x.n && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => details(x.site, detail.offset + 50)}
                >
                  Next listings
                </Button>
              )}
            </div>
          )}
        </Card>
      ))}
      <div className="flex gap-2">
        {filter.offset > 0 && (
          <Button
            disabled={busy}
            onClick={() => change({ ...filter, offset: filter.offset - 25 })}
          >
            Previous
          </Button>
        )}
        {data && filter.offset + 25 < data.count && (
          <Button
            disabled={busy}
            onClick={() => change({ ...filter, offset: filter.offset + 25 })}
          >
            Next addresses
          </Button>
        )}
      </div>
    </div>
  );
}
