import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { getPgDatabase, resetPgDatabaseForTests } from "@/lib/db";
import { requestPasswordReset, resetLocalPassword } from "@/lib/auth/service";
import { sendPasswordResetEmail } from "@/lib/auth/password-reset-email";
const cloud = vi.hoisted(() => ({ enabled: false, reset: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ isSupabaseServerConfigured: () => cloud.enabled, createSupabaseServerClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: cloud.create }));
const email = "reset@example.invalid";
beforeAll(async () => {
  process.env.PAI_TEST_DB_URI = "memory://";
  await resetPgDatabaseForTests();
  await (await getPgDatabase()).query("insert into auth.users(email,encrypted_password) values($1,'old')", [email]);
});
afterAll(resetPgDatabaseForTests);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); cloud.enabled = false; });
async function issue() {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.invalid");
  vi.stubEnv("RESEND_API_KEY", "fixture-key");
  const api = vi.fn().mockResolvedValue(Response.json({ id: "sent" }));
  vi.stubGlobal("fetch", api);
  await requestPasswordReset(email);
  const text = JSON.parse(api.mock.calls[0][1].body).text;
  return text.match(/#token=([a-f0-9]{64})/)[1] as string;
}
async function row() {
  return (await (await getPgDatabase()).query<{ reset_token: string | null; reset_token_expires_at: string | null; encrypted_password: string }>("select * from auth.users where email=$1", [email])).rows[0];
}
it("stores only a SHA-256 hash of 32 random bytes with a one-hour expiry", async () => {
  const token = await issue(); const stored = await row();
  expect(stored.reset_token).not.toBe(token);
  expect(stored.reset_token).toBe(crypto.createHash("sha256").update(token).digest("hex"));
  expect(new Date(stored.reset_token_expires_at!).getTime() - Date.now()).toBeGreaterThan(3590000);
  expect(new Date(stored.reset_token_expires_at!).getTime() - Date.now()).toBeLessThanOrEqual(3600000);
});
it("resets a valid password and rejects reuse", async () => {
  const token = await issue();
  expect(await resetLocalPassword(token, "NewPassword123!")).toBe(true);
  expect(await bcrypt.compare("NewPassword123!", (await row()).encrypted_password)).toBe(true);
  expect(await row()).toMatchObject({ reset_token: null, reset_token_expires_at: null });
  expect(await resetLocalPassword(token, "OtherPassword123!")).toBe(false);
});
it("rejects expired tokens without changing the password", async () => {
  const token = await issue(); const before = (await row()).encrypted_password;
  await (await getPgDatabase()).query("update auth.users set reset_token_expires_at=now()-interval '1 second' where email=$1", [email]);
  expect(await resetLocalPassword(token, "NewPassword123!")).toBe(false);
  expect((await row()).encrypted_password).toBe(before);
});
it("only one concurrent consumption succeeds", async () => {
  const token = await issue();
  expect((await Promise.all([resetLocalPassword(token,"ConcurrentOne123!"), resetLocalPassword(token,"ConcurrentTwo123!")])).sort()).toEqual([false,true]);
});
it("replacement invalidates the previous link and unknown email sends nothing", async () => {
  const old = await issue(); const current = await issue();
  expect(await resetLocalPassword(old,"NewPassword123!")).toBe(false);
  expect(await resetLocalPassword(current,"NewPassword123!")).toBe(true);
  const api = vi.fn(); vi.stubGlobal("fetch",api);
  await expect(requestPasswordReset("unknown@example.invalid")).resolves.toBeUndefined();
  expect(api).not.toHaveBeenCalled();
});
it("calls Supabase resetPasswordForEmail with the canonical redirect", async () => {
  cloud.enabled = true;
  cloud.reset.mockResolvedValue({ error: null });
  cloud.create.mockReturnValue({ auth: { resetPasswordForEmail: cloud.reset } });
  vi.stubEnv("NEXT_PUBLIC_APP_URL","https://app.example.invalid");
  await requestPasswordReset(" RESET@example.invalid ");
  expect(cloud.reset).toHaveBeenCalledWith(email,{redirectTo:"https://app.example.invalid/reset-password"});
  expect(cloud.create.mock.calls.at(-1)?.[2].auth.flowType).toBe("implicit");
});
it("logs a link only in non-production without Resend", async () => {
  vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("NODE_ENV","development");
  const info = vi.spyOn(console,"info").mockImplementation(() => {});
  await sendPasswordResetEmail(email,"https://app.invalid/#token=fixture");
  expect(info).toHaveBeenCalledWith("Local password reset link:","https://app.invalid/#token=fixture");
});
it("production without Resend warns without a token or recipient", async () => {
  vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("NODE_ENV","production");
  const info = vi.spyOn(console,"info").mockImplementation(() => {});
  const warn = vi.spyOn(console,"warn").mockImplementation(() => {});
  await sendPasswordResetEmail(email,"https://app.invalid/#token=fixture");
  expect(info).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledWith("Password reset delivery is unconfigured: set RESEND_API_KEY.");
});
