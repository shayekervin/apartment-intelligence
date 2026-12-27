// Run after a production build. Start our own disposable loopback-only workspace.
// Use fresh browser contexts so the locator's cookies never follow a renter.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const output = resolve(process.env.PILOT_EVIDENCE || ".data/evidence");
mkdirSync(output, { recursive: true });
// The old random range included ports 3659 and 4045, blocked by Next and
// Chromium. Let the OS select an available ephemeral port on loopback.
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
await new Promise((done) => probe.close(done));
assert.ok(![3659, 4045].includes(port), "Reserved browser port");
const base = "http://localhost:" + port;
const secret = () => randomBytes(24).toString("hex");
const credentials = { alex: secret(), blair: secret() };
const server = spawn(
  process.execPath,
  [require.resolve("tsx/cli"), "scripts/pilot-seed.ts"],
  {
    env: {
      ...process.env,
      PILOT_PORT: String(port),
      PILOT_PASSWORD: credentials.alex,
      PILOT_SECOND_PASSWORD: credentials.blair,
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  },
);
const scrub = (s) => String(s).replace(/[a-z_0-9-]{28,}/gi, "[redacted]");
let ready = false;
server.stdout.on("data", (data) => {
  if (String(data).includes("Ready in")) ready = true;
});
server.stderr.on("data", (data) => console.error(scrub(data).slice(0, 400)));
const day = (delta = 0) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Chicago" }).format(
    new Date(Date.now() + delta * 86400000),
  );
const today = day(),
  move = day(30);
const time = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Chicago",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
}).format(new Date());
const desktop = { width: 1440, height: 1000 },
  mobile = { width: 390, height: 844 };
const names = [
  "Blue Heron Test Flats",
  "Copper Finch Test Lofts",
  "Juniper Kite Test Court",
];
const errors = [],
  responses = [];
const publicForbidden =
  /guest[ _-]?card|commission_pct|commission_amount|brokerage_split|locator_notes|Private (?:Heron|Finch|Kite)|Fictional pilot evidence|confirmation_note|Card-777|CALL-42|escort-proof|Lease-private|PRIVATE-CALL/i;
let browser, current;
const btn = (p, name) => p.getByRole("button", { name, exact: true });
const link = (p, name) => p.getByRole("link", { name, exact: true });
const checkText = async (p, t) =>
  p.getByText(t, { exact: false }).first().waitFor();
