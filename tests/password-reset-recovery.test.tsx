import { afterEach, beforeEach, expect, it, vi } from "vitest";
const harness = vi.hoisted(() => ({ values: [] as any[], index: 0, effect: null as null | (() => any), auth: { onAuthStateChange: vi.fn(), exchangeCodeForSession: vi.fn(), setSession: vi.fn(), updateUser: vi.fn(), signOut: vi.fn() }, listener: null as any }));
vi.mock("react", async original => {
  const actual = await original<typeof import("react")>();
  return { ...actual,
    useState: (initial: any) => { const i=harness.index++; if (!(i in harness.values)) harness.values[i]=initial; return [harness.values[i], (v:any) => { harness.values[i]=v; }]; },
    useRef: (initial:any) => { const i=harness.index++; return harness.values[i] ??= { current:initial }; },
    useMemo: (fn:()=>any) => { const i=harness.index++; return harness.values[i] ??= fn(); },
    useEffect: (fn:()=>any) => { harness.effect=fn; },
  };
});
vi.mock("@supabase/ssr", () => ({ createBrowserClient: () => ({ auth:harness.auth }) }));
import Page from "@/app/reset-password/page";
function render() { harness.index=0; return Page(); }
function find(element:any, predicate:(e:any)=>boolean): any {
  if (!element || typeof element!=="object") return;
  if (predicate(element)) return element;
  for (const child of [element.props?.children].flat(Infinity)) { const hit=find(child,predicate); if(hit) return hit; }
}
async function initialize(url:string) {
  vi.stubGlobal("window", { location:{href:url},history:{replaceState:vi.fn()} });
  render(); harness.effect!();
  await new Promise(resolve => setTimeout(resolve,0));
  return render();
}
beforeEach(() => {
  harness.values=[]; harness.index=0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL","https://cloud.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY","test-key");
  harness.auth.onAuthStateChange.mockImplementation(listener => { harness.listener=listener; return {data:{subscription:{unsubscribe:vi.fn()}}}; });
  harness.auth.exchangeCodeForSession.mockResolvedValue({data:{session:{user:{id:"user"}}},error:null});
  harness.auth.setSession.mockResolvedValue({data:{session:{user:{id:"user"}}},error:null});
  harness.auth.updateUser.mockResolvedValue({error:null});
  harness.auth.signOut.mockResolvedValue({error:null});
});
afterEach(() => {vi.unstubAllGlobals();vi.unstubAllEnvs();vi.clearAllMocks();});
it("exchanges a PKCE code and updates the password through Supabase", async () => {
  let tree=await initialize("https://app.invalid/reset-password?code=sample");
  expect(harness.auth.exchangeCodeForSession).toHaveBeenCalledWith("sample");
  expect(window.history.replaceState).toHaveBeenCalledWith(null,"","/reset-password");
  find(tree,e=>e.props?.id==="password").props.onChange({target:{value:"NewPassword123!"}});
  find(tree,e=>e.props?.id==="confirmation").props.onChange({target:{value:"NewPassword123!"}});
  tree=render();
  await find(tree,e=>e.type==="form").props.onSubmit({preventDefault:vi.fn()});
  expect(harness.auth.updateUser).toHaveBeenCalledWith({password:"NewPassword123!"});
  expect(harness.auth.signOut).toHaveBeenCalled();
});
it("handles recovery-session fragments and PASSWORD_RECOVERY", async () => {
  let tree=await initialize("https://app.invalid/reset-password#type=recovery&access_token=access&refresh_token=refresh");
  expect(harness.auth.setSession).toHaveBeenCalledWith({access_token:"access",refresh_token:"refresh"});
  expect(find(tree,e=>e.props?.id==="password").props.disabled).toBe(false);
  harness.listener("PASSWORD_RECOVERY",{user:{id:"user"}});
  tree=render(); expect(find(tree,e=>e.props?.id==="password").props.disabled).toBe(false);
});
it("does not enable password changes for a bare page or failed exchange", async () => {
  let tree=await initialize("https://app.invalid/reset-password");
  expect(find(tree,e=>e.props?.id==="password").props.disabled).toBe(true);
  harness.values=[];
  harness.auth.exchangeCodeForSession.mockResolvedValue({data:{session:null},error:{message:"expired"}});
  tree=await initialize("https://app.invalid/reset-password?code=expired");
  expect(find(tree,e=>e.props?.id==="password").props.disabled).toBe(true);
});

it("enables the form when a PASSWORD_RECOVERY event arrives", async () => {
  let tree=await initialize("https://app.invalid/reset-password");
  expect(find(tree,e=>e.props?.id==="password").props.disabled).toBe(true);
  harness.listener("PASSWORD_RECOVERY",{user:{id:"user"}});
  tree=render();
  expect(find(tree,e=>e.props?.id==="password").props.disabled).toBe(false);
});
it("submits a local fragment token to the reset endpoint without putting it in the request URL", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  const api=vi.fn().mockResolvedValue(Response.json({ok:true}));
  vi.stubGlobal("fetch",api);
  let tree=await initialize("https://app.invalid/reset-password#token="+"a".repeat(64));
  find(tree,e=>e.props?.id==="password").props.onChange({target:{value:"LocalPassword123!"}});
  find(tree,e=>e.props?.id==="confirmation").props.onChange({target:{value:"LocalPassword123!"}});
  tree=render();
  await find(tree,e=>e.type==="form").props.onSubmit({preventDefault:vi.fn()});
  expect(api.mock.calls[0][0]).toBe("/api/auth/reset-password");
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({token:"a".repeat(64),password:"LocalPassword123!"});
});
