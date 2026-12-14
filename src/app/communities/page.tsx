import Link from "next/link";
import { Building2 } from "lucide-react";
import { PublicSiteShell } from "@/components/public/site-shell";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { withAnonDb } from "@/lib/db";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "DFW apartment communities | Apartment Intelligence",
  robots: { index: false, follow: false },
};

type Directory = {
  total: number;
  rows: { name: string; street: string; city: string; zip: string; classification: "directory_listed" | "verified_leasing_partner"; source: "housingfeed" | "independent" }[];
};

async function directory(q: string, page: number): Promise<Directory | null> {
  try {
    const db = await createSupabaseServerClient();
    if (db) {
      const {data, error} = await db.rpc("apartment_directory", {
        search_text: q, page_no: page,
      });
      return error ? null : data;
    }
    return await withAnonDb(async tx =>
      (await tx.query<{result: Directory}>(
        "select public.apartment_directory($1, $2) result", [q, page],
      )).rows[0].result
    );
  } catch {
    return null;
  }
}

export default async function Communities({searchParams}: {
  searchParams: Promise<{q?: string; page?: string}>;
}) {
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.slice(0,80).trim() : "";
  const page = Math.max(1,Math.min(10000,Math.floor(Number(params.page)) || 1));
  const data = await directory(q,page);
  const href = (n: number) => "/communities?" + new URLSearchParams({q,page:String(n)});
  return (
    <PublicSiteShell>
      <section className="mx-auto max-w-6xl space-y-6 px-4 py-12 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">DFW apartment communities</h1>
        <p className="text-brand-slate">
          Apartment Intelligence is an independent apartment discovery platform. Inclusion in our directory does not imply affiliation, endorsement or a leasing partnership with any listed community.
        </p>
        <p className="text-sm text-brand-slate">
          Directory listings show property facts, not units offered for lease or confirmed availability. Confirm details with the community before visiting.
        </p>
        <form action="/communities" className="flex flex-wrap items-center gap-3">
          <input type="search" name="q" defaultValue={q} maxLength={80}
            className="min-w-0 grow rounded-lg border border-input bg-white px-4 py-2"
            aria-label="Community, street, city or ZIP" placeholder="Community, street, city or ZIP" />
          <Button type="submit">Search</Button>
          {q && <Link href="/communities" className="underline">Clear</Link>}
        </form>
        <p role="status" className="text-sm text-brand-slate">
          {!data ? "Directory temporarily unavailable." : !data.rows.length ?
            "No communities found. Try a different city or ZIP." :
            `${data.total} results · Page ${page} of ${Math.ceil(data.total/18)}`}
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data?.rows.map(x => (
            <Card key={x.source+":"+x.zip+":"+x.street+":"+x.name} className="space-y-2 break-words p-5">
              <Building2 aria-hidden className="h-5 w-5 text-brand-blue" />
              <h2 className="text-lg font-semibold">{x.name}</h2>
              <p className="text-xs font-semibold text-brand-blue">{x.classification === "verified_leasing_partner" ? "Verified Leasing Partner" : "Directory Listed"}</p>
              <p className="text-sm text-brand-slate">{x.street}<br />{x.city}, TX {x.zip}</p>
              <p className="text-xs text-brand-slate">{x.source === "housingfeed" ? <a className="underline" href="https://housingfeed.com/">Source: HousingFeed</a> : "Source: Independently verified property information"}</p>
            </Card>
          ))}
        </div>
        <nav aria-label="Directory pages" className="flex gap-6 font-medium text-brand-blue-hover">
          {page > 1 && <Link href={href(page-1)}>← Previous</Link>}
          {data && data.total > page*18 && <Link href={href(page+1)}>Next →</Link>}
        </nav>
      </section>
    </PublicSiteShell>
  );
}
