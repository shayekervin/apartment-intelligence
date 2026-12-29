import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  cursor: 0,
  active: false,
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  function useState(initial: unknown) {
    if (!hooks.active) return actual.useState(initial);
    const index = hooks.cursor++;
    if (!(index in hooks.states)) {
      hooks.states[index] = typeof initial === "function" ? initial() : initial;
    }
    const setState = (next: unknown) => {
      hooks.states[index] =
        typeof next === "function" ? next(hooks.states[index]) : next;
    };
    return [hooks.states[index], setState];
  }
  return { ...actual, default: { ...actual, useState }, useState };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: hooks.push, refresh: hooks.refresh }),
}));

import SignupPage from "@/app/signup/page";
import { StatusBanner } from "@/components/ui/workspace-primitives";

type Element = React.ReactElement<Record<string, any>>;

function renderPage() {
  hooks.active = true;
  hooks.cursor = 0;
  try {
    return SignupPage();
  } finally {
    hooks.active = false;
  }
}

function findAll(node: React.ReactNode, predicate: (el: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap((child) => findAll(child, predicate));
  if (!React.isValidElement(node)) return [];
  const el = node as Element;
  return [...(predicate(el) ? [el] : []), ...findAll(el.props.children, predicate)];
}

function find(predicate: (el: Element) => boolean): Element {
  const result = findAll(renderPage(), predicate)[0];
  if (!result) throw new Error("Expected signup element not found");
  return result;
}

async function submit(response: unknown) {
  find((el) => el.props.id === "fullName").props.onChange({ target: { value: "New Locator" } });
  find((el) => el.props.id === "email").props.onChange({ target: { value: "new@example.test" } });
  const clearPreviousNotice = findAll(renderPage(), (el) => el.type === StatusBanner);
  expect(clearPreviousNotice).toHaveLength(0);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => response }));
  await find((el) => el.type === "form").props.onSubmit({ preventDefault() {} });
}

beforeEach(() => {
  hooks.states = [];
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  ["missing", { requiresEmailConfirmation: true, profile: {} }],
  ["null", { requiresEmailConfirmation: true, profile: { agent_slug: null } }],
  ["empty", { requiresEmailConfirmation: true, profile: { agent_slug: "" } }],
  ["absent profile", { requiresEmailConfirmation: true }],
  ["fallback", { requiresEmailConfirmation: true, profile: { agent_slug: "locator" } }],
  ["provisional", { requiresEmailConfirmation: true, profile: { agent_slug: "new-locator" } }],
])("tells unconfirmed users their concierge link follows email confirmation (%s slug)", async (_name, response) => {
  await submit(response);
  const html = renderToStaticMarkup(find((el) => el.type === StatusBanner));
  expect(html).toContain("Your Renter Concierge link will be available after email confirmation.");
  expect(html).toContain("Check new@example.test for your Supabase confirmation link, then sign in.");
  expect(html).toContain("Proceed to Sign In");
  expect(html).toContain('href="/login"');
  expect(html).not.toContain("/search/");
  expect(html).not.toContain("already live");
  expect(html).not.toContain("new-locator");
  expect(hooks.push).not.toHaveBeenCalled();
});

it("redirects signed-in users with an assigned slug to the dashboard", async () => {
  await submit({
    requiresEmailConfirmation: false,
    profile: { agent_slug: "new-locator-2" },
  });
  expect(hooks.push).toHaveBeenCalledWith("/dashboard");
  expect(hooks.refresh).toHaveBeenCalledTimes(1);
  expect(findAll(renderPage(), (el) => el.type === StatusBanner)).toHaveLength(0);
});
