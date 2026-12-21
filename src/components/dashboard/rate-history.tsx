"use client";
import React,{useState,useEffect} from "react";

type Entry={id:string, field:string, source:string, amount:string|null, observed:string, evidence:string, verified:boolean};
const fields=["Send %","Escort %","Flat fee $","Payer"];
const sources=["Recording","Other","Leasing call","Leasing email","Partner agreement"];
const control="block w-full rounded-lg border bg-white p-2 mt-1";
function value(row?:Entry){
 if(!row || row.amount===null) return "Unknown";
 if(row.field==="Payer") return row.amount;
 return row.field==="Flat fee $" ? "$"+row.amount : row.amount+"%";
}

export function RateHistory({id}:{id:string}){
 const url="/api/properties/"+id+"/rates";
 const [rows,setRows]=useState<Entry[]|null>(null);
 const [field,setField]=useState(fields[0]);
 const [source,setSource]=useState(sources[0]);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [revision,setRevision]=useState(0);
 const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Chicago"}).format(new Date());
 useEffect(()=>{
   let active=true;
   fetch(url,{cache:"no-store"}).then(async res=>{
     if(!res.ok) throw new Error();
     const data=await res.json();
     if(active)setRows(data);
   }).catch(()=>{if(active)setError("Could not load private history. Check your session and database migration.")});
   return ()=>{active=false};
 },[url,revision]);
 async function save(e:React.FormEvent<HTMLFormElement>){
   e.preventDefault();
   const form=e.currentTarget;
   const data=new FormData(form);
   setBusy(true);setError("");
   try{
     const res=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},
       body:JSON.stringify({...Object.fromEntries(data),verified:data.has("verified")})});
     if(!res.ok)throw new Error();
     form.reset();setField(fields[0]);setSource(sources[0]);
     setRows(null);setRevision(v=>v+1);
   }catch{setError("Save failed. Check the date and evidence. Only known values can be verified.")}
   finally{setBusy(false)}
 }
 return <section className="rounded-xl border bg-white p-4 text-xs space-y-3">
   <h2 className="font-semibold text-sm">Commission history · Private</h2>
   <p>Latest observations by date. A confirmed rate never grants referral approval.</p>
   {error && <p role="alert" className="text-red-700">{error}</p>}
   {!rows ? error ? <button onClick={()=>{setError("");setRevision(v=>v+1)}}>Retry</button> : "Loading…" :
   <>
   <div className="grid grid-cols-2 gap-2">{fields.map(f=>{
     const row=rows.find(r=>r.field===f);
     return <div key={f} className="rounded-lg bg-slate-50 p-3">
       {f}<strong className="block text-base">{value(row)}</strong>
       {row && <span className={row.verified?"text-emerald-800":"text-amber-800"}>{row.verified?"Verified":"Unverified"} · {row.observed.slice(0,10)}<br/>{row.source}</span>}
     </div>
   })}</div>
   <details><summary className="cursor-pointer text-blue-700 font-semibold">Add observation or correction</summary>
   <form onSubmit={save} className="mt-3 space-y-3">
     <label className="block">Field<select name="field" className={control} value={field} onChange={e=>setField(e.target.value)}>{fields.map(f=><option key={f}>{f}</option>)}</select></label>
     <label className="block">Value · leave blank if unknown
       {field==="Payer"?<select name="amount" className={control}><option value="">Unknown</option><option>Owner</option><option>Tenant</option></select>:
       <input key={field} type="number" min="0" max="9999999.99" step="0.01" name="amount" className={control}/>}</label>
     <label className="block">Observed on<input name="observed" type="date" required max={today} className={control}/></label>
     <label className="block">Source<select name="source" value={source} onChange={e=>setSource(e.target.value)} className={control}>{sources.map(s=><option key={s}>{s}</option>)}</select></label>
     <label className="block">Evidence and conditions<textarea className={control} required name="evidence" maxLength={500} placeholder="Recording name and timestamp, leasing contact or agreement terms"/></label>
     {sources.slice(2).includes(source)&&<label key={field+source} className="block"><input type="checkbox" name="verified"/> I confirmed this value directly with leasing or in the agreement.</label>}
     <button disabled={busy} className="rounded-lg bg-blue-700 px-3 py-2 text-white">{busy?"Saving…":"Save observation"}</button>
   </form></details>
   <details><summary className="cursor-pointer">View evidence ({rows.length})</summary>
   {rows.map(r=><div key={r.id} className="border-t py-2 break-words"><b>{r.field} · {value(r)}</b> · {r.verified?"Verified":"Unverified"}<br/>{r.observed.slice(0,10)} · {r.source}<p>{r.evidence}</p></div>)}</details>
   </>}
 </section>
}
