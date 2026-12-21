import { getCurrentAgentSession } from "@/lib/auth/service";
import { withTenantDb } from "@/lib/db";
import { createSupabaseServerClient, isSupabaseServerConfigured } from "@/lib/supabase/server";
import { z } from "zod";

const schema = z.object({
  field: z.string(), amount: z.string().trim().transform(v => v || null),
  source: z.string(), observed: z.string().date(), evidence: z.string().trim().min(1).max(500),
  verified: z.boolean()
});

async function history(request: Request, context: { params: Promise<{id:string}> }) {
  const session = await getCurrentAgentSession();
  if (!session) return Response.json({}, {status:401});
  const { id } = await context.params;
  try {
    const input = request.method === "POST" ? schema.parse(await request.json()) : null;
    if (isSupabaseServerConfigured()) {
      const db = await createSupabaseServerClient();
      if (!db) throw new Error();
      const table = db.from("rate_history");
      const result = input
        ? await table.insert({...input,property_id:id}).select().single()
        : await table.select().eq("property_id",id).eq("agent",session.authUserId)
          .order("observed",{ascending:false}).order("created_at",{ascending:false});
      if (result.error) throw result.error;
      return Response.json(result.data);
    }
    const data = await withTenantDb(session.authUserId, async tx => input
      ? (await tx.query("insert into public.rate_history(property_id,field,amount,source,evidence,observed,verified) values ($1,$2,$3,$4,$5,$6,$7) returning *",
        [id,input.field,input.amount,input.source,input.evidence,input.observed,input.verified])).rows[0]
      : (await tx.query("select * from public.rate_history where property_id=$1 order by observed desc,created_at desc",[id])).rows);
    return Response.json(data);
  } catch {
    return Response.json({error:"Rate history unavailable or invalid observation."},{status:400});
  }
}
export { history as GET, history as POST };
