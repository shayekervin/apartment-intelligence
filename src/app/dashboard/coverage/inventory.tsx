"use client";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
type Entry = {
  name: string;
  street: string;
  city: string;
  zip: string;
  site_key: string;
  classification: string;
  plans: number;
  layouts: string[] | null;
  until_at: string | null;
  last_check: string | null;
};
const field =
  "w-full rounded-lg border border-input bg-white px-3 py-2 text-sm";
async function api(query: object) {
  const r = await fetch("/api/intake", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "inventory", query }),
  });
  if (!r.ok) throw Error();
  return r.json();
}
const date = (s: string) =>
  new Date(s).toLocaleDateString("en-US", { timeZone: "America/Chicago" });
export default function Inventory({
  changed,
}: {
  changed: () => Promise<void>;
}) {
  const [count, setCount] = useState(1);
  const [list, set] = useState<Entry[]>([]),
    [search, query] = useState(""),
    [selected, open] = useState(""),
    [notice, say] = useState("Loading…"),
    [busy, lock] = useState(false),
    [filter, show] = useState("");
  useEffect(() => {
    let live = true;
    api({ op: "list" })
      .then((data) => {
        if (live) {
          set(data);
          say("");
        }
      })
      .catch(() => {
        if (live) say("Unable to load inventory. Refresh to retry.");
      });
    return () => {
      live = false;
    };
  }, []);
  async function save(q: object) {
    lock(true);
    try {
      await api(q);
    } catch {
      say(
        "Could not save. Check authorization dates, layout and existing property details.",
      );
      lock(false);
      return;
    }
    open("");
    try {
      set(await api({ op: "list" }));
      await changed();
      say("Saved.");
    } catch {
      say("Saved. Reload to see new totals.");
    }
    lock(false);
  }
  const rows = list.filter(
    (x) =>
      (!filter || (filter === "active" ? x.plans > 0 : !x.plans)) &&
      [x.name, x.street, x.city, x.zip]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
  );
  return (
    <section className="space-y-3">
      <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">Verified matching inventory</h2>
        <p>
          {list.filter((x) => x.plans).length} of {list.length} reviewed
          communities · {list.reduce((n, x) => n + x.plans, 0)} eligible plans
        </p>
        <p className="text-sm text-brand-slate">
          Confirm available plans with leasing. Matches stop after seven days or
          when authorization ends, whichever comes first.
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            className={field + " sm:max-w-sm"}
            placeholder="Community, city or ZIP"
            aria-label="Search inventory"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
          <select
            aria-label="Matching status"
            className={field + " sm:max-w-xs"}
            value={filter}
            onChange={(e) => show(e.target.value)}
          >
            <option value="">All communities</option>
            <option value="active">Eligible for matching</option>
            <option value="pending">Needs verification</option>
          </select>
        </div>
      </Card>
      <p role="status">{busy ? "Saving…" : notice}</p>
      {rows.map((x) => {
        const partner = x.classification === "verified_leasing_partner";
        return (
          <Card className="space-y-3 p-4" key={x.site_key}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold">{x.name}</h3>
                <p className="text-sm text-brand-slate">
                  {x.street}, {x.city}, TX {x.zip}
                </p>
              </div>
              <Button
                disabled={busy}
                size="sm"
                variant="outline"
                onClick={() => {
                  setCount(1);
                  open(selected === x.site_key ? "" : x.site_key);
                  say("");
                }}
              >
                {selected === x.site_key ? "Close" : "Review"}
              </Button>
            </div>
            <p className="text-sm">
              {partner
                ? "Authorized through " + date(x.until_at!)
                : "Authorization required"}{" "}
              · {x.plans} eligible plans{" "}
              {x.last_check && "· Last check " + date(x.last_check)}
            </p>
            {selected === x.site_key && (
              <form
                className="space-y-3 border-t pt-3 text-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  if (
                    !confirm(
                      "Save this confirmed plan to the shared catalog and allow renter matches?",
                    )
                  )
                    return;
                  const offers = Array.from({length:count},(_,i)=>{
                    const get = (key:string) => String(d.get(key+i) || "").trim();
                    return {unit:get("unit") || null, ready:get("ready") || null,
                      months:get("months") ? Number(get("months")) : null,
                      rent:Number(get("rent")), fees:get("fees") ? Number(get("fees")) : null};
                  });
                  save({
                    op: "verify",
                    site: x.site_key,
                    name: x.name,
                    street: x.street,
                    reference: d.get("reference") || undefined,
                    expiry: d.get("expiry")
                      ? new Date(String(d.get("expiry"))).toISOString()
                      : undefined,
                    layout: d.get("layout"),
                    beds: Number(d.get("beds")),
                    baths: Number(d.get("baths")),
                    rent: Math.min(...offers.map(o=>o.rent)), offers, methods:d.getAll("methods"),
                    confirmed: d.has("confirmed"),
                  });
                }}
              >
                {!partner && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label>
                      Private authorization reference
                      <input
                        name="reference"
                        className={field}
                        placeholder="Agreement ID or written approval reference"
                        minLength={12}
                        maxLength={500}
                        required
                      />
                    </label>
                    <label>
                      Authorization ends (your local time)
                      <input
                        className={field}
                        type="datetime-local"
                        name="expiry"
                        required
                      />
                    </label>
                  </div>
                )}
                {x.layouts && (
                  <p>
                    Previously checked layouts · {x.layouts.join(", ")}. Use the
                    same name to renew.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <label>
                    Plan name
                    <input
                      name="layout"
                      className={field}
                      required
                      maxLength={120}
                    />
                  </label>
                  <label>
                    Bedrooms
                    <input
                      type="number"
                      name="beds"
                      min="0"
                      max="10"
                      required
                      className={field}
                    />
                  </label>
                  <label>
                    Bathrooms
                    <input
                      type="number"
                      name="baths"
                      min="0.5"
                      max="10"
                      step="0.5"
                      required
                      className={field}
                    />
                  </label>
                </div>
                <p>Replace this layout’s previous quotes. Leave unknown fees blank. Enter 0 only when confirmed.</p>
                {Array.from({length:count},(_,i)=><fieldset key={i} className="grid gap-2 sm:grid-cols-5">
                  <legend>Offer {i+1}</legend>
                  <label>Unit<input name={"unit"+i} maxLength={40} className={field}/></label>
                  <label>Rent ($)<input required type="number" min="1" max="50000" name={"rent"+i} className={field}/></label>
                  <label>Required fees ($/mo)<input type="number" step=".01" min="0" max="50000" name={"fees"+i} className={field}/></label>
                  <label>Lease months<input type="number" min="1" max="120" name={"months"+i} className={field}/></label>
                  <label>Ready date<input type="date" name={"ready"+i} className={field}/></label>
                </fieldset>)}
                <Button type="button" disabled={count>=50} onClick={()=>setCount(count+1)}>Add offer</Button>
                {count>1 && <Button type="button" variant="outline" onClick={()=>setCount(count-1)}>Remove last</Button>}
                <fieldset className="space-x-3">
                  <legend>Confirmed community referral methods · replaces previous permissions. Leave both off to block referrals.</legend>
                  <label><input type="checkbox" name="methods" value="SEND"/> Send</label>
                  <label><input type="checkbox" name="methods" value="ESCORT"/> Escort</label>
                </fieldset>
                <label className="block">
                  <input required type="checkbox" name="confirmed" /> I verified
                  the community’s authorization to offer this plan and confirmed
                  its current rent and availability with leasing today.
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy}>Confirm plan</Button>
                  {partner && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            "Revoke authorization and stop all new matches here?",
                          )
                        )
                          save({ op: "revoke", site: x.site_key });
                      }}
                    >
                      Revoke authorization
                    </Button>
                  )}
                </div>
              </form>
            )}
          </Card>
        );
      })}
    </section>
  );
}
