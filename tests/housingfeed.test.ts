import {expect,it,vi} from "vitest";
import {compare,digest,site} from "@/lib/intake/housingfeed-test";
const row = {city:"Dallas",address:"120 North Test Street #2, Dallas, TX",state:"TX",zip:"75201",beds:0};
const status = {listing_count:2,listing_pages:1,page_size:500,version:"sample"};
it("compares addresses privately, counts zero values and groups units",async()=>{
  const api=vi.fn().mockResolvedValueOnce(Response.json(status))
    .mockResolvedValueOnce(Response.json({page:1,pages:1,listings:[row,{...row,address:"120 N Test St Apt 3"}]}));
  const result=await compare("fake-key","salt",{[digest("salt75201:120ntestst")]:0},api);
  expect(result).toMatchObject({matched:1,overlap:2,previouslyUnsupported:1,populated:{beds:2}});
  expect(JSON.stringify(result)).not.toMatch(/Test Street|fake-key|75201/);
  expect(site({...row,state:"CA"})).toBeNull();
  expect(site({...row,zip:null})).toBeNull();
  expect(api).toHaveBeenCalledTimes(2);
});
it("stops on oversize trials and errors without retry or error body",async()=>{
  const api=vi.fn().mockResolvedValueOnce(Response.json({...status,listing_count:2001}))
    .mockResolvedValueOnce(new Response("private",{status:429}));
  expect(await compare("test","salt",{},api)).toEqual({status:[200],stop:"scope"});
  expect(await compare("test","salt",{},api)).toEqual({status:[429],stop:"request"});
  expect(api).toHaveBeenCalledTimes(2);
});
it("only passes projected identities after every page succeeds",async()=>{
  const api=vi.fn().mockResolvedValueOnce(Response.json(status))
    .mockResolvedValueOnce(Response.json({page:1,pages:1,listings:[
      {...row,property_name:"Synthetic Court",rent_min:1234,description:"private"},
      {...row,property_name:"120 North Test Street"}]}));
  const save=vi.fn().mockResolvedValue(1);
  const result=await compare("fake","salt",{},api,save);
  expect(save).toHaveBeenCalledWith([{name:"Synthetic Court",street:"120 North Test Street",city:"Dallas",zip:"75201"}]);
  expect(result.saved).toBe(1);
  expect(JSON.stringify(result)).not.toContain("Synthetic Court");
});
