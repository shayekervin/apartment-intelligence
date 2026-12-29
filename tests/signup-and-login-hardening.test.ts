import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import { authenticateAgent, registerAgentAccount } from "@/lib/auth/service";
const mock = vi.hoisted(() => ({ cloud: false, client: null as any, cookie: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ isSupabaseServerConfigured: () => mock.cloud, createSupabaseServerClient: async () => mock.client }));
vi.mock("@/lib/auth/session", () => ({ setLocalSessionCookie: mock.cookie, clearLocalSessionCookie: vi.fn(), readLocalSessionClaims: vi.fn() }));
const input = (email: string, agentSlug = "hardening-agent") => ({email, agentSlug, fullName:"New Locator", businessName:"New Business", phone:"2145550100", password:"Password123!"});
beforeAll(async () => {
  process.env.PAI_TEST_DB_URI="memory://";
  await resetPgDatabaseForTests();
  const db=await getPgDatabase();
  // Sequences survive rollback, allowing a real SQL unique violation on only
  // the first two attempts. The trigger also verifies profile writes keep RLS identity.
  await db.exec(`create sequence public.signup_attempts;
    grant usage on sequence public.signup_attempts to authenticated;
    create function public.signup_test_fault() returns trigger language plpgsql as $$
    begin
      if current_user <> 'authenticated' or auth.uid() <> new.auth_user_id then
        raise exception 'Profile insertion lost tenant identity';
      end if;
      if new.email='failure@hardening.test' then raise exception 'Injected profile failure'; end if;
      if new.email in ('retry@hardening.test','exhaust@hardening.test') then
        if nextval('public.signup_attempts') <= 2 or new.email='exhaust@hardening.test' then
          raise exception 'Injected slug collision' using errcode='23505', constraint='profiles_agent_slug_key';
        end if;
      end if;
      return new;
    end $$;
    create trigger signup_test_fault before insert on public.profiles for each row execute function public.signup_test_fault();`);
});
afterAll(resetPgDatabaseForTests);
afterEach(() => {mock.cloud=false;vi.restoreAllMocks();vi.clearAllMocks();});
async function counts(email:string) {
  return (await (await getPgDatabase()).query<{users:number;profiles:number}>(`select
    (select count(*)::int from auth.users where email=$1) users,
    (select count(*)::int from public.profiles where email=$1) profiles`,[email])).rows[0];
}
it("unconfirmed Supabase signup with a taken slug returns only the submitted identity", async () => {
  mock.cloud=true;
  const rpc=vi.fn().mockResolvedValue({data:[{id:"other-id",full_name:"Other Locator",phone:"other-phone",business_name:"Other Business",bio:"Other bio",agent_slug:"taken"}]});
  const from=vi.fn();
  mock.client={auth:{signUp:vi.fn().mockResolvedValue({data:{user:{id:"new-user"},session:null},error:null})},rpc,from};
  const result=await registerAgentAccount(input("new@hardening.test","taken"));
  expect(result.profile).toMatchObject({id:"new-user",auth_user_id:"new-user",full_name:"New Locator",phone:"2145550100",business_name:"New Business",bio:null,agent_slug:"taken"});
  expect(result.requiresEmailConfirmation).toBe(true);
  expect(rpc).not.toHaveBeenCalled();expect(from).not.toHaveBeenCalled();
});
it("a profile insertion failure rolls back the auth user and never sets a cookie", async () => {
  await expect(registerAgentAccount(input("failure@hardening.test"))).rejects.toThrow("Injected profile failure");
  expect(await counts("failure@hardening.test")).toEqual({users:0,profiles:0});
  expect(mock.cookie).not.toHaveBeenCalled();
});
it("a taken slug gets a new slug and successful signup/login retain the same identity", async () => {
  const first=await registerAgentAccount(input("first@hardening.test"));
  const second=await registerAgentAccount(input("second@hardening.test"));
  expect(first.profile.agent_slug).toBe("hardening-agent");
  expect(second.profile.agent_slug).toBe("hardening-agent-2");
  const loggedIn=await authenticateAgent(" SECOND@hardening.test ","Password123!");
  expect(loggedIn).toEqual({authUserId:second.authUserId,profile:second.profile});
  expect(mock.cookie).toHaveBeenLastCalledWith({sub:second.authUserId,email:"second@hardening.test",role:"authenticated"});
});
it("retries the entire transaction on a real slug unique violation", async () => {
  await (await getPgDatabase()).exec("alter sequence public.signup_attempts restart with 1");
  const result=await registerAgentAccount(input("retry@hardening.test","retry-slug"));
  expect(result.profile.email).toBe("retry@hardening.test");
  expect(await counts("retry@hardening.test")).toEqual({users:1,profiles:1});
  expect((await (await getPgDatabase()).query<{last_value:number}>("select last_value from public.signup_attempts")).rows[0].last_value).toBe(3);
  expect(mock.cookie).toHaveBeenCalledTimes(1);
});
it("exhausted slug retries leave neither an auth user nor a profile", async () => {
  await (await getPgDatabase()).exec("alter sequence public.signup_attempts restart with 1");
  await expect(registerAgentAccount(input("exhaust@hardening.test"))).rejects.toThrow();
  expect(await counts("exhaust@hardening.test")).toEqual({users:0,profiles:0});
  expect((await (await getPgDatabase()).query<{last_value:number}>("select last_value from public.signup_attempts")).rows[0].last_value).toBe(3);
  expect(mock.cookie).not.toHaveBeenCalled();
});
it("unknown email still performs one real cost-10 bcrypt comparison", async () => {
  const compare=vi.spyOn(bcrypt,"compare");
  await expect(authenticateAgent("unknown@hardening.test","Password123!")).rejects.toThrow("Invalid email or password.");
  expect(compare).toHaveBeenCalledTimes(1);
  expect(compare.mock.calls[0][0]).toBe("Password123!");
  expect(bcrypt.getRounds(compare.mock.calls[0][1] as string)).toBe(10);
  expect(mock.cookie).not.toHaveBeenCalled();
});
it("duplicate email remains a clean failure without extra rows", async () => {
  await registerAgentAccount(input("duplicate@hardening.test"));
  await expect(registerAgentAccount(input("duplicate@hardening.test"))).rejects.toThrow("already exists");
  expect(await counts("duplicate@hardening.test")).toEqual({users:1,profiles:1});
});
