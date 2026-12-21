import { expect,it,afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import {getPgDatabase,resetPgDatabaseForTests,withTenantDb,withAnonDb} from "@/lib/db";
afterAll(resetPgDatabaseForTests);
it("keeps evidence private, append-only and separate from referral authority",async()=>{
 process.env.PAI_TEST_DB_URI="memory://";
 const db=await getPgDatabase(), user=randomUUID();
 await db.query("insert into auth.users(id,email,encrypted_password) values($1,'rates@example.invalid','x')",[user]);
 const property=(await db.query<{id:string}>("select id from public.properties limit 1")).rows[0].id;
 const add=(amount:string|null,verified=false,source="Recording",date="2026-01-02",field="Send %")=>withTenantDb(user,tx=>tx.query(
 "insert into public.rate_history(property_id,field,amount,verified,source,observed,evidence) values ($1,$2,$3,$4,$5,$6,'test') returning amount",
 [property,field,amount,verified,source,date]));
 expect((await add(null)).rows[0]).toEqual({amount:null});
 expect((await add("0",true,"Leasing call")).rows[0]).toEqual({amount:"0"});
 await add("Owner",true,"Partner agreement","2026-01-02","Payer");
 await expect(add("75",true)).rejects.toThrow();
 await expect(add(null,true,"Leasing call")).rejects.toThrow();
 await expect(add("-10")).rejects.toThrow();
 await expect(add("75",false,"Recording","2099-01-01")).rejects.toThrow();
 await expect(add("75",false,"Recording","2026-01-02","Payer")).rejects.toThrow();
 expect((await withTenantDb(randomUUID(),tx=>tx.query("select * from public.rate_history"))).rows).toHaveLength(0);
 await expect(withAnonDb(tx=>tx.query("select * from public.rate_history"))).rejects.toThrow();
 await expect(withTenantDb(user,tx=>tx.query("delete from public.rate_history"))).rejects.toThrow();
});
