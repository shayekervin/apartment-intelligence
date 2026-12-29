import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve("src");
const forbidden = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "lib/supabase/admin",
  "supabase/admin",
  "lib/auth/intake-admin",
  "auth/intake-admin",
];

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(entry.name) ? [full] : [];
  });
}

const files = walk(root);
const source = new Map(files.map((f) => [f, fs.readFileSync(f, "utf8")]));

function isClient(file: string) {
  return /^\s*["']use client["']/m.test(source.get(file) ?? "");
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(root, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`,
    path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function importsOf(file: string): string[] {
  const text = source.get(file) ?? "";
  const specs: string[] = [];
  // Type-only imports are erased at compile time and never reach a bundle.
  const re = /(?:import|export)\s+(?!type\s)[^;]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) specs.push(m[1] ?? m[2] ?? m[3]);
  return specs;
}

function clientGraph(): Set<string> {
  const seen = new Set<string>();
  const stack = files.filter(isClient);
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of importsOf(file)) {
      if (spec === "server-only") continue;
      const resolved = resolveImport(file, spec);
      // Stop at server-only modules: Next.js fails the build if a client imports them.
      if (resolved && !/^\s*import\s*["']server-only["']/m.test(source.get(resolved) ?? "")) stack.push(resolved);
      if (resolved && /^\s*import\s*["']server-only["']/m.test(source.get(resolved) ?? "")) seen.add(resolved + "#server-only-boundary");
    }
  }
  return seen;
}

describe("service role key stays out of client bundles", () => {
  it("finds client components to scan", () => {
    expect(files.filter(isClient).length).toBeGreaterThan(0);
  });

  it("does not reference the service role key or admin modules from any client component or its imports", () => {
    const offenders: string[] = [];
    for (const file of clientGraph()) {
      if (file.endsWith("#server-only-boundary")) continue;
      const text = source.get(file) ?? "";
      for (const needle of forbidden) {
        if (text.includes(needle)) offenders.push(`${path.relative(root, file)} -> ${needle}`);
      }
      for (const spec of importsOf(file)) {
        if (spec === "server-only") continue;
        const resolved = resolveImport(file, spec);
        if (resolved && /^\s*import\s*["']server-only["']/m.test(source.get(resolved) ?? "") &&
            /(supabase\/admin|auth\/intake-admin)/.test(resolved)) {
          offenders.push(`${path.relative(root, file)} imports ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never puts the service role key in a NEXT_PUBLIC_ variable", () => {
    const offenders: string[] = [];
    for (const [file, text] of source) {
      if (/NEXT_PUBLIC_[A-Z_]*SERVICE_ROLE/.test(text)) offenders.push(path.relative(root, file));
    }
    const envExample = fs.readFileSync(".env.example", "utf8");
    if (/NEXT_PUBLIC_[A-Z_]*SERVICE_ROLE/.test(envExample)) offenders.push(".env.example");
    expect(offenders).toEqual([]);
  });

  it("marks the admin client and guard as server-only", () => {
    for (const file of ["lib/supabase/admin.ts", "lib/auth/intake-admin.ts"]) {
      expect(fs.readFileSync(path.join(root, file), "utf8")).toMatch(/^import "server-only";/m);
    }
  });
});