const shot = async (p, name, fullPage = true) => {
  current = p;
  await p.evaluate(() => document.fonts.ready);
  const width = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(
    width <= p.viewportSize().width + 1,
    name + " has horizontal overflow: " + width,
  );
  await p.screenshot({
    path: resolve(output, name + ".png"),
    fullPage,
    animations: "disabled",
  });
  console.log("PASS", name);
};
async function page(size, renter = false) {
  const context = await browser.newContext({
    viewport: size,
    timezoneId: "America/Chicago",
    baseURL: base,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === base
      ? route.continue()
      : route.abort(),
  );
  const p = await context.newPage();
  p.setDefaultTimeout(7000);
  p.on("pageerror", (e) => errors.push(scrub(e.message)));
  if (renter)
    p.on("response", async (res) => {
      const type = res.request().resourceType();
      if (res.ok() && ["document", "fetch", "xhr"].includes(type)) {
        const scan = res
          .text()
          .then((text) => {
            const hit = text.match(publicForbidden);
            if (hit)
              errors.push(
                "Private content in renter " +
                  type +
                  " " +
                  scrub(new URL(res.url()).pathname) +
                  " " +
                  hit[0],
              );
          })
          .catch(() => {
            if (new URL(res.url()).pathname.startsWith("/api/"))
              errors.push("Renter API response could not be checked");
          });
        responses.push(scan);
      }
    });
  return p;
}
async function goto(p, url) {
  current = p;
  assert.ok(url.startsWith("/") && !url.startsWith("//"));
  const r = await p.goto(url, { waitUntil: "networkidle", timeout: 25000 });
  assert.ok(r.ok(), "Page returned " + r.status());
}
async function publicCheck(p) {
  const html = await p.content();
  assert.doesNotMatch(html, publicForbidden);
  for (const s of [
    "TREC Consumer Protection Notice",
    "IABS",
    "Equal Housing Opportunity",
    "non-guaranteed",
  ])
    assert.ok(html.includes(s), "disclosure missing " + s);
}
async function send(p, url, action) {
  const [r] = await Promise.all([
    p.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === url &&
        ["PATCH", "POST"].includes(r.request().method()),
    ),
    action(),
  ]);
  const result = await r.json();
  assert.ok(
    r.ok(),
    url + " returned " + r.status() + " " + (result.error || ""),
  );
  return result;
}
async function login(p, who) {
  await goto(p, "/login");
  await p.locator("#email").fill(who + "@example.invalid");
  await p.locator("#password").fill(credentials[who]);
  await send(p, "/api/auth/login", () => btn(p, "Sign in").click());
  await p.waitForURL("**/dashboard");
  await p.waitForLoadState("networkidle");
  const cookie = (await p.context().cookies()).find(
    (c) => c.name === "pai_session",
  );
  assert.ok(
    cookie?.secure && cookie.httpOnly && cookie.sameSite === "Lax",
    "Invalid cookie flags",
  );
}
async function intake(p, name, request, save) {
  await goto(p, "/search/alex");
  await publicCheck(p);
  await btn(p, "AI chat").click();
  const message =
    "I want a one-bedroom, 1 bath in Dallas under $1,700. I need a gym and covered parking. Move in " +
    move +
    ".";
  await p.getByPlaceholder(/I need a one-bedroom/).fill(message);
  let chat = await send(p, "/api/concierge/alex/chat", () =>
    btn(p, "Send and see results").click(),
  );
  if (save) {
    for (const [budget, expected] of [
      ["1,500", [names[0]]],
      ["1,700", names],
    ]) {
      await btn(p, "Continue chat").click();
      await p
        .getByPlaceholder(/I need a one-bedroom/)
        .fill("Change my budget to $" + budget + ".");
      chat = await send(p, "/api/concierge/alex/chat", () =>
        btn(p, "Send and see results").click(),
      );
      assert.deepEqual(chat.matches.map((m) => m.name).sort(), expected);
      if (expected.length === 1) {
        await checkText(p, names[0]);
        await shot(p, "00-budget-change");
      }
    }
    console.log("PASS Budget narrowed from three homes to one, then restored");
  }
  assert.equal(chat.provider, "deterministic-fallback");
  await checkText(p, "Rule-based search");
  assert.deepEqual(chat.criteria.preferred_cities, ["Dallas"]);
  assert.equal(chat.criteria.budget_max, 1700);
  assert.equal(chat.criteria.bedroom_count, 1);
  assert.equal(chat.criteria.bathroom_count, 1);
  assert.equal(chat.criteria.move_in_date, move);
  assert.ok(chat.criteria.amenities.includes("Gym"));
  assert.equal(chat.criteria.parking_requirements, "Covered");
  assert.deepEqual(chat.matches.map((x) => x.name).sort(), names);
  assert.doesNotMatch(JSON.stringify(chat), publicForbidden);
  for (const [i, n] of names.entries()) {
    const card = p.locator("article").filter({ hasText: n }).first();
    await checkText(card, ["1,450", "1,550", "1,650"][i]);
    await btn(card, "Pick home").click();
    if (i === request) await btn(card, "Request tour").click();
  }
  if (save) await shot(p, "01-phone-search");
  await btn(p, "Review request").click();
  await p.locator("input[type=date]").fill(day(1));
  await p.getByLabel("Full name").fill(name);
  await p
    .getByLabel("Email", { exact: true })
    .fill(name.split(" ")[0].toLowerCase() + "@example.invalid");
  assert.equal(await p.locator("[name=consent]").isChecked(), false);
  await p.locator("[name=consent]").check();
  const result = await send(p, "/api/concierge/alex/lead", () =>
    btn(p, "Send request").click(),
  );
  assert.equal(result.confirmationEmail.sent, false);
  await checkText(p, "Request received");
  await checkText(p, "requested a tour");
  await publicCheck(p);
  if (save) await shot(p, "02-request-received");
}
try {
  for (let i = 0; i < 160 && !ready && server.exitCode === null; i++)
    await delay(250);
  assert.ok(ready, "Isolated server failed to start");
  browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ||
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    headless: true,
  });
  console.log(
    "Commit",
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    "Chromium",
    browser.version(),
    today,
    "CT",
  );
  const a = await page(desktop),
    b = await page(mobile),
    r = await page(mobile, true);
  assert.equal((await r.request.get("/api/leads")).status(), 401);
  assert.equal(
    (await r.request.post("/api/auth/signup", { data: {} })).status(),
    403,
  );
  await login(a, "alex");
  await login(b, "blair");
  const dashboard = await a.request.get("/dashboard");
  assert.match(dashboard.headers()["cache-control"], /no-store/);
  assert.equal(dashboard.headers()["referrer-policy"], "no-referrer");
  assert.equal(dashboard.headers()["x-frame-options"], "DENY");
  await intake(r, "Casey Branch", 0, true);
  await intake(await page(desktop, true), "Devin River", 1, false);
  await goto(a, "/dashboard/leads");
  await checkText(a, "Casey Branch");
  await shot(a, "03-inbound-leads");
  await goto(b, "/dashboard/leads");
  assert.doesNotMatch(await b.content(), /Casey Branch|Devin River/);
  const leads = (await (await a.request.get("/api/leads")).json()).leads;
  const first = leads.find((l) => l.client_name === "Casey Branch");
  assert.equal(leads.length, 2);
  assert.ok(
    first &&
      first.consent_status === "GRANTED" &&
      first.tourStatus === "REQUESTED",
  );
  assert.equal(
    (await b.request.get("/api/leads/" + first.id + "/intake")).status(),
    404,
  );
  assert.equal(
    (await b.request.post("/api/properties", { data: {} })).status(),
    403,
  );
  const lead = a
    .locator("a[href='/dashboard/clients/" + first.client_id + "']")
    .filter({ hasText: "Client profile" });
  await lead.click();
  await link(a, "Build Comparison Report").click();
  await checkText(a, "3 selected");
  await send(a, "/api/comparisons", () =>
    btn(a, "Generate Shareable Report").click(),
  );
  const compare = await link(a, "Open Public Report").getAttribute("href");
  await goto(r, compare);
  await publicCheck(r);
  for (const n of names) await checkText(r, n);
  await send(r, "/api" + compare + "/feedback", () =>
    btn(r, "Love").first().click(),
  );
  await checkText(r, "Sent to your locator");
  await shot(r, "04-comparison");
  const reports = await (await a.request.get("/api/comparisons")).json();
  assert.ok(
    reports.comparisons[0].items.some(
      (item) => item.renter_reaction === "LOVE",
    ),
  );
  assert.deepEqual(
    (await (await b.request.get("/api/comparisons")).json()).comparisons,
    [],
  );
  await goto(a, "/dashboard/tours");
  const row = (i) => a.locator("li[id^=tour-]").filter({ hasText: names[i] });
  await checkText(row(0), "Phone booking");
  await checkText(row(1), "Escort only");
  await shot(a, "05-pending");
  const action = (i, name) =>
    send(a, "/api/tours", () => btn(row(i), name).click());
  const confirm = async (i, proof, at) => {
    await btn(row(i), "Enter confirmation").click();
    await row(i).locator("input[type=date]").fill(today);
    await row(i).locator("input[type=time]").fill(at);
    await row(i).locator("[name=confirmation_note]").fill(proof);
    const data = await action(i, "Confirm tour");
    assert.equal(data.tour.status, "CONFIRMED");
    await checkText(row(i), "CONFIRMED");
    return data.tour;
  };
  await btn(row(0), "Log guest card").click();
  await row(0)
    .locator("[name=guest_card_confirmation_note]")
    .fill("Card-777 · office acknowledged");
  await action(0, "Save guest card");
  await checkText(row(0), "Guest Card Logged");
  const phone = await confirm(0, "CALL-42 · confirmed by phone", time);
  assert.equal(phone.referral_method, "SEND");
  assert.equal(
    (
      await b.request.patch("/api/tours", {
        data: { id: phone.id, status: "CANCELLED" },
      })
    ).status(),
    404,
  );
  await row(0).getByText("Private booking evidence").click();
  await checkText(row(0), "CALL-42");
  await checkText(row(0), "Card-777");
  await shot(a, "05-private-evidence");
  const passport = await link(row(0), "Preview Passport").getAttribute("href");
  await goto(r, passport);
  await publicCheck(r);
  await checkText(r, "CONFIRMED");
  assert.equal(
    (
      await r.request.post("/api" + passport + "/passport", {
        data: { guest_card_confirmed: true },
      })
    ).status(),
    400,
  );
  await shot(r, "06-passport");
  const escort = await confirm(
    1,
    "escort-proof · leasing confirmed",
    time === "14:00" ? "15:00" : "14:00",
  );
  assert.equal(escort.referral_method, "ESCORT");
  const reschedule = await link(row(1), "Preview Passport").getAttribute(
    "href",
  );
  await goto(a, "/dashboard");
  assert.doesNotMatch(await a.locator("main").innerText(), /Check guest card/);
  await goto(a, "/dashboard/tours");
  await btn(row(1), "Reschedule").click();
  await row(1).locator("input[type=date]").fill(day(2));
  assert.equal((await action(1, "Save new request")).tour.status, "REQUESTED");
  await goto(r, reschedule);
  await checkText(r, "Time pending");
  await shot(r, "06-rescheduled", false);
  await publicCheck(r);
  await btn(row(1), "Cancel tour").click();
  await send(a, "/api/tours", () => btn(a, "Confirm cancellation").click());
  await goto(r, reschedule);
  await checkText(r, "CANCELLED");
  await shot(r, "06-canceled", false);
  await publicCheck(r);
  await goto(a, "/dashboard/leads");
  await checkText(a, "Tour canceled");
  await a.setViewportSize(mobile);
  await shot(a, "07-canceled-lead", false);
  await a.getByLabel("Lead view").selectOption("Canceled tours");
  await checkText(a, "Tour canceled");
  assert.doesNotMatch(await a.locator("main").innerText(), /Casey Branch/);
  await shot(a, "07-canceled-filter", false);
  await goto(a, "/dashboard/tours");
  await a.locator("#tr_client").selectOption({ label: "Casey Branch" });
  await a.locator("#tr_prop").selectOption({ label: names[2] + " (Dallas)" });
  await a.locator("#tr_date").fill(today);
  await send(a, "/api/tours", () => btn(a, "Save tour request").click());
  await checkText(row(2), "No locator referrals");
  const visit = await confirm(
    2,
    "Independent visit acknowledged",
    time > "11:00" ? "11:00" : time === "00:00" ? "00:01" : "00:00",
  );
  assert.equal(visit.referral_method, null);
  assert.equal(await link(row(2), "Record signed lease").count(), 0);
  await row(2).evaluate((e) => e.scrollIntoView({ block: "center" }));
  await shot(a, "08-mobile-tours", false);
  if (time !== "00:00") {
    await btn(row(2), "Mark completed").click();
    await send(a, "/api/tours", () => btn(a, "Confirm visit").click());
    await checkText(row(2), "No eligible referral");
    assert.equal(await link(row(2), "Record signed lease").count(), 0);
    await row(2).evaluate((e) =>
      e.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await shot(a, "08-no-credit", false);
  }
  await a.setViewportSize(desktop);
  await btn(row(0), "Mark completed").click();
  await send(a, "/api/tours", () => btn(a, "Confirm visit").click());
  await goto(r, passport);
  await btn(r, "Rate 5 out of 5").click();
  await r.locator("#tp_fb").fill("The layout worked well.");
  await send(r, "/api" + passport + "/passport", () =>
    btn(r, "Save Post-Tour Feedback").click(),
  );
  await checkText(r, "Feedback saved");
  await shot(r, "08-feedback");
  await publicCheck(r);
  await link(row(0), "Record signed lease").click();
  await a.locator("#c_unit").fill("203");
  assert.equal(await a.locator("#c_referral").inputValue(), "SEND");
  assert.equal(await a.locator("#c_pct").inputValue(), "75");
  assert.equal(await a.locator("#c_bonus").inputValue(), "100");
  await a.locator("#c_rent").fill("1450");
  await a.locator("#c_move_in").fill(today);
  await a.locator("#c_lease_end").fill(day(365));
  await a.locator("#c_notes").fill("Lease-private");
  await shot(a, "09-deal");
  const deal = (
    await send(a, "/api/commissions", () =>
      btn(a, "Save Deal & Generate Invoice").click(),
    )
  ).commission;
  assert.equal(deal.gross_commission_amount, 1188);
  assert.equal(deal.agent_net_amount, 950);
  assert.equal(deal.invoice_sent_at, null);
  await a.waitForURL("**/commissions?created=*");
  const client = (
    await (await a.request.get("/api/clients/" + first.client_id)).json()
  ).client;
  assert.equal(client.status, "Leased");
  assert.equal(client.lease_start_date.slice(0, 10), today);
  assert.equal(deal.move_in_date.slice(0, 10), today);
  assert.equal(deal.lease_end_date.slice(0, 10), day(365));
  await btn(a, "Invoice").first().click();
  const invoice = a.getByRole("dialog");
  await checkText(invoice, "1,188");
  assert.doesNotMatch(
    await invoice.innerText(),
    /Lease-private|\$950|private heron|Card-777/i,
  );
  await btn(invoice, "Close dialog").focus();
  await a.keyboard.press("Shift+Tab");
  assert.ok(
    await invoice.evaluate(
      (el) =>
        el.contains(document.activeElement) &&
        document.activeElement.getAttribute("aria-label") !== "Close dialog",
    ),
  );
  await a.keyboard.press("Tab");
  assert.ok(
    await btn(invoice, "Close dialog").evaluate(
      (el) => el === document.activeElement,
    ),
  );
  await shot(a, "10-invoice", false);
  await btn(invoice, "Copy Invoice Email").click();
  await checkText(invoice, "Copied Invoice Text");
  const copy = await a.evaluate(() => navigator.clipboard.readText());
  assert.match(copy, /1,188/);
  assert.doesNotMatch(copy, /Lease-private|\$950|private heron|Card-777/i);
  await a.emulateMedia({ media: "print" });
  await a.locator("#commission-printout").waitFor();
  const print = await a.locator("body").innerText();
  await a.pdf({ path: resolve(output, "invoice.pdf"), format: "Letter" });
  assert.match(print, /1,188/);
  assert.doesNotMatch(print, /Lease-private|\$950|private heron|Card-777/i);
  await a.emulateMedia({ media: "screen" });
  await a.keyboard.press("Escape");
  const status = a.getByRole("combobox", { name: /Update commission status/ });
  for (const state of ["INVOICE_SENT", "OVERDUE", "PAID"]) {
    const changed = await send(a, "/api/commissions", () =>
      status.selectOption(state),
    );
    assert.equal(changed.commission.status, state);
    assert.ok(changed.commission.invoice_sent_at);
    await a.waitForFunction(
      (s) =>
        document.querySelector("select[aria-label^='Update commission status']")
          ?.value === s,
      state,
    );
    await shot(a, "11-" + state.toLowerCase());
  }
  await goto(a, "/dashboard");
  const money = a
    .locator("details")
    .filter({ hasText: "Performance and commissions" });
  if ((await money.count()) && !(await money.evaluate((e) => e.open)))
    await money.locator("summary").click();
  await checkText(a, "950");
  assert.equal(
    (await (await b.request.get("/api/commissions")).json()).commissions.length,
    0,
  );
  assert.equal(
    (
      await b.request.patch("/api/commissions", {
        data: { id: deal.id, status: "PAID" },
      })
    ).status(),
    404,
  );
  await goto(a, "/dashboard/properties");
  assert.equal(await btn(a, "Add Community").count(), 0);
  await goto(r, compare);
  await publicCheck(r);
  await goto(a, "/dashboard/leads");
  const old = await a.context().cookies();
  await btn(a, "Sign out").first().click();
  await a.waitForURL("**/login");
  await a.context().addCookies(old);
  assert.equal((await a.request.get("/api/leads")).status(), 401);
  const replay = await a.request.get("/dashboard/leads");
  assert.equal(new URL(replay.url()).pathname, "/login");
  // Use invalid, empty payloads to check throttling without creating records.
  let throttled = false;
  for (let i = 0; i <= 10; i++) {
    const submission = await r.request.post("/api/concierge/alex/lead", {
      data: {},
    });
    if (submission.status() === 429) {
      throttled = true;
      break;
    }
    assert.equal(submission.status(), 400);
  }
  assert.ok(throttled);
  console.log("PASS Invalid submissions rejected and lead endpoint throttled");
  await Promise.all(responses);
  assert.deepEqual(errors, []);
  console.log(
    "Checked",
    responses.length,
    "renter responses and headers on private dashboard",
  );
  console.log(
    "PASS Replayed session rejected, cross-account checks and renter payloads clean",
  );
} catch (error) {
  console.error(
    scrub(error.message).slice(0, 900),
    scrub(
      error.stack?.split("\n").find((l) => l.includes("pilot-browser.mjs")),
    ),
  );
  if (current && !current.isClosed()) {
    console.error(
      scrub(await current.locator("body").innerText()).slice(-1050),
    );
    await current
      .screenshot({ path: resolve(output, "failure.png") })
      .catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server.exitCode === null) process.kill(-server.pid, "SIGTERM");
}
