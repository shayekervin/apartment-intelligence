import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ tasks: [] as Array<() => Promise<void>>, request: vi.fn(), reset: vi.fn() }));
vi.mock("next/server", async importOriginal => ({ ...await importOriginal<typeof import("next/server")>(), after: (task: () => Promise<void>) => mocks.tasks.push(task) }));
vi.mock("@/lib/auth/service", () => ({ requestPasswordReset: mocks.request, resetLocalPassword: mocks.reset }));
import { POST as requestReset } from "@/app/api/auth/forgot-password/route";
import { POST as reset } from "@/app/api/auth/reset-password/route";
let sequence = 0;
const req = (body: object, ip = `192.0.2.${++sequence}`) => new Request("http://localhost/api/auth", { method:"POST", headers:{"Content-Type":"application/json","x-real-ip":ip},body:JSON.stringify(body) });
afterEach(() => { mocks.tasks.length=0; vi.clearAllMocks(); vi.restoreAllMocks(); });
it("known and unknown addresses return the same response before any account or delivery work", async () => {
  const known = await requestReset(req({email:"known@example.invalid"}));
  const unknown = await requestReset(req({email:"unknown@example.invalid"}));
  expect(known.status).toBe(200); expect(unknown.status).toBe(known.status);
  expect(await unknown.json()).toEqual(await known.json());
  expect(mocks.request).not.toHaveBeenCalled(); expect(mocks.tasks).toHaveLength(2);
  mocks.request.mockResolvedValue(undefined);
  await mocks.tasks[0](); await mocks.tasks[1]();
  expect(mocks.request).toHaveBeenCalledTimes(2);
});
it("post-response delivery failure cannot change the response or leak error details", async () => {
  mocks.request.mockRejectedValue(new Error("private email and token"));
  const warn=vi.spyOn(console,"warn").mockImplementation(() => {});
  const response=await requestReset(req({email:"known@example.invalid"}));
  expect(response.status).toBe(200);
  await expect(mocks.tasks[0]()).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledWith("Password reset delivery could not be completed.");
});
it("rate limits request and consume endpoints independently", async () => {
  mocks.reset.mockResolvedValue(false);
  for(let i=0;i<8;i++) {
    expect((await requestReset(req({email:"a@example.invalid"},"198.51.100.1"))).status).toBe(200);
    expect((await reset(req({token:"a".repeat(64),password:"Password123!"},"198.51.100.1"))).status).toBe(400);
  }
  expect((await requestReset(req({email:"b@example.invalid"},"198.51.100.1"))).status).toBe(429);
  expect((await reset(req({token:"a".repeat(64),password:"Password123!"},"198.51.100.1"))).status).toBe(429);
});
it("validates passwords before consumption and returns success only on a valid token", async () => {
  expect((await reset(req({token:"a".repeat(64),password:"short"}))).status).toBe(400);
  expect(mocks.reset).not.toHaveBeenCalled();
  mocks.reset.mockResolvedValue(true);
  expect((await reset(req({token:"a".repeat(64),password:"Password123!"}))).status).toBe(200);
});
