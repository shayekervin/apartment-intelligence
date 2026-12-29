import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import { getLocalDatabaseUri, validateServerEnvironment } from "@/lib/env.mjs";
import { signSessionToken, verifySessionToken } from "@/lib/auth/session";

afterEach(() => vi.unstubAllEnvs());

const secret = randomBytes(32).toString("hex");
const claims = { sub: "startup-test", email: "startup@example.test", role: "authenticated" as const };

describe("required startup configuration", () => {
  it("exits before startup completes when the signing key is missing", () => {
    const env: NodeJS.ProcessEnv = { ...process.env, NEXT_RUNTIME: "nodejs", PAI_DB_URI: "memory://" };
    delete env.LOCAL_AUTH_JWT_SECRET;
    delete env.NEXT_PUBLIC_SUPABASE_URL;
    delete env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete env.PAI_TEST_DB_URI;
    delete env.PAI_ISOLATED_PREVIEW;
    const result = spawnSync(process.execPath, [
      "--eval",
      'import("./next.config.mjs").then(() => console.log("STARTED"))',
    ], { cwd: process.cwd(), env, encoding: "utf8" });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Missing required environment variable: LOCAL_AUTH_JWT_SECRET");
    expect(result.stdout).not.toContain("STARTED");
  });

  it.each([undefined, "", " \t\n "])("rejects an absent or blank key (%s)", (value) => {
    expect(() => validateServerEnvironment({ LOCAL_AUTH_JWT_SECRET: value, PAI_DB_URI: "memory://" }))
      .toThrow("LOCAL_AUTH_JWT_SECRET");
  });

  it.each(["x", "a".repeat(31), `  ${"a".repeat(31)}  `])(
    "rejects a short LOCAL_AUTH_JWT_SECRET in local mode and isolated preview (%j)",
    (value) => {
      expect(() => validateServerEnvironment({ LOCAL_AUTH_JWT_SECRET: value, PAI_DB_URI: "memory://" }))
        .toThrow("at least 32 characters");
      expect(() => validateServerEnvironment({
        LOCAL_AUTH_JWT_SECRET: value,
        VERCEL_ENV: "preview",
        PAI_ISOLATED_PREVIEW: "1",
        PAI_DB_URI: "memory://",
      })).toThrow("at least 32 characters");
    }
  );

  it("accepts a 32-character LOCAL_AUTH_JWT_SECRET in local mode and isolated preview", () => {
    const minSecret = "a".repeat(32);
    expect(() => validateServerEnvironment({ LOCAL_AUTH_JWT_SECRET: minSecret, PAI_DB_URI: "memory://" }))
      .not.toThrow();
    expect(() => validateServerEnvironment({
      LOCAL_AUTH_JWT_SECRET: minSecret,
      VERCEL_ENV: "preview",
      PAI_ISOLATED_PREVIEW: "1",
      PAI_DB_URI: "memory://",
    })).not.toThrow();
  });

  it("allows missing or blank LOCAL_AUTH_JWT_SECRET in Supabase cloud mode", () => {
    for (const value of [undefined, "", " \t\n "]) {
      expect(() => validateServerEnvironment({
        LOCAL_AUTH_JWT_SECRET: value,
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
      })).not.toThrow();
    }
    expect(() => validateServerEnvironment({
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    })).toThrow("NEXT_PUBLIC_SUPABASE_URL");
    expect(() => validateServerEnvironment({
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    })).toThrow("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  });

  it("still requires LOCAL_AUTH_JWT_SECRET in test mode when PAI_TEST_DB_URI overrides Supabase", () => {
    expect(() => validateServerEnvironment({
      NODE_ENV: "test",
      PAI_TEST_DB_URI: "memory://",
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    })).toThrow("LOCAL_AUTH_JWT_SECRET");
  });

  it("rejects a missing database location through the startup hook", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", secret);
    for (const name of ["PAI_DB_URI", "PAI_TEST_DB_URI", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
      vi.stubEnv(name, "");
    }
    await expect(register()).rejects.toThrow("PAI_DB_URI");
  });

  it("does not fall back to local storage with incomplete cloud settings", () => {
    expect(() => validateServerEnvironment({ LOCAL_AUTH_JWT_SECRET: secret, NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon" }))
      .toThrow("NEXT_PUBLIC_SUPABASE_URL");
    expect(() => validateServerEnvironment({ LOCAL_AUTH_JWT_SECRET: secret, NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" }))
      .toThrow("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  });

  it("accepts explicitly configured local and cloud databases", () => {
    expect(() => validateServerEnvironment({ LOCAL_AUTH_JWT_SECRET: secret, PAI_DB_URI: "./.data/pglite" })).not.toThrow();
    expect(() => validateServerEnvironment({
      LOCAL_AUTH_JWT_SECRET: secret,
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    })).not.toThrow();
  });

  it("allows only isolated preview configuration, never inherited live or paid-service credentials", () => {
    const env = { LOCAL_AUTH_JWT_SECRET: secret, VERCEL_ENV: "preview", PAI_ISOLATED_PREVIEW: "1", PAI_DB_URI: "memory://" };
    expect(() => validateServerEnvironment(env)).not.toThrow();
    for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "OPENAI_API_KEY", "RESEND_API_KEY", "FEED_HOUSINGFEED", "FEED_RENTCAST", "CRON_SECRET", "PAI_TEST_DB_URI"]) {
      expect(() => validateServerEnvironment({...env, [key]: "inherited-value"})).toThrow(key);
    }
    expect(() => validateServerEnvironment({...env, VERCEL_ENV: "production"})).toThrow("Isolated preview");
    expect(() => validateServerEnvironment({...env, PAI_DB_URI: "./real"})).toThrow("Isolated preview");
  });

  it("restricts the existing test database override to tests", () => {
    expect(getLocalDatabaseUri({ NODE_ENV: "test", PAI_TEST_DB_URI: "memory://" })).toBe("memory://");
    expect(() => getLocalDatabaseUri({ NODE_ENV: "production", PAI_TEST_DB_URI: "memory://" })).toThrow("PAI_DB_URI");
  });

  it.each(["development", "test", "production"])("never signs without a key in %s", async (mode) => {
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", " \t ");
    await expect(signSessionToken(claims)).rejects.toThrow("LOCAL_AUTH_JWT_SECRET");
  });

  it("rejects signing and verification with a short secret", async () => {
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", secret);
    const token = await signSessionToken(claims);

    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", "a".repeat(31));
    await expect(signSessionToken(claims)).rejects.toThrow("at least 32 characters");
    await expect(verifySessionToken(token)).resolves.toBeNull();
  });

  it("still signs and verifies legitimate sessions with the configured key", async () => {
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", secret);
    const token = await signSessionToken(claims);
    await expect(verifySessionToken(token)).resolves.toMatchObject(claims);
    vi.stubEnv("LOCAL_AUTH_JWT_SECRET", "");
    await expect(verifySessionToken(token)).resolves.toBeNull();
  });
});
