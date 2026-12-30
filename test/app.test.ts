// Runs the built Worker in workerd with a real D1 schema. Hevy and intervals.icu are faked: nothing leaves the machine.
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

const ORIGIN = "https://planner.test";
const configured = {
  HEVY_CLIENT_ID: "hevy-id", HEVY_CLIENT_SECRET: "hevy-secret",
  INTERVALS_CLIENT_ID: "icu-id", INTERVALS_CLIENT_SECRET: "icu-secret", INTERVALS_WEBHOOK_SECRET: "hook-secret", TOKEN_KEY: "ab".repeat(32),
};
type Call = { method: string; url: string; body: string; auth: string | null };
let mf: Miniflare, calls: Call[], reply: (call: Call) => Response;

const hevyTokens = (user = "hevy-user-1") => Response.json({ access_token: "hevy-access", refresh_token: "hevy-refresh", expires_in: 3600, token_type: "Bearer", user_id: user, username: "jane" });
const icuTokens = (scope = "CALENDAR:READ") => Response.json({ access_token: "icu-access", token_type: "Bearer", scope, athlete: { id: "2049151", name: "Jane" } });
const standard = (call: Call) => call.url === "https://hevy.com/api/token" ? hevyTokens() : call.url === "https://intervals.icu/api/oauth/token" ? icuTokens() : new Response(null, { status: 200 });

/**
 * Runs the built app with a stand-in for Analytics Engine, which can't be read back locally. It keeps exactly what it's given.
 * DELETE waits for work the app is still doing after its replies, then forgets the counts, so nothing carries over to the next test.
 */
const WITH_COUNTS = `import app from "./index.js";
const seen = [], working = new Set(), COUNTS = { writeDataPoint: point => { seen.push(point); } };
const watched = ctx => ({ waitUntil(work) { ctx.waitUntil(work); working.add(work); const done = () => working.delete(work); work.then(done, done); } });
export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).hostname !== "counts.test") return app.fetch(request, { ...env, COUNTS }, watched(ctx));
    if (request.method === "DELETE") { await Promise.allSettled(working); seen.length = 0; }
    return Response.json(seen);
  },
  scheduled: (event, env, ctx) => app.scheduled(event, { ...env, COUNTS }, watched(ctx)),
};`;
const BUILT = readFileSync("dist/index.js", "utf8");
const points = async (): Promise<any[]> => (await mf.dispatchFetch("https://counts.test/")).json() as any;
const counted = async () => (await points()).map(point => point.blobs[0]);

async function start(bindings: Record<string, string> = configured, limit = 10_000) {
  const app = new Miniflare(convertV4MiniflareOptions({
    modulesRoot: "dist", modules: [{ type: "ESModule", path: "dist/start.js", contents: WITH_COUNTS }, { type: "ESModule", path: "dist/index.js", contents: BUILT }], compatibilityDate: "2026-12-08",
    bindings: { APP_ORIGIN: ORIGIN, ...bindings }, d1Databases: ["DB"], ratelimits: { LIMITER: { namespace_id: "1", simple: { limit, period: 60 } } },
    outboundService: async (request: any) => {
      const call = { method: request.method, url: request.url, body: await request.text(), auth: request.headers.get("Authorization") };
      calls.push(call);
      return reply(call) as any;
    },
  } as any));
  const db = await app.getD1Database("DB");
  const sql = readdirSync("migrations").sort().map(file => readFileSync(`migrations/${file}`, "utf8")).join("\n").replace(/^--.*$/gm, "");
  for (const statement of sql.split(";").map(s => s.trim()).filter(Boolean)) await db.prepare(statement).run();
  return app;
}

// Starting the app and its database is slow, so most tests share one, with everything in it cleared before each.
let shared: Miniflare | null = null;
const restart = async (bindings?: Record<string, string>, limit?: number) => { mf = await start(bindings, limit); }; // For a test that needs other settings.
async function clear() {
  await mf.dispatchFetch("https://counts.test/", { method: "DELETE" });
  const db = await mf.getD1Database("DB");
  await db.batch((await tables()).map(name => db.prepare(`DELETE FROM ${name}`)));
}
beforeEach(async () => { mf = shared ??= await start(); await clear(); calls = []; reply = standard; });
afterEach(async () => { if (mf !== shared) await mf.dispose(); });
afterAll(() => shared?.dispose());

class Browser {
  cookies = new Map<string, string>();
  constructor(readonly cf = { country: "GB", timezone: "Europe/London" }) {}
  async send(path: string, init: { method?: string; origin?: string; form?: Record<string, string | string[]>; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) Safari/604.1", ...init.headers, Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") };
    if (init.origin) headers.Origin = init.origin;
    const body = init.form && new URLSearchParams(Object.entries(init.form).flatMap(([name, value]) => [value].flat().map(v => [name, v]))).toString();
    if (body !== undefined) headers["Content-Type"] = "application/x-www-form-urlencoded";
    const response = await mf.dispatchFetch(ORIGIN + path, { method: init.method ?? "GET", headers, body, redirect: "manual", cf: this.cf } as any);
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!;
      if (line.includes("Max-Age=0")) this.cookies.delete(name); else this.cookies.set(name, value);
    }
    return { status: response.status, location: response.headers.get("Location"), headers: response.headers, text: await response.text() };
  }
  post = (path: string, origin = ORIGIN, form?: Record<string, string | string[]>) => this.send(path, { method: "POST", origin, form });
  async begin(provider: string) {
    const to = new URL((await this.send(`/auth/${provider}`)).location!);
    return { to, state: to.searchParams.get("state")! };
  }
  async connect(provider: string) {
    const { state } = await this.begin(provider);
    return this.send(`/auth/${provider}/callback?code=one-time-code&state=${state}`);
  }
}
/** What someone reads, without the markup. */
const words = (page: string) => page.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const tables = async () => (await rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '_cf%'")).map(({ name }) => name as string);
const rows = async (sql: string) => (await (await mf.getD1Database("DB")).prepare(sql).all<any>()).results;

describe("before the apps are approved", () => {
  it("shows the site with sign-in closed", async () => {
    await restart({});
    const b = new Browser();
    const home = await b.send("/");
    expect(home.status).toBe(200);
    expect(home.text).toContain("Sign-in opens soon");
    expect(home.text).not.toContain("/auth/hevy");
    expect((await b.send("/auth/hevy")).status).toBe(503);
    expect((await b.send("/privacy")).status).toBe(200);
  });
  it("keeps sign-in closed if the encryption key is malformed", async () => {
    await restart({ ...configured, TOKEN_KEY: "too-short" });
    expect((await new Browser().send("/auth/hevy")).status).toBe(503);
  });
  it("lets people use Hevy while intervals.icu is pending", async () => {
    await restart({ ...configured, INTERVALS_CLIENT_ID: "" });
    const b = new Browser(); await b.connect("hevy");
    expect((await b.send("/")).text).toContain("Waiting for intervals.icu to approve");
  });
});

describe("signing in with Hevy", () => {
  it("sends the exact redirect address and a fresh state", async () => {
    const { to, state } = await new Browser().begin("hevy");
    expect(to.origin + to.pathname).toBe("https://hevy.com/oauth/authorize");
    expect(to.searchParams.get("client_id")).toBe("hevy-id");
    expect(to.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/auth/hevy/callback`);
    expect(state).toMatch(/^[\w-]{43}$/);
    expect((await new Browser().begin("hevy")).state).not.toBe(state);
  });
  it("swaps the code for tokens and stores them encrypted", async () => {
    const b = new Browser();
    expect((await b.connect("hevy")).location).toBe("/?notice=signed_in");
    expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toEqual({ grant_type: "authorization_code", code: "one-time-code", client_id: "hevy-id", client_secret: "hevy-secret" });
    const [row] = await rows("SELECT * FROM connections");
    expect(row).toMatchObject({ provider: "hevy", external_id: "hevy-user-1" });
    expect(row.expires_at).toBeGreaterThan(Date.now() + 3_500_000);
    const everything = JSON.stringify([await rows("SELECT * FROM users"), await rows("SELECT * FROM connections"), await rows("SELECT * FROM sessions")]);
    for (const secret of ["hevy-access", "hevy-refresh", "jane", b.cookies.get("__Host-session")!]) expect(everything).not.toContain(secret);
    const signedIn = (await b.send("/")).text;
    expect(signedIn).toContain("/sign-out");
    expect(signedIn).toContain("<h1>Now connect intervals.icu</h1>");
    await b.connect("intervals");
    expect((await b.send("/settings")).text).toContain("<h1>Settings</h1>");
  });
  it("sets protected cookies", async () => {
    const b = new Browser(), { state } = await b.begin("hevy");
    const cookies = (await b.send(`/auth/hevy/callback?code=c&state=${state}`)).headers.getSetCookie();
    const session = cookies.find(c => c.startsWith("__Host-session="))!;
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(session).toContain(flag);
  });
  it("refuses a missing, wrong or reused state without calling Hevy", async () => {
    const b = new Browser(), { state } = await b.begin("hevy");
    expect((await new Browser().send(`/auth/hevy/callback?code=c&state=${state}`)).location).toBe("/?notice=expired");
    expect((await b.send("/auth/hevy/callback?code=c&state=wrong")).location).toBe("/?notice=expired");
    expect((await b.send(`/auth/hevy/callback?code=c&state=${state}`)).location).toBe("/?notice=expired");
    expect(calls).toHaveLength(0);
  });
  it("handles cancelling and failures", async () => {
    const b = new Browser(), { state } = await b.begin("hevy");
    expect((await b.send(`/auth/hevy/callback?error=access_denied&state=${state}`)).location).toBe("/?notice=cancelled");
    for (const bad of [() => new Response("no", { status: 400 }), () => new Response("<html>"), () => Response.json({ access_token: "x" }), () => new Response("x".repeat(100_000))]) {
      reply = bad;
      expect((await b.connect("hevy")).location).toBe("/?notice=failed");
    }
    expect(await rows("SELECT * FROM users")).toHaveLength(0);
  });
  it("recognises the same person and keeps different people apart", async () => {
    await new Browser().connect("hevy"); await new Browser().connect("hevy");
    expect(await rows("SELECT * FROM users")).toHaveLength(1);
    reply = () => hevyTokens("hevy-user-2");
    await new Browser().connect("hevy");
    expect(await rows("SELECT * FROM users")).toHaveLength(2);
  });
});

describe("connecting intervals.icu", () => {
  it("needs a Hevy sign-in first", async () => {
    expect((await new Browser().send("/auth/intervals")).location).toBe("/?notice=sign_in_first");
  });
  it("asks for read-only calendar access and connects", async () => {
    const b = new Browser(); await b.connect("hevy");
    expect((await b.begin("intervals")).to.searchParams.get("scope")).toBe("CALENDAR:READ");
    expect((await b.connect("intervals")).location).toBe("/sessions?notice=connected");
    expect(await rows("SELECT external_id FROM connections WHERE provider = 'intervals'")).toEqual([{ external_id: "2049151" }]);
    expect((await b.send("/settings")).text).toContain("/disconnect/intervals");
  });
  it("refuses a grant without calendar access", async () => {
    const b = new Browser(); await b.connect("hevy");
    reply = () => icuTokens("ACTIVITY:READ");
    expect((await b.connect("intervals")).location).toBe("/?notice=failed");
  });
  it("disconnects at intervals.icu and here, even if intervals.icu is down", async () => {
    const b = new Browser(); await b.connect("hevy"); await b.connect("intervals");
    reply = () => new Response(null, { status: 500 });
    expect((await b.post("/disconnect/intervals")).location).toBe("/?notice=intervals_disconnected");
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: "https://intervals.icu/api/v1/disconnect-app", auth: "Bearer icu-access" });
    expect(await rows("SELECT provider FROM connections")).toEqual([{ provider: "hevy" }]);
  });
});

describe("account controls", () => {
  it("blocks requests from other sites", async () => {
    const b = new Browser(); await b.connect("hevy");
    for (const path of ["/sign-out", "/disconnect/intervals", "/account/delete"]) {
      expect((await b.post(path, "https://evil.test")).status).toBe(403);
      expect((await b.send(path, { method: "POST" })).status).toBe(403);
      expect((await b.send(path)).status).toBe(404);
    }
    expect((await b.post("/demo", "https://evil.test", { text: "- Squat 3×5" })).status).toBe(403);
    expect(await rows("SELECT * FROM users")).toHaveLength(1);
  });
  it("ends the session on sign-out, even for a copied cookie", async () => {
    const b = new Browser(); await b.connect("hevy");
    const copy = new Browser(); copy.cookies = new Map(b.cookies);
    await b.post("/sign-out");
    expect((await copy.send("/")).text).not.toContain("/sign-out");
  });
  it("leaves nothing behind in any table when an account is deleted", async () => {
    hevyAccount([tuesday(), friday]); const b = await matched(), db = await mf.getD1Database("DB");
    await b.post("/sessions", ORIGIN, (await preview(b)).form); await b.post("/auto-sync", ORIGIN, { on: "1" });
    await db.batch(["INSERT INTO done SELECT id, '9', '2027-01-01' FROM users", "INSERT INTO edits SELECT id, '9', '2027-01-01', 'x', 'x' FROM users", "INSERT INTO checked SELECT id, '9', '2027-01-01', 'x' FROM users"].map(sql => db.prepare(sql)));
    const counts = async () => Object.fromEntries(await Promise.all((await tables()).map(async name => [name, (await rows(`SELECT count(*) AS n FROM ${name}`))[0].n])));
    expect(Object.values(await counts()).every(n => Number(n) > 0)).toBe(true);
    await b.post("/account/delete");
    expect(Object.values(await counts()).every(n => n === 0)).toBe(true);
  });
  it("deletes everything, and only for that person", async () => {
    const a = new Browser(), other = new Browser();
    await a.connect("hevy"); await a.connect("intervals");
    reply = () => hevyTokens("hevy-user-2"); await other.connect("hevy");
    expect((await a.post("/account/delete")).location).toBe("/?notice=deleted");
    expect(await rows("SELECT hevy_user_id FROM users")).toEqual([{ hevy_user_id: "hevy-user-2" }]);
    expect(await rows("SELECT * FROM connections")).toHaveLength(1);
    expect(await rows("SELECT * FROM sessions")).toHaveLength(1);
  });
});

describe("hostile input", () => {
  const BAD = `"><img src=x onerror=1>'`, escaped = (page: string) => { expect(page).not.toContain("<img src=x"); return page; };

  it("never puts text from a calendar, Hevy or a form on a page unescaped", async () => {
    const lines = `- Squat ${BAD} 100 kg 3×5, tight ${BAD}\n- ${BAD} 20 kg 3×5\n- Row 60 3×5 ${BAD}\n- Pull-ups 3×8`;
    const hevy = hevyAccount([gym(lines, { name: BAD }), gym(lines, { id: 2, name: `B ${BAD}`, start_date_local: "2027-01-06T00:00:00" }), gym(lines, { id: `3 ${BAD}`, start_date_local: "2027-01-07T00:00:00" })], { limit: 1 });
    const templates = [...TEMPLATES, { id: "CUSTOM01", title: `Squat ${BAD}`, type: "weight_reps" }, { id: `C2 ${BAD}`, title: `Squat two ${BAD}`, type: "weight_reps" }, { id: "CUSTOM03", title: `Hold ${BAD}`, type: "duration" }], account = reply;
    reply = call => new URL(call.url).pathname === "/v1/exercise_templates" ? Response.json({ page: 1, page_count: 1, exercise_templates: templates }) : account(call);
    for (const id of ["theirs", `R2 ${BAD}`]) hevy.routines.push({ id, title: `Mine ${BAD}`, folder_id: null, created_at: "2026-12-01T00:00:00Z", exercises: [] });
    const b = await matched(), db = await mf.getD1Database("DB");
    await db.prepare("INSERT INTO matches SELECT id, ?, 'weight', 'CUSTOM01', ?, 0 FROM users").bind(`x ${BAD}`, `Squat ${BAD}`).run();
    for (const path of ["/sessions", "/sessions?event=2", `/sessions?event=${encodeURIComponent(`3 ${BAD}`)}`, `/sessions?event=${encodeURIComponent(BAD)}&notice=${encodeURIComponent(BAD)}`, "/settings", "/try", `/try/sent?notice=${encodeURIComponent(BAD)}`, `/${encodeURIComponent(BAD)}`]) escaped((await b.send(path)).text);
    const opened = async () => (await b.send("/sessions?event=1")).text;
    expect(await opened()).toContain("onerror"); // The text is there, as text.
    expect(escaped((await b.post("/sessions", ORIGIN, { ...fields(await opened()), do: "save", "other-0": `Hold ${BAD}` })).text)).toContain("can&#39;t hold a weight in Hevy");
    const attempts: Record<string, string>[] = [{ do: "save", "line-0": `Squat ${BAD} 90 kg 3×5`, "pick-0": BAD, "other-0": BAD }, { do: "save", "sets-0": BAD, "weight-0": BAD, "notes-0": BAD, "warmup-0": BAD, "other-1": BAD }, { do: "save", "name-new": BAD, "sets-new": BAD }, { do: BAD, remove: BAD }, { do: "send", hash: BAD }, { do: "send", routine: BAD }];
    for (const more of attempts) escaped((await b.post("/sessions", ORIGIN, { ...fields(await opened()), ...more })).text);
    const text = `- Squat 100 kg 3×5, ${BAD}\n- ${BAD} 3×5`;
    escaped((await b.post("/try", ORIGIN, { text })).text);
    escaped((await b.post("/try", ORIGIN, { text: `- Squat 100 kg 3×5, ${BAD}`, do: "send", hash: "" })).text);
    escaped((await b.post("/demo", ORIGIN, { text: `${text}\n- Row 60 3×5 ${BAD}\n- ${"x".repeat(400)}${BAD}` })).text);

    // The same once Hevy is full, once it's sent, and once something else is next.
    hevy.events = [gym("- Squat 100 kg 3×5", { name: BAD }), gym(`- Squat 90 kg 3×5\n- ${"x".repeat(400)}${BAD}`, { id: 2, name: `B ${BAD}`, start_date_local: "2027-01-06T00:00:00" })];
    const ready = (await preview(b)).form, full = escaped((await b.post("/sessions", ORIGIN, ready)).text);
    expect(full).toContain('value="theirs"');
    await b.post("/sessions", ORIGIN, { ...ready, routine: "theirs" });
    const sent = escaped((await b.send("/sessions?event=1")).text), next = escaped((await b.send("/sessions?event=2")).text);
    expect(sent).toContain("ready to start"); expect(next).toContain("This replaces “"); expect(next).toContain("Not included");
    await b.post("/auto-sync", ORIGIN, { on: "1" });
    expect(escaped((await b.send("/sessions?event=2")).text)).toContain("Goes to Hevy after");
  });


  it("slows down anyone sending far more requests than a person would, without affecting others", async () => {
    await restart(configured, 5);
    hevyAccount([tuesday()]); const b = await connected(), other = new Browser();
    const statuses: number[] = []; for (let i = 0; i < 7; i++) statuses.push((await b.post("/sessions", ORIGIN, { event: "1", do: "save" })).status);
    expect(statuses.slice(-2)).toEqual([429, 429]); expect(statuses[0]).toBe(200);
    calls = []; expect((await b.post("/sessions", ORIGIN, { event: "1", do: "send" })).text).toContain("wait a minute"); expect(calls).toEqual([]);
    expect((await b.send("/sessions")).status).toBe(200);
    // Guessing sign-in codes would otherwise reach Hevy with this app's name on it.
    const { state } = await other.begin("hevy"); for (let i = 0; i < 6; i++) { other.cookies.set("__Host-oauth-hevy", state); await other.send(`/auth/hevy/callback?code=guess&state=${state}`); }
    expect(calls.filter(({ url }) => url === "https://hevy.com/api/token").length).toBeLessThanOrEqual(5);
  });

  it("ends the old session when someone signs in again", async () => {
    const b = new Browser(); await b.connect("hevy"); const before = new Browser(); before.cookies = new Map(b.cookies);
    await b.connect("hevy");
    expect((await b.send("/settings")).status).toBe(200); expect((await before.send("/settings")).status).toBe(303);
  });
});

describe("planning with an AI assistant", () => {
  it("is open to everyone, linked from the home page, and calls no one", async () => {
    const page = await new Browser().send("/plan-with-ai");
    expect(page.status).toBe(200); expect(page.text).toContain("Squat 100 kg 3×5, wu 40×10, 70×5"); expect(page.text.split("<script")).toHaveLength(2);
    expect((await new Browser().send("/")).text).toContain('href="/plan-with-ai"');
    expect(calls).toEqual([]);
  });
});

describe("counting use", () => {
  it("counts visits, sign-ins and leaving, with nothing that says who", async () => {
    const b = new Browser();
    await b.send("/"); await b.send("/demo"); await b.post("/demo", ORIGIN, { done: "1" });
    await b.connect("hevy"); await b.connect("intervals"); await b.post("/sign-out"); await b.connect("hevy"); await b.post("/account/delete");
    await b.send("/"); await b.send("/?notice=deleted");
    expect(await counted()).toEqual(["home", "demo", "demo_sent", "hevy_start", "joined", "calendar_done", "hevy_start", "returned", "left", "home"]);
    for (const point of await points()) expect(point).toEqual({ indexes: point.blobs, blobs: [expect.stringMatching(/^[a-z_]+$/)] });
  });
  it("leaves out bots, link previews and pages loaded just in case", async () => {
    const b = new Browser();
    for (const agent of ["Googlebot/2.1", "curl/8.7", "Slackbot-LinkExpanding 1.0", "WhatsApp/2.23 (preview)", ""]) await b.send("/", { headers: { "User-Agent": agent } });
    await b.send("/", { headers: { "Sec-Purpose": "prefetch" } }); await b.send("/demo", { method: "HEAD" });
    expect(await counted()).toEqual([]);
  });
});

describe("clean-up and page safety", () => {
  it("shows the contact email on the privacy page", async () => {
    await restart({ CONTACT_EMAIL: "hello@planner.test" });
    const { text } = await new Browser().send("/privacy");
    expect(text).toContain('To get in touch, email <a href="mailto:hello@planner.test"'); expect(text.indexOf("In short")).toBeLessThan(text.indexOf("What's stored"));
    // What the ICO says a notice has to cover, so an edit can't quietly drop one.
    for (const must of ["Dan Wong", "Article 6(1)(b)", "Article 6(1)(f)", "right to object", "within 30 days", "Information Commissioner", "outside the UK", "Kept</th>", "Counting use", "no name, ID or internet address", "nothing from your plan or from Hevy", "When you joined"]) expect(text, must).toContain(must);
  });
  it("says it's a beta and offers a way to send feedback on every page, even when something has gone wrong", async () => {
    for (const path of ["/", "/demo", "/privacy", "/plan-with-ai", "/nothing-here"]) {
      const { text } = await new Browser().send(path);
      expect(text, path).toContain("<span>Beta</span>"); expect(text, path).toContain('<a href="https://github.com/danoreowong/workout-planner/issues">Send feedback</a>');
    }
    await restart({ CONTACT_EMAIL: "hello@planner.test" });
    expect((await new Browser().send("/")).text).toContain('<a href="mailto:hello@planner.test?subject=Workout%20Planner%20feedback">Send feedback</a>');
  });
  it("removes expired sessions and accounts unused for a year", async () => {
    const b = new Browser(); await b.connect("hevy");
    const db = await mf.getD1Database("DB"), old = Date.now() - 366 * 86_400_000;
    await db.prepare("INSERT INTO users VALUES ('old', 'old-hevy', ?, ?)").bind(old, old).run();
    await db.prepare("INSERT INTO sessions VALUES ('expired', (SELECT id FROM users WHERE id != 'old'), 1)").run();
    await (await mf.getWorker()).scheduled({ cron: "17 3 * * *" });
    expect(await rows("SELECT hevy_user_id FROM users")).toEqual([{ hevy_user_id: "hevy-user-1" }]);
    expect(await rows("SELECT * FROM sessions")).toHaveLength(1);
  });
  it("gives styles, logo and font an address that changes with their content, so pages never use an old copy", async () => {
    const b = new Browser(), home = await b.send("/");
    const paths = [...home.text.matchAll(/(?:href|src)="(\/(?:style\.css|logo\.svg|font\.woff2)\?v=\w+)"/g)].map(m => m[1]);
    expect(new Set(paths).size).toBe(3);
    for (const path of paths) expect((await b.send(path)).headers.get("Cache-Control")).toContain("immutable");
    const css = await b.send(paths.find(p => p.startsWith("/style"))!);
    expect(css.text).toContain(paths.find(p => p.startsWith("/font"))!);
    expect((await b.send("/style.css?v=old")).headers.get("Cache-Control")).toBe("no-cache");
    expect(home.headers.get("Content-Security-Policy")).toContain("font-src 'self'");
    const logo = await b.send("/logo.svg");
    expect(logo.headers.get("Content-Type")).toBe("image/svg+xml"); expect(logo.text).toMatch(/^<svg /);
    expect(home.text).toMatch(/<link rel="icon" type="image\/svg\+xml" href="\/logo\.svg\?v=\w+">/);
  });
  it("floats every message over the page, with a way to dismiss it", async () => {
    hevyAccount([tuesday()]); const b = await matched(), box = (html: string) => html.match(/<div id="notices" role="status">(.*?)<\/div>\n?<\/div>|<div id="notices" role="status">(.*)<\/div>/)![0];
    for (const [path, says, brief] of [["/?notice=signed_out", "You're signed out.", true], ["/?notice=expired", "Please try again", false], ["/sessions?notice=sent", "Sent to Hevy.", true], ["/sessions?notice=unknown", "didn't confirm", false], ["/settings?notice=forgotten", "Forgotten.", true]] as const) {
      const who = path.startsWith("/?") ? new Browser() : b, html = (await who.send(path)).text, notice = box(html);
      expect(notice, path).toContain(says); expect(notice).toContain('aria-label="Dismiss"'); expect(notice.includes("data-brief"), path).toBe(brief); expect(html.slice(html.indexOf("<main>"))).not.toContain(says);
    }
    expect((await b.send("/sessions")).text).toContain('<div id="notices" role="status"></div>');
  });
  it("ignores unknown notices and sets security headers", async () => {
    const r = await new Browser().send("/?notice=%3Cscript%3E");
    expect(r.text.split("<script")).toHaveLength(2);
    expect(r.text).not.toContain('class="notice"');
    expect(r.headers.get("Content-Security-Policy")).toContain("default-src 'none'; script-src 'self'; connect-src 'self'"); // The site's own file, and nothing written into a page.
    expect(r.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(r.headers.get("Cache-Control")).toBe("no-store");
  });
});

const TEMPLATES = [
  { id: "SQUAT001", title: "Squat (Barbell)", type: "weight_reps" }, { id: "PULLUP01", title: "Pull Up", type: "reps_only" },
  { id: "PULLUP02", title: "Pull Up (Weighted)", type: "bodyweight_weighted" }, { id: "BSSBAR01", title: "Bulgarian Split Squat (Barbell)", type: "weight_reps" },
  { id: "BSSDB001", title: "Bulgarian Split Squat (Dumbbell)", type: "weight_reps" }, { id: "PLANK001", title: "Plank", type: "duration" },
];
const gym = (description: string, more = {}) => ({ id: 1, category: "WORKOUT", type: "WeightTraining", name: "Strength A", start_date_local: "2027-01-05T00:00:00", moving_time: 2400, description, ...more });
function serve(events: unknown[], templates = TEMPLATES) {
  reply = call => {
    const url = new URL(call.url);
    if (url.hostname === "intervals.icu" && url.pathname.endsWith("/events")) return Response.json(events);
    if (url.pathname === "/v1/exercise_templates") {
      const page = Number(url.searchParams.get("page"));
      return Response.json({ page, page_count: 2, exercise_templates: page === 1 ? templates.slice(0, 3) : templates.slice(3) });
    }
    if (url.pathname === "/v1/workouts") return Response.json({ workouts: [{ exercises: [{ exercise_template_id: "BSSDB001" }] }] });
    return standard(call);
  };
}
async function connected() {
  const b = new Browser(); await b.connect("hevy"); await b.connect("intervals"); calls = [];
  return b;
}

describe("your gym sessions", () => {
  it("lists planned gym sessions, soonest first, and nothing else on the calendar", async () => {
    serve([gym("- Squat 60 kg 3×5", { id: 5, name: "Later", start_date_local: "2027-01-09T00:00:00" }), gym("- Squat 100 kg 3×5\n- Squat 100 3×5"), gym("", { type: "Ride", name: "Sweet spot" }), gym("", { category: "NOTE", name: "A note" })]);
    const page = (await (await connected()).send("/sessions")).text;
    expect(page.indexOf("Strength A")).toBeGreaterThan(0);
    expect(page.indexOf("Later")).toBeGreaterThan(page.indexOf("Strength A"));
    expect(page).not.toContain("Sweet spot"); expect(page).not.toContain("A note");
    expect(page).toContain("Tue 5 Jan");
    expect(words(page)).toContain("3 × 5 100 kg");
    expect(page).toContain("There is a number with no unit"); expect(page).toContain("1 thing to check first");
    const asked = new URL(calls.find(c => c.url.includes("/events"))!.url);
    expect(asked.pathname).toBe("/api/v1/athlete/0/events");
    expect(Date.parse(asked.searchParams.get("newest")!) - Date.parse(asked.searchParams.get("oldest")!)).toBe(14 * 86_400_000);
  });
  it("fills in clear exercises, asks about the rest, and remembers them once the session is sent", async () => {
    const hevy = hevyAccount([gym("- Squat 60 kg 3×5\n- Pull-ups 3×5\n- Pull-ups +10 kg 3×5\n- Cossack squat 12 kg 2×6")]);
    const b = await connected(), { page, form } = await preview(b);
    expect(page).toContain("<b>Squat (Barbell)</b>"); expect(page).toContain("<b>Pull Up</b>"); expect(page).toContain("<b>Pull Up (Weighted)</b>");
    expect(page).toContain("What is “Cossack squat” in Hevy?"); expect(page).not.toContain(" selected"); expect(await rows("SELECT * FROM matches")).toEqual([]);
    const row = { "pick-3": "" };
    const unanswered = await b.post("/sessions", ORIGIN, { ...form, ...row, "other-3": "" });
    expect(unanswered.text).toContain("One exercise needs an answer"); expect(hevy.writes).toEqual([]);
    // One tap: the answer and the send together.
    const sent = await b.post("/sessions", ORIGIN, { ...form, ...row, "other-3": "squat (barbell)" });
    expect(sent.location).toBe("/sessions?event=1&notice=sent"); expect(hevy.routines[0].exercises).toHaveLength(4);
    expect(await rows("SELECT name_key, kind, template_id FROM matches ORDER BY name_key, kind")).toEqual([
      { name_key: "cossack squat", kind: "weight", template_id: "SQUAT001" }, { name_key: "pull up", kind: "reps", template_id: "PULLUP01" }, { name_key: "pull up", kind: "weight", template_id: "PULLUP02" }, { name_key: "squat", kind: "weight", template_id: "SQUAT001" },
    ]);
    calls = []; await b.send("/sessions"); expect(calls.some(call => call.url.includes("exercise_templates"))).toBe(false);
    expect((await b.send("/sessions")).text).not.toContain("/matches/forget"); // Only in settings: there's nothing to do with it on the way to a session.
    const settings = (await b.send("/settings")).text;
    expect(settings).toContain("“squat” is <b>Squat (Barbell)</b>"); expect(settings).toContain("“pull up” no weight is <b>Pull Up</b>"); expect(settings).toContain("“pull up” with weight is <b>Pull Up (Weighted)</b>");
    expect((await b.post("/matches/forget", ORIGIN, { key: "squat", kind: "weight" })).location).toBe("/settings?notice=forgotten");
    expect((await b.send("/settings?notice=forgotten")).text).not.toContain("“squat”");
    await b.post("/account/delete"); expect(await rows("SELECT * FROM matches")).toEqual([]);
  });
  it("only saves real exercises that fit the sets", async () => {
    hevyAccount([gym("- Pull-ups +10 kg 3×5")]);
    const b = await connected(), { form } = await preview(b), row = { ...form, do: "save" };
    for (const [choice, why] of [[{ "pick-0": "PULLUP01" }, "Pull Up can&#39;t hold a weight"], [{ "pick-0": "MADEUP01" }, "isn&#39;t the name of an exercise"], [{ "other-0": "Nonsense" }, "isn&#39;t the name of an exercise"]] as const) {
      const { text } = await b.post("/sessions", ORIGIN, { ...row, ...choice }); expect(text).toContain("couldn't be saved yet"); expect(text).toContain(why); expect(text).toContain('id="other-0" name="other-0"');
    }
    // Anything close is offered, so nobody has to know the exact name.
    const near = (await b.post("/sessions", ORIGIN, { ...row, "other-0": "weighted pullup" })).text; expect(near).toContain('<option value="PULLUP02">');
    expect((await b.post("/sessions", "https://elsewhere.test", { ...row, "pick-0": "PULLUP02" })).status).toBe(403);
    expect(await rows("SELECT * FROM matches")).toEqual([]);
  });
  it("says so when there's nothing planned, and needs both connections", async () => {
    serve([]);
    const b = await connected();
    expect((await b.send("/sessions")).text).toContain("no gym sessions on your intervals.icu calendar");
    expect((await new Browser().send("/sessions")).location).toBe("/?notice=sign_in_first");
    await b.post("/disconnect/intervals");
    expect((await b.send("/sessions")).location).toBe("/");
  });
  it("offers a way back when access has ended, and says when a service is down", async () => {
    const b = await connected();
    reply = () => new Response(null, { status: 401 });
    expect((await b.send("/sessions")).text).toContain('href="/auth/intervals"');
    reply = () => new Response(null, { status: 503 });
    expect((await b.send("/sessions")).status).toBe(502);
    serve([gym("- Squat 60 kg 3×5")]);
    const working = reply;
    reply = call => call.url.includes("hevyapp.com") ? new Response(null, { status: 401 }) : working(call);
    expect((await b.send("/sessions")).text).toContain('href="/auth/hevy"');
  });
});

describe("renewing the Hevy token", () => {
  const expire = async () => (await mf.getD1Database("DB")).prepare("UPDATE connections SET expires_at = 1 WHERE provider = 'hevy'").run();
  const renewals = () => calls.filter(c => c.url === "https://hevy.com/api/token");
  it("uses each refresh token once, even when pages load together, and saves the new one encrypted", async () => {
    const b = await connected(); await expire();
    serve([gym("- Squat 60 kg 3×5")]);
    const working = reply;
    reply = call => call.url === "https://hevy.com/api/token" ? Response.json({ access_token: "hevy-access-2", refresh_token: "hevy-refresh-2", expires_in: 3600, user_id: "hevy-user-1" }) : working(call);
    const pages = await Promise.all([b.send("/sessions"), b.send("/sessions"), b.send("/sessions")]);
    expect(pages.map(p => p.status)).toEqual([200, 200, 200]);
    expect(renewals()).toHaveLength(1);
    expect(Object.fromEntries(new URLSearchParams(renewals()[0].body))).toEqual({ grant_type: "refresh_token", refresh_token: "hevy-refresh", client_id: "hevy-id", client_secret: "hevy-secret" });
    expect(new Set(calls.filter(c => c.url.includes("hevyapp.com")).map(c => c.auth))).toEqual(new Set(["Bearer hevy-access-2"]));
    expect(JSON.stringify(await rows("SELECT * FROM connections"))).not.toContain("hevy-refresh");
    await expire(); await b.send("/sessions");
    expect(new URLSearchParams(renewals()[1].body).get("refresh_token")).toBe("hevy-refresh-2");
  });
  it("asks the person to connect again when Hevy refuses, and keeps their account", async () => {
    const b = await connected(); await expire();
    serve([gym("- Squat 60 kg 3×5")]);
    const working = reply;
    reply = call => call.url === "https://hevy.com/api/token" ? Response.json({ error: "invalid_grant" }, { status: 400 }) : working(call);
    expect((await b.send("/sessions")).text).toContain("Connect Hevy again");
    expect(await rows("SELECT provider FROM connections")).toEqual([{ provider: "intervals" }]); // The dead tokens go straight away.
    expect((await b.send("/sessions")).text).toContain("Connect Hevy again");
    const db = await mf.getD1Database("DB"), clean = async (days: number) => { await db.prepare("UPDATE users SET last_seen_at = ?").bind(Date.now() - days * 86_400_000).run(); await (await mf.getWorker()).scheduled({ cron: "17 3 * * *" }); };
    await clean(29); expect(await rows("SELECT * FROM users")).toHaveLength(1);
    await clean(31); expect(await rows("SELECT * FROM users")).toHaveLength(0);
  });
  it("keeps the tokens when Hevy's answer doesn't say access has ended", async () => {
    const b = await connected(); await expire(); serve([gym("- Squat 60 kg 3×5")]);
    const working = reply; reply = call => call.url === "https://hevy.com/api/token" ? new Response("Bad request", { status: 400 }) : working(call);
    expect((await b.send("/sessions")).text).toContain("Connect Hevy again");
    expect(await rows("SELECT * FROM connections")).toHaveLength(2);
  });
});

/** A stand-in for Hevy that keeps routines, so a test can see exactly what was written where. */
function hevyAccount(events: unknown[], { limit = Infinity, workouts = [] as unknown[] } = {}) {
  type Routine = { id: string; title: string; folder_id: number | null; created_at: string; notes?: string; exercises: Record<string, unknown>[] };
  const state = { events, routines: [] as Routine[], folders: [] as { id: number; title: string }[], writes: [] as string[], workouts, breakNextCreate: false };
  serve(events);
  const base = reply;
  reply = call => {
    const url = new URL(call.url), id = url.pathname.match(/^\/v1\/routines\/(.+)$/)?.[1];
    if (url.pathname.endsWith("/events")) return Response.json(state.events);
    if (url.hostname !== "api.hevyapp.com") return base(call);
    if (url.pathname === "/v1/workouts") return Response.json({ workouts: state.workouts });
    if (call.method !== "GET") state.writes.push(`${call.method} ${url.pathname}`);
    // The live API refuses this, although its docs call the field nullable.
    if (call.method !== "GET" && call.body.includes('"rep_range":null')) return Response.json({ error: "Expected object, received null" }, { status: 400 });
    if (url.pathname === "/v1/routine_folders") {
      if (call.method === "GET") return Response.json({ page: 1, page_count: 1, routine_folders: state.folders });
      const folder = { id: 40 + state.folders.length, title: JSON.parse(call.body).routine_folder.title }; state.folders.push(folder);
      return Response.json(folder, { status: 201 });
    }
    if (url.pathname === "/v1/routines") {
      if (call.method === "GET") return Response.json({ page: 1, page_count: 1, routines: state.routines });
      if (state.routines.length >= limit) return Response.json({ error: "routine-limit-exceeded", message: "Free accounts…" }, { status: 403 });
      const routine = { ...JSON.parse(call.body).routine, id: `routine-${state.routines.length + 1}`, created_at: new Date().toISOString() }; state.routines.unshift(routine);
      if (state.breakNextCreate) { state.breakNextCreate = false; return new Response(null, { status: 503 }); }
      return Response.json({ routine }, { status: 201 });
    }
    const routine = state.routines.find(r => r.id === id);
    if (!routine) return id ? Response.json({ error: "not-found" }, { status: 404 }) : base(call);
    if (call.method === "PUT") Object.assign(routine, JSON.parse(call.body).routine);
    return Response.json({ routine });
  };
  return state;
}
const tuesday = (description = "- Squat 100 kg 3×5, stay tight\n- Pull-ups 3×8–10") => gym(description);
const friday = gym("- Squat 80 kg 3×8", { id: 2, name: "Strength B", start_date_local: "2027-01-08T00:00:00" });
async function matched() {
  const b = await connected(), db = await mf.getD1Database("DB");
  await db.batch([["squat", "weight", "SQUAT001", "Squat (Barbell)"], ["pull up", "reps", "PULLUP01", "Pull Up"]].map(row => db.prepare("INSERT INTO matches SELECT id, ?, ?, ?, ?, 0 FROM users").bind(...row)));
  calls = []; return b;
}
const fields = (page: string) => Object.fromEntries(["event", "seen", "hash"].map(name => [name, page.match(new RegExp(`name="${name}" value="(\\w*)"`))?.[1] ?? ""]));
async function preview(b: Browser, event = "1") {
  const page = (await b.send(`/sessions?event=${event}`)).text;
  return { page, form: { ...fields(page), do: "send" } as Record<string, string> };
}

describe("sending a session to Hevy", () => {
  it("shows what will be written, then writes exactly that and nothing else", async () => {
    const hevy = hevyAccount([tuesday(), friday]), b = await matched();
    const { page, form } = await preview(b);
    expect(page).toContain("<h3>Strength A</h3>"); expect(page).toContain("new routine in a Hevy folder"); expect(page).not.toContain("last time");
    expect(hevy.writes).toEqual([]);
    const sent = await b.post("/sessions", ORIGIN, form);
    expect(sent.location).toBe("/sessions?event=1&notice=sent");
    expect(hevy.writes).toEqual(["POST /v1/routine_folders", "POST /v1/routines"]);
    expect(hevy.folders).toEqual([{ id: 40, title: "Up next" }]);
    const none = { distance_meters: null, duration_seconds: null, custom_metric: null };
    expect(hevy.routines).toEqual([{
      id: "routine-1", created_at: expect.any(String), title: "Strength A – Tue 5 Jan", folder_id: 40, notes: "~40 min\nSynced from intervals.icu, 5 Jan",
      exercises: [
        { exercise_template_id: "SQUAT001", superset_id: null, rest_seconds: 120, pinned_notes: [{ content: "stay tight" }], sets: Array(3).fill({ type: "normal", weight_kg: 100, reps: 5, ...none }) },
        { exercise_template_id: "PULLUP01", superset_id: null, rest_seconds: 120, pinned_notes: [], sets: Array(3).fill({ type: "normal", weight_kg: null, reps: null, rep_range: { start: 8, end: 10 }, ...none }) },
      ],
    }]);
    const list = (await b.send(sent.location!)).text;
    expect(list).toContain("In Hevy, ready to start"); expect(list).toContain("Not in Hevy yet");
    expect(JSON.stringify(await rows("SELECT * FROM slots"))).not.toContain("Strength");
  });
  it("reuses the same routine for the next session and leaves other routines alone", async () => {
    const hevy = hevyAccount([tuesday(), friday]), b = await matched();
    hevy.routines.push({ id: "my-own", title: "Strength A – Tue 5 Jan", folder_id: null, created_at: "2026-01-01T00:00:00Z", exercises: [] });
    await b.post("/sessions", ORIGIN, (await preview(b)).form);
    hevy.routines[0].folder_id = 7; // moved to another folder in Hevy
    const next = await preview(b, "2");
    expect(next.page).toContain("This replaces “Strength A – Tue 5 Jan”"); expect(next.page).not.toContain("You've changed this routine");
    await b.post("/sessions", ORIGIN, next.form);
    expect(hevy.writes.at(-1)).toBe(`PUT /v1/routines/${hevy.routines[0].id}`);
    expect(hevy.routines.map(r => [r.id, r.title, r.folder_id])).toEqual([["routine-2", "Strength B – Fri 8 Jan", 7], ["my-own", "Strength A – Tue 5 Jan", null]]);
  });
  it("won't send something the person hasn't seen", async () => {
    const hevy = hevyAccount([tuesday()]), b = await matched();
    const { form } = await preview(b);
    hevy.events = [tuesday("- Squat 200 kg 3×5")];
    const refused = await b.post("/sessions", ORIGIN, form);
    expect(refused.text).toContain("changed while you were looking"); expect(words(refused.text)).toContain("3 × 5 200 kg");
    hevy.events = [];
    expect((await b.post("/sessions", ORIGIN, form)).location).toBe("/sessions?notice=not_ready");
    expect((await b.post("/sessions", "https://elsewhere.test", form)).status).toBe(403);
    expect(hevy.writes).toEqual([]);
  });
  it("updates the routine when the plan changes, and warns first if it was edited in Hevy", async () => {
    const hevy = hevyAccount([tuesday()]), b = await matched();
    await b.post("/sessions", ORIGIN, (await preview(b)).form);
    hevy.events = [tuesday("- Squat 105 kg 3×5")];
    expect((await b.send("/sessions")).text).toContain("Changed since it went to Hevy");
    expect((await preview(b)).page).not.toContain("You've changed this routine");
    hevy.routines[0].exercises[0].rest_seconds = 300;
    const { page, form } = await preview(b);
    expect(page).toContain("You've changed this routine in Hevy"); expect(page).toContain("Update in Hevy");
    await b.post("/sessions", ORIGIN, form);
    expect(hevy.routines).toHaveLength(1);
    expect(hevy.routines[0].exercises).toHaveLength(1);
    expect((await b.send("/sessions")).text).toContain("In Hevy, ready to start");
  });
  it("points out numbers far from the last workout, and lines that were left out", async () => {
    const last = { exercises: [{ exercise_template_id: "SQUAT001", sets: [{ type: "warmup", weight_kg: 60, reps: 10 }, { type: "normal", weight_kg: 100, reps: 5 }] }] };
    hevyAccount([tuesday("- Squat 10 kg 3×5\n- Squat 100 3×5"), friday], { workouts: [last] });
    const b = await matched(), { page } = await preview(b);
    expect(page).toContain("You did 100 kg last time. Is this right?"); expect(page).toContain("This line isn't included yet"); expect(page).toContain('value="Squat 100 3×5"');
    expect((await preview(b, "2")).page).not.toContain("last time");
  });
  it("lets a full free account hand over one routine, and touches only that one", async () => {
    const hevy = hevyAccount([tuesday()], { limit: 4 }), b = await matched();
    for (const n of [1, 2, 3, 4]) hevy.routines.push({ id: `mine-${n}`, title: `Mine ${n}`, folder_id: n, created_at: "2026-01-01T00:00:00Z", exercises: [] });
    const { form } = await preview(b);
    const full = await b.post("/sessions", ORIGIN, form);
    const page = full.text;
    expect(page).toContain("replaced for good"); expect(page).toContain('<option value="mine-3">Mine 3</option>');
    expect((await b.post("/sessions", ORIGIN, { ...form, routine: "" })).text).toContain("Choose one below");
    expect((await b.post("/sessions", ORIGIN, { ...form, routine: "mine-3" })).location).toBe("/sessions?event=1&notice=sent");
    expect(hevy.routines.map(r => [r.id, r.title, r.folder_id])).toEqual([["mine-1", "Mine 1", 1], ["mine-2", "Mine 2", 2], ["mine-3", "Strength A – Tue 5 Jan", 3], ["mine-4", "Mine 4", 4]]);
    expect(hevy.writes.filter(w => w.startsWith("PUT"))).toEqual(["PUT /v1/routines/mine-3"]);
  });
  it("never makes a second routine from a double tap or an answer that got lost", async () => {
    const hevy = hevyAccount([tuesday()]), b = await matched();
    const { form } = await preview(b);
    const taps = await Promise.all([1, 2, 3].map(() => b.post("/sessions", ORIGIN, form)));
    expect(taps.map(t => t.location).filter(l => l === "/sessions?event=1&notice=sent").length).toBeGreaterThanOrEqual(1);
    expect(hevy.routines).toHaveLength(1);

    const other = hevyAccount([tuesday()]); other.breakNextCreate = true;
    await (await mf.getD1Database("DB")).exec("DELETE FROM slots");
    expect((await b.post("/sessions", ORIGIN, form)).text).toContain("Hevy didn't confirm this in time");
    expect((await b.post("/sessions", ORIGIN, form)).text).toContain("already being sent");
    await (await mf.getD1Database("DB")).exec("UPDATE slots SET busy_until = 1");
    expect((await b.post("/sessions", ORIGIN, form)).location).toBe("/sessions?event=1&notice=sent");
    expect(other.routines).toHaveLength(1);
  });
  it("makes a new routine if the old one was deleted in Hevy, and forgets it with the account", async () => {
    const hevy = hevyAccount([tuesday()]), b = await matched();
    await b.post("/sessions", ORIGIN, (await preview(b)).form);
    hevy.routines.length = 0;
    const { page, form } = await preview(b);
    expect(page).toContain("new routine in a Hevy folder");
    await b.post("/sessions", ORIGIN, form);
    expect(hevy.routines).toHaveLength(1); expect(hevy.folders).toHaveLength(1);
    await b.post("/account/delete");
    expect(await rows("SELECT * FROM slots")).toEqual([]);
    expect(hevy.routines).toHaveLength(1);
  });
});

describe("auto-sync", () => {
  const done = (routine_id: string, start = Date.now()) => ({ id: "w1", routine_id, start_time: new Date(start).toISOString(), exercises: [] });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => mf.dispatchFetch(ORIGIN + path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers });
  const fromHevy = (body: unknown = { type: "workout.created", workoutId: "w1", userId: "hevy-user-1" }, secret = "hevy-secret") =>
    post("/webhooks/hevy", body, { "Hevy-Signature": `sha256=${createHmac("sha256", secret).update(JSON.stringify(body)).digest("hex")}` });
  const fromIntervals = (more = {}, secret = "hook-secret") => post("/webhooks/intervals", { secret, events: [{ athlete_id: "2049151", type: "CALENDAR_UPDATED", events: [{ id: 1, type: "WeightTraining" }], deleted_events: [], ...more }] });
  const state = async () => (await rows("SELECT auto, due_at, busy_until, attempts, held, synced_at, synced_day FROM sync"))[0];
  const tick = async () => { await (await mf.getWorker()).scheduled({ cron: "*/5 * * * *" }); };
  // Webhooks answer first and work after, so wait for that work to finish.
  async function settled() { for (let i = 0; i < 200; i++) { const s = await state(); if (!s || (s.due_at === null && s.busy_until === null)) return s; await new Promise(r => setTimeout(r, 10)); } throw new Error("still due"); }
  async function auto(events: unknown[] = [tuesday(), friday]) {
    const hevy = hevyAccount(events), b = await matched();
    await b.post("/sessions", ORIGIN, (await preview(b)).form);
    await b.post("/auto-sync", ORIGIN, { on: "1" });
    hevy.writes = []; calls = [];
    return { hevy, b };
  }

  it("is off until the person turns it on, which needs a first session sent by hand", async () => {
    const hevy = hevyAccount([tuesday(), friday]), b = await matched();
    expect((await b.send("/sessions")).text).not.toContain("Auto-sync</h2>");
    expect((await b.post("/auto-sync", ORIGIN, { on: "1" })).location).toBe("/sessions?notice=send_first");
    expect(await rows("SELECT * FROM sync")).toEqual([]);
    await b.post("/sessions", ORIGIN, (await preview(b)).form);
    expect((await b.send("/sessions")).text).toContain("Turn on auto-sync");
    hevy.events = [tuesday("- Squat 105 kg 3×5"), friday]; hevy.writes = [];
    await fromIntervals(); await tick();
    expect(hevy.writes).toEqual([]);
    await b.post("/auto-sync", ORIGIN, { on: "1" });
    expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
    const page = (await b.send("/sessions")).text;
    expect(page).toContain("Sync now"); expect(page).toContain("Last synced"); expect(page).toContain("just now");
    await b.post("/auto-sync", ORIGIN, { on: "0" }); hevy.writes = [];
    hevy.events = [tuesday(), friday]; await fromIntervals(); await tick(); await b.post("/sync");
    expect(hevy.writes).toEqual([]);
    expect((await counted()).filter(what => /sent|auto/.test(what))).toEqual(["sent", "auto_on", "auto_sent", "auto_off"]);
  });
  it("isn't offered until the webhook secret is set", async () => {
    const { INTERVALS_WEBHOOK_SECRET: _, ...rest } = configured; await restart(rest);
    hevyAccount([tuesday()]); const b = await matched();
    await b.post("/sessions", ORIGIN, (await preview(b)).form);
    expect((await b.send("/sessions")).text).not.toContain("Turn on auto-sync");
    expect((await fromIntervals({}, "")).status).toBe(401);
  });
  it("gives Hevy a few minutes after a workout before putting the next session in", async () => {
    const { hevy, b } = await auto(), saved = Date.now();
    hevy.workouts = [{ ...done("routine-1"), created_at: new Date(saved).toISOString() }];
    await fromHevy(); for (let i = 0; i < 100 && ((await state()).busy_until !== null || (await state()).due_at < saved + 60_000); i++) await new Promise(r => setTimeout(r, 10));
    expect(hevy.writes).toEqual([]);
    const { due_at, attempts, held } = await state(); expect(due_at).toBe(saved + 180_000); expect([attempts, held]).toEqual([0, null]);
    const page = (await b.send("/sessions")).text; expect(page).toContain("<strong>Strength A</strong> is done"); expect(page).toContain("A sync is waiting to run");
    await tick(); expect(hevy.writes).toEqual([]); // Not due yet.
    // Hevy saves what was lifted back to the routine. After that, the next session takes its place.
    hevy.routines[0].exercises[0].notes = "changed by Hevy";
    hevy.workouts = [{ ...done("routine-1"), created_at: new Date(saved - 200_000).toISOString() }];
    await (await mf.getD1Database("DB")).prepare("UPDATE sync SET due_at = 1").run(); await tick();
    expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]); expect(hevy.routines[0].title).toContain("Strength B");
  });
  it("doesn't make someone wait who asks for a sync, or for a workout that had nothing to do with it", async () => {
    const { hevy, b } = await auto(), now = new Date().toISOString();
    hevy.workouts = [{ ...done("another-routine"), created_at: now }]; hevy.events = [tuesday("- Squat 105 kg 3×5"), friday];
    await fromIntervals(); await settled(); expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
    hevy.workouts = [{ ...done("routine-1"), created_at: now }];
    await b.post("/sync"); expect(hevy.writes).toHaveLength(2); expect(hevy.routines[0].title).toContain("Strength B");
  });
  it("follows someone who travels, and starts their day at 3am like auto-sync does", async () => {
    const { b } = await auto(), zone = async () => (await rows("SELECT time_zone FROM sync"))[0].time_zone;
    expect(await zone()).toBe("Europe/London");
    const abroad = new Browser({ country: "JP", timezone: "Asia/Tokyo" }); abroad.cookies = b.cookies; calls = [];
    await abroad.send("/sessions"); expect(await zone()).toBe("Asia/Tokyo");
    const asked = new URL(calls.find(({ url }) => url.includes("/events"))!.url).searchParams.get("oldest");
    expect(asked).toBe(new Date(Date.now() + (9 - 3) * 3_600_000).toISOString().slice(0, 10)); // Japan is 9 hours ahead all year.
    const unknown = new Browser({ country: "GB", timezone: "Not/A zone" }); unknown.cookies = b.cookies;
    await unknown.send("/sessions"); expect(await zone()).toBe("Asia/Tokyo");
  });
  it("isn't held up by someone whose sync keeps failing, and gives up on a sync that never gets to finish", async () => {
    const { hevy } = await auto(), db = await mf.getD1Database("DB"), me = (await rows("SELECT id FROM users"))[0].id;
    // Two people whose last try was cut off partway, due before everyone else.
    for (const id of ["stuck-1", "stuck-2"]) await db.batch([db.prepare("INSERT INTO users VALUES (?1, ?1, 0, ?2)").bind(id, Date.now()), db.prepare("INSERT INTO sync (user_id, auto, time_zone, due_at, busy_until, attempts, synced_day) VALUES (?, 1, 'UTC', 1, 2, 3, '2099-01-01')").bind(id)]);
    const third = (await rows("SELECT * FROM sync WHERE user_id = 'stuck-1'"))[0]; expect(third.attempts).toBe(3);
    hevy.events = [tuesday("- Squat 105 kg 3×5"), friday];
    await db.prepare("UPDATE sync SET due_at = ? WHERE user_id = ?").bind(Date.now() - 1, me).run();
    await tick();
    expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
    await db.prepare("UPDATE sync SET due_at = 1, busy_until = 2, attempts = 8 WHERE user_id = ?").bind(me).run(); await db.prepare("DELETE FROM users WHERE id != ?").bind(me).run(); calls = [];
    await tick();
    expect(await state()).toMatchObject({ held: "failed", due_at: null, attempts: 0 }); expect(calls).toEqual([]);
  });
  it("asks each service for each thing once, so pages stay inside the free plan's processing time", async () => {
    const { hevy, b } = await auto(), asked = () => { const list = calls.map(({ method, url }) => `${method} ${new URL(url).pathname}`).sort(); calls = []; return list; };
    const reads = ["GET /api/v1/athlete/0/events", "GET /v1/routines/routine-1", "GET /v1/workouts"];
    await b.send("/sessions");
    expect(asked()).toEqual(reads);
    hevy.events = [tuesday("- Squat 105 kg 3×5"), friday];
    await fromIntervals(); await settled();
    const wrote = [...reads, reads[1], "PUT /v1/routines/routine-1"].sort(); // Read back after writing, to know what Hevy kept.
    expect(asked()).toEqual(wrote);
    hevy.events = [tuesday("- Squat 90 kg 3×5"), friday];
    const { form } = await preview(b); asked();
    expect((await b.post("/sessions", ORIGIN, form)).location).toContain("notice=sent");
    // Sending also looks again just before writing, and leaves auto-sync nothing to do.
    expect(asked()).toEqual([...wrote, reads[1]].sort());
    expect(await state()).toMatchObject({ held: null, due_at: null });
  });
  it("updates the routine when the calendar changes, and writes nothing when the session is the same", async () => {
    const { hevy } = await auto();
    expect((await fromIntervals()).status).toBe(200); await settled();
    expect(hevy.writes).toEqual([]);
    hevy.events = [tuesday("- Squat 102.5 kg 3×5"), friday];
    await fromIntervals(); await settled();
    expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
    expect(hevy.routines[0].exercises).toMatchObject([{ sets: [{ weight_kg: 102.5 }, {}, {}] }]);
  });
  it("moves on to the next session once the first is logged, and marks it done", async () => {
    const { hevy, b } = await auto();
    hevy.workouts = [done("routine-1")];
    expect((await fromHevy()).status).toBe(200); await settled();
    expect(hevy.routines).toHaveLength(1); expect(hevy.routines[0].title).toBe("Strength B – Fri 8 Jan");
    expect((await b.send("/sessions")).text).toContain("is done");
    // The same workout doesn't count for the session that replaced it.
    await fromHevy(); await settled(); await b.post("/sync");
    expect(hevy.routines[0].title).toBe("Strength B – Fri 8 Jan");
    expect(await rows("SELECT event_id FROM done")).toEqual([{ event_id: "1" }]);
  });
  it("ignores workouts from other routines or from before the session was sent", async () => {
    const { hevy } = await auto();
    hevy.workouts = [done("another"), done("routine-1", Date.now() - 86_400_000)];
    await fromHevy(); await settled();
    expect(hevy.writes).toEqual([]); expect(await rows("SELECT * FROM done")).toEqual([]);
  });
  it("starts a new day by itself, once", async () => {
    const { hevy } = await auto();
    hevy.events = [friday]; // Tuesday is over and wasn't done.
    await tick(); expect(hevy.writes).toEqual([]);
    await (await mf.getD1Database("DB")).prepare("UPDATE sync SET synced_day = '2020-01-01'").run();
    await tick();
    expect(hevy.routines[0].title).toBe("Strength B – Fri 8 Jan");
    calls = []; await tick(); expect(calls).toEqual([]);
  });
  it("waits for the person when a line can't be read, a match is missing or a number looks wrong", async () => {
    const { hevy, b } = await auto();
    const held = async (description: string) => { hevy.events = [tuesday(description), friday]; await fromIntervals(); return (await settled()).held; };
    expect(await held("- Squat 100 kh 3×5")).toBe("problem");
    expect(await held("Easy session, your choice")).toBe("problem");
    expect(await held("- Zercher carry 3×8")).toBe("match");
    hevy.workouts = [{ id: "w0", routine_id: null, start_time: "2026-12-01T09:00:00Z", exercises: [
      { exercise_template_id: "SQUAT001", sets: [{ type: "warmup", weight_kg: 60, reps: 10 }] }, // an easy day, so the check uses the time before
      { exercise_template_id: "SQUAT001", sets: [{ type: "normal", weight_kg: 100, reps: 5 }] },
    ] }];
    expect(await held("- Squat 160 kg 3×5")).toBe("surprise");
    // The routine is renamed once and keeps its old exercises: nothing from the held session gets in.
    expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
    expect(hevy.routines[0]).toMatchObject({ title: "Check the app before Strength A – Tue 5 Jan", folder_id: 40, exercises: [{ pinned_notes: [{ content: "stay tight" }], sets: [{ weight_kg: 100, reps: 5 }, {}, {}] }, { sets: [{ rep_range: { start: 8, end: 10 } }, {}, {}] }] });
    expect(hevy.routines[0].notes).toContain(`${ORIGIN}/sessions`);
    hevy.writes = [];
    const page = (await b.send("/sessions?notice=synced")).text;
    expect(page.indexOf("On, but waiting for you.")).toBeLessThan(page.indexOf("Strength A")); expect(page).not.toContain("Synced.");
    // Sending it by hand after seeing the warning settles it.
    await b.post("/sessions", ORIGIN, (await preview(b)).form);
    expect((await state()).held).toBeNull(); expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
  });
  it("doesn't mistake Hevy's “update routine” after a workout for an edit to protect", async () => {
    const { hevy, b } = await auto([tuesday(), gym("- Zercher carry 3×8", { id: 2, name: "Strength B", start_date_local: "2027-01-08T00:00:00" })]);
    (hevy.routines[0].exercises[0] as any).sets.pop(); hevy.workouts = [done("routine-1")];
    await fromHevy(); expect((await settled()).held).toBe("match");
    expect(hevy.routines[0].title).toBe("Check the app before Strength B – Fri 8 Jan");
    hevy.events = [tuesday(), friday]; await b.post("/auto-sync", ORIGIN, { on: "0" });
    expect((await preview(b, "2")).page).not.toContain("You've changed this routine");
  });
  it("puts the session back if the line that couldn't be read is undone", async () => {
    const { hevy } = await auto();
    hevy.events = [tuesday("- Squat 100 kh 3×5"), friday]; await fromIntervals(); expect((await settled()).held).toBe("problem");
    expect(hevy.routines[0].title).toContain("Check the app");
    hevy.events = [tuesday(), friday]; await fromIntervals(); expect((await settled()).held).toBeNull();
    expect(hevy.routines[0].title).toBe("Strength A – Tue 5 Jan"); expect(hevy.routines[0].notes).toContain("Synced from intervals.icu");
  });
  it("keeps a later session that was sent by hand, then goes back to the calendar once it's logged", async () => {
    const { hevy, b } = await auto();
    await b.post("/sessions", ORIGIN, (await preview(b, "2")).form);
    expect(hevy.routines[0].title).toBe("Strength B – Fri 8 Jan");
    await fromIntervals(); await settled(); await b.post("/sync");
    expect(hevy.routines[0].title).toBe("Strength B – Fri 8 Jan");
    hevy.events = [tuesday(), gym("- Squat 85 kg 3×8", { id: 2, name: "Strength B", start_date_local: "2027-01-08T00:00:00" })];
    await fromIntervals(); await settled();
    expect(hevy.routines[0].exercises).toMatchObject([{ sets: [{ weight_kg: 85 }, {}, {}] }]);
    hevy.workouts = [done("routine-1")]; await fromHevy(); await settled();
    expect(hevy.routines[0].title).toBe("Strength A – Tue 5 Jan");
  });
  it("carries on by itself once a missing match is chosen", async () => {
    const { hevy, b } = await auto();
    hevy.events = [tuesday("- Front loaded thing 60 kg 3×8"), friday]; await fromIntervals();
    expect((await settled()).held).toBe("match");
    expect(hevy.routines[0].title).toContain("Check the app"); hevy.writes = [];
    await b.post("/sessions", ORIGIN, { ...(await preview(b)).form, do: "save", "line-0": "Front loaded thing 60 kg 3×8", "pick-0": "SQUAT001" });
    expect((await state()).held).toBeNull(); expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
  });
  it("leaves the routine alone if it was edited or deleted in Hevy, and never makes a new one", async () => {
    const { hevy } = await auto();
    const mine = hevy.routines[0]; (mine.exercises[0] as any).rest_seconds = 300;
    hevy.events = [tuesday("- Squat 102.5 kg 3×5"), friday]; await fromIntervals();
    expect((await settled()).held).toBe("edited");
    // An edited routine isn't renamed either.
    hevy.events = [tuesday("- Zercher carry 3×8")]; await fromIntervals();
    expect((await settled()).held).toBe("match"); expect(mine.title).toBe("Strength A – Tue 5 Jan");
    hevy.routines = []; await fromIntervals();
    expect((await settled()).held).toBe("deleted");
    expect(hevy.writes).toEqual([]);
  });
  it("refuses messages that aren't from Hevy or intervals.icu, and copes with odd ones", async () => {
    const { hevy } = await auto(); hevy.events = [tuesday("- Squat 102.5 kg 3×5")];
    expect((await fromHevy(undefined, "wrong")).status).toBe(401);
    expect((await post("/webhooks/hevy", { type: "workout.created", userId: "hevy-user-1" })).status).toBe(401);
    expect((await fromIntervals({}, "wrong")).status).toBe(401);
    expect((await post("/webhooks/intervals", "not json")).status).toBe(401);
    expect((await mf.dispatchFetch(`${ORIGIN}/webhooks/hevy`)).status).toBe(405);
    expect((await fromHevy({ type: "workout.created", workoutId: "w", userId: "stranger" } as any)).status).toBe(200);
    expect((await fromIntervals({ athlete_id: "999" })).status).toBe(200);
    expect((await fromIntervals({ type: "ACTIVITY_UPLOADED" })).status).toBe(200);
    expect((await fromIntervals({ events: [{ id: 9, type: "Ride" }] })).status).toBe(200);
    expect((await state()).due_at).toBeNull(); expect(calls).toEqual([]);
  });
  it("tries again later when a service is down, then says so", async () => {
    const { hevy, b } = await auto(); hevy.events = [tuesday("- Squat 102.5 kg 3×5")];
    const db = await mf.getD1Database("DB"), working = reply;
    reply = call => call.url.includes("/events") ? new Response(null, { status: 503 }) : working(call);
    await b.post("/sync");
    let s = await state();
    expect(s).toMatchObject({ attempts: 1, busy_until: null, held: null }); expect(s.due_at).toBeGreaterThan(Date.now() + 4 * 60_000);
    expect((await b.send("/settings")).status).toBe(200);
    calls = []; await tick(); expect(calls).toEqual([]); // Not yet.
    await db.prepare("UPDATE sync SET due_at = 1, attempts = 7").run(); await tick();
    expect(await state()).toMatchObject({ due_at: null, attempts: 0, held: "failed" });
    reply = working; await b.post("/sync");
    expect((await state()).held).toBeNull(); expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
  });
  it("only syncs once when several messages arrive together", async () => {
    const { hevy } = await auto(); hevy.events = [tuesday("- Squat 102.5 kg 3×5"), friday];
    await Promise.all([fromIntervals(), fromIntervals(), fromIntervals(), tick()]);
    for (let i = 0; i < 5 && (await state()).due_at !== null; i++) await tick();
    await settled();
    expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
  });
  it("stays within the free plan's request limit and keeps nothing after disconnecting", async () => {
    const { hevy, b } = await auto(); hevy.workouts = [done("routine-1")];
    await fromHevy(); await settled();
    expect(calls.length).toBeLessThanOrEqual(12);
    await b.post("/disconnect/intervals");
    expect((await state()).auto).toBe(0);
    await b.post("/account/delete");
    expect(await rows("SELECT user_id FROM sync UNION ALL SELECT user_id FROM done")).toEqual([]);
  });
  it("forgets finished sessions after 30 days", async () => {
    const { hevy } = await auto(); hevy.workouts = [done("routine-1")]; await fromHevy(); await settled();
    const db = await mf.getD1Database("DB");
    await (await mf.getWorker()).scheduled({ cron: "17 3 * * *" }); expect(await rows("SELECT * FROM done")).toHaveLength(1);
    await db.prepare("UPDATE done SET event_date = '2026-01-01'").run();
    await (await mf.getWorker()).scheduled({ cron: "17 3 * * *" }); expect(await rows("SELECT * FROM done")).toEqual([]);
  });
});

describe("trying it without intervals.icu", () => {
  const signedIn = async () => { const b = new Browser(); await b.connect("hevy"); return b; };
  const TEXT = "- Squat 60 kg 3×5, rest 3 min\n- Pull-ups 3×8–10";
  const hidden = (page: string) => ({ do: "send", hash: fields(page).hash });
  it("reads, matches, previews and sends an edited session, and stores none of its text", async () => {
    const hevy = hevyAccount([]), b = await signedIn();
    expect((await b.send("/")).text).toContain('href="/try"');
    const first = (await b.send("/try")).text;
    expect(first).toContain("What is “Romanian deadlift” in Hevy?"); expect(first).toContain("Send to Hevy</button>");
    const ready = (await b.post("/try", ORIGIN, { text: TEXT })).text;
    expect(words(ready)).toContain("3 × 5 60 kg 3 min rest"); expect(words(ready)).toContain("3 × 8–10"); expect(words(ready)).toContain("rest between sets, unless it says otherwise"); expect(ready).toContain("- Pull-ups 3×8–10</textarea>"); expect(hevy.writes).toEqual([]);
    const sent = await b.post("/try", ORIGIN, { text: TEXT, ...hidden(ready) });
    expect(sent.location).toBe("/try/sent");
    expect(hevy.routines).toMatchObject([{ folder_id: 40, title: expect.stringMatching(/^Example session – /), notes: expect.stringMatching(/^Sent from Workout Planner, /), exercises: [{ rest_seconds: 180 }, { rest_seconds: 120 }] }]);
    const after = (await b.send("/try/sent")).text;
    expect(after).toContain(hevy.routines[0].title); expect(after).toContain('href="/auth/intervals"');
    expect(JSON.stringify([await rows("SELECT * FROM slots"), await rows("SELECT * FROM users"), await rows("SELECT * FROM matches")])).not.toMatch(/60 kg|3×5/);
    expect(calls.some(call => call.url.includes("intervals.icu"))).toBe(false);
  });
  it("sends only what was shown, updates the same routine next time, and gives way to a real session", async () => {
    const hevy = hevyAccount([tuesday()]), b = await signedIn();
    const page = (await b.post("/try", ORIGIN, { text: TEXT })).text;
    const swapped = await b.post("/try", ORIGIN, { text: "- Squat 200 kg 3×5", ...hidden(page) });
    expect(swapped.status).toBe(200); expect(swapped.text).toContain("changed while you were looking"); expect(hevy.writes).toEqual([]);
    await b.post("/try", ORIGIN, { text: TEXT, ...hidden(page) });
    const lighter = (await b.post("/try", ORIGIN, { text: "- Squat 50 kg 3×5" })).text; expect(lighter).toContain("Update in Hevy");
    await b.post("/try", ORIGIN, { text: "- Squat 50 kg 3×5", ...hidden(lighter) });
    await b.connect("intervals");
    const real = await preview(b); expect(real.page).toContain("This replaces “Example session – ");
    await b.post("/sessions", ORIGIN, real.form);
    expect(hevy.routines).toHaveLength(1); expect(hevy.routines[0].title).toBe("Strength A – Tue 5 Jan");
  });
  it("lets a full free account choose which routine to use", async () => {
    const hevy = hevyAccount([], { limit: 1 }), b = await signedIn();
    hevy.routines.push({ id: "old", title: "Old programme", folder_id: 7, created_at: "2026-01-01T00:00:00Z", exercises: [] });
    const page = (await b.post("/try", ORIGIN, { text: TEXT })).text;
    const full = (await b.post("/try", ORIGIN, { text: TEXT, ...hidden(page) })).text;
    expect(full).toContain("already has 4 routines"); expect(full).toContain('<option value="old">Old programme</option>');
    expect((await b.post("/try", ORIGIN, { text: TEXT, ...hidden(full), routine: "" })).text).toContain("Choose one below");
    expect((await b.post("/try", ORIGIN, { text: TEXT, ...hidden(full), routine: "old" })).location).toBe("/try/sent");
    expect(hevy.routines).toMatchObject([{ id: "old", folder_id: 7, title: expect.stringContaining("Example session") }]);
  });
  it("needs a sign-in, escapes what's typed and copes with nothing to read", async () => {
    expect((await new Browser().send("/try")).location).toBe("/demo");
    hevyAccount([]); const b = await signedIn();
    expect((await b.post("/try", "https://evil.test", { text: TEXT })).status).toBe(403);
    const odd = (await b.post("/try", ORIGIN, { text: "</textarea><script>alert(1)</script>" })).text;
    expect(odd.split("<script")).toHaveLength(2); expect(odd).toContain("Add an exercise");
    expect((await b.post("/try", ORIGIN, { text: "- Squat 60 3×5" })).text).toContain("This line isn't included yet");
  });
});

describe("the sessions page", () => {
  it("is where someone who's connected lands, with settings one tap away", async () => {
    hevyAccount([tuesday(), friday]); const b = await matched();
    expect((await b.send("/")).location).toBe("/sessions");
    expect((await b.send("/sessions")).text).toContain('<a href="/settings">Settings</a>');
    const settings = (await b.send("/settings")).text; expect(settings).toContain("Disconnect"); expect(settings).toContain("Sign out");
  });
  it("shows the rest timer in the preview, and says what auto-sync will send next", async () => {
    hevyAccount([tuesday(), friday]); const b = await matched();
    const first = await preview(b); expect(words(first.page)).toMatch(/3 × 5 100 kg .*2 min rest between sets/);
    await b.post("/sessions", ORIGIN, first.form); expect((await b.send("/sessions")).text).toContain("Not in Hevy yet");
    await b.post("/auto-sync", ORIGIN, { on: "1" });
    const page = (await b.send("/sessions")).text;
    expect(page).toContain("Goes to Hevy after Strength A"); expect((await preview(b, "2")).page).toContain("Send this one now"); expect(words(page)).toContain("Strength A In Hevy, ready to start. Look for this name and date");
  });
});

describe("the demo", () => {
  it("shows the whole loop to someone with no account, without calling or storing anything", async () => {
    expect((await new Browser().send("/")).text).toContain('href="/demo"');
    const page = (await new Browser().send("/demo")).text;
    expect(page).toContain("Overhead Press (Barbell)"); expect(words(page)).toContain("3 × 5 100 kg Warm-up 40 kg × 10, 70 × 5 3 min rest"); expect(page).toMatch(/<h3>Strength A – \w{3} \d+ \w+<\/h3>/);
    expect(page).not.toContain("you'd choose what"); expect(page).not.toContain("Not included"); expect(page.split("<script")).toHaveLength(2); expect(page).toContain('href="/auth/hevy"');
    const next = (await new Browser().post("/demo", ORIGIN, { done: "1" })).text;
    expect(next).toMatch(/<h3>Strength B – /); expect(next).toContain("Dumbbell Row"); expect(next).not.toContain("you'd choose what"); expect(next).toContain("Start again");
    expect(calls).toEqual([]); expect(await rows("SELECT id FROM users UNION ALL SELECT user_id FROM matches")).toEqual([]);
  });
  it("uses pounds in the US, in the demo and the example", async () => {
    hevyAccount([]); const b = new Browser({ country: "US", timezone: "America/Chicago" }), page = (await b.send("/demo")).text;
    expect(words(page)).toContain("3 × 5 225 lb"); expect(page).toContain("delete a “lb”"); expect(page).not.toMatch(/\d kg/);
    expect(words((await b.post("/demo", ORIGIN, { done: "1" })).text)).toContain("2 × 3 275 lb");
    await b.connect("hevy"); const example = (await b.send("/try")).text; expect(example).toContain("Romanian deadlift 175 lb"); expect(example).not.toMatch(/\d kg/);
  });
  it("reads what's typed, points out problems and escapes it", async () => {
    const page = (await new Browser().post("/demo", ORIGIN, { text: "- Bench 60 3×5\n- Zercher <b>thing</b> 40 kg 3×5\n- RDL 80 kg 3×8" })).text;
    expect(page).toContain("Not included until you fix it above"); expect(page).toContain("Romanian Deadlift (Barbell)");
    expect(page).toContain("you'd choose what"); expect(page).not.toContain("<b>thing</b>");
    expect((await new Browser().post("/demo", ORIGIN, { text: "" })).text).toContain("There are no exercises here yet");
  });
});

describe("putting something right before it's sent", () => {
  const row = (at: number, line: string, pick = "") => ({ [`line-${at}`]: line, [`pick-${at}`]: pick });
  it("has every exercise ready to change without another visit to the server, and links a message to its line", async () => {
    hevyAccount([tuesday("- Squat 100 kg 3×5, wu 40×10, rest 3 min, stay tight\n- Zercher carry 40 kg 3×5\n- Squat 100 kg 1×5; 90 kg 2×5")]); const b = await matched(), { page, form } = await preview(b);
    for (const [name, value] of [["weight-0", "100"], ["sets-0", "3"], ["reps-0", "5"], ["warmup-0", "40×10"], ["rest-0", "3"], ["notes-0", "stay tight"], ["line-2", "Squat 100 kg 1×5; 90 kg 2×5"]]) expect(page).toContain(`name="${name}" value="${value}"`);
    const asked = (await b.post("/sessions", ORIGIN, form)).text, link = asked.match(/class="notice"[^\n]*href="#([\w-]+)">Go to it/)![1];
    expect(asked.slice(asked.indexOf(`id="${link}"`))).toMatch(/^[^]{0,60}What is “Zercher carry”/);
    const ids = [...asked.matchAll(/ id="([^"]+)"/g)].map(m => m[1]); expect(new Set(ids).size).toBe(ids.length);
  });
  it("changes only what was typed in the boxes, and says which box is wrong without losing the rest", async () => {
    hevyAccount([tuesday("- Squat 100 kg 3×5, wu 40×10, rest 3 min, stay tight\n- Pull-ups 3×8–10")]); const b = await matched(), { form } = await preview(b);
    const boxes = { "weight-0": "100", "sets-0": "3", "reps-0": "5", "warmup-0": "40×10", "rest-0": "3", "notes-0": "stay tight", "weight-1": "", "sets-1": "3", "reps-1": "8–10", "warmup-1": "", "rest-1": "", "notes-1": "" };
    await b.post("/sessions", ORIGIN, { ...form, ...boxes, do: "save" }); expect(await rows("SELECT * FROM edits")).toEqual([]); // Nothing changed, so nothing is kept.
    const refused = (await b.post("/sessions", ORIGIN, { ...form, ...boxes, do: "save", "sets-0": "30", "weight-0": "95" })).text;
    expect(refused).toMatch(/name="sets-0" value="30"[^>]*aria-invalid="true" aria-describedby="sets-0-wrong"/); expect(refused).toContain('id="sets-0-wrong">Sets can be 1 to 12.'); expect(refused).toContain('name="weight-0" value="95"'); expect(await rows("SELECT * FROM edits")).toEqual([]);
    await b.post("/sessions", ORIGIN, { ...form, ...boxes, do: "save", "weight-0": "97,5", "reps-1": "max" });
    expect((await rows("SELECT text FROM edits"))[0].text).toBe("- Squat 97.5 kg 3×5, wu 40×10, rest 180 s, stay tight\n- Pull-ups 3×max");
  });
  it("shows what's wrong for an exercise nobody has confirmed yet, too", async () => {
    hevyAccount([tuesday()]); const b = await connected(), { form } = await preview(b);
    const refused = (await b.post("/sessions", ORIGIN, { ...form, do: "save", "weight-0": "100", "sets-0": "30", "reps-0": "5", "notes-0": "stay tight" })).text;
    expect(refused).toContain('id="sets-0-wrong">'); expect(refused).toContain('name="sets-0" value="30"'); expect(refused).toContain("<b>Squat (Barbell)</b>");
    // Saying it's a different one means the guess was wrong, so it asks.
    const other = (await b.post("/sessions", ORIGIN, { ...form, do: "save", "other-0": "split squat" })).text;
    expect(other).toContain("What is “Squat” in Hevy?"); expect(other).toContain('<option value="BSSBAR01">');
  });
  it("says so when the calendar has replaced a change, until that's been seen", async () => {
    const hevy = hevyAccount([tuesday()]), b = await matched(), seen = "Your calendar changed after you edited this session here";
    await b.post("/sessions", ORIGIN, { ...(await preview(b)).form, do: "save", ...row(0, "Squat 90 kg 3×5") }); expect((await b.send("/sessions")).text).not.toContain(seen);
    hevy.events = [tuesday("- Squat 105 kg 3×5")]; const { page, form } = await preview(b); expect(page).toContain(seen); expect(words(page)).toContain("3 × 5 105 kg");
    expect((await b.post("/sessions", ORIGIN, { ...form, do: "seen" })).location).toBe("/sessions?event=1"); expect((await b.send("/sessions")).text).not.toContain(seen);
  });
  it("takes an exercise added by its Hevy name as already checked, so auto-sync sends it", async () => {
    const hevy = hevyAccount([tuesday()]), b = await matched();
    await b.post("/sessions", ORIGIN, (await preview(b)).form); await b.post("/auto-sync", ORIGIN, { on: "1" }); hevy.writes = [];
    const add = { do: "save", "name-new": "plank", "sets-new": "3", "reps-new": "45 s" };
    expect((await b.post("/sessions", ORIGIN, { ...(await preview(b)).form, ...add })).text).toContain("Hevy is up to date");
    expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]); expect(hevy.routines[0].exercises[2]).toMatchObject({ exercise_template_id: "PLANK001", sets: [{ duration_seconds: 45 }, {}, {}] });
  });
  it("saves with auto-sync on without asking either service for the same thing twice", async () => {
    hevyAccount([tuesday()]); const b = await matched(); await b.post("/sessions", ORIGIN, (await preview(b)).form); await b.post("/auto-sync", ORIGIN, { on: "1" });
    const { form } = await preview(b); calls = []; await b.post("/sessions", ORIGIN, { ...form, do: "save", ...row(0, "Squat 90 kg 3×5") });
    const asked = calls.map(({ method, url }) => `${method} ${new URL(url).pathname}`), count = (path: string) => asked.filter(call => call === path).length;
    expect(count("GET /api/v1/athlete/0/events")).toBe(1); expect(count("GET /v1/workouts")).toBe(1); expect(count("PUT /v1/routines/routine-1")).toBe(1);
  });
  it("lists the person's own Hevy exercises for searching, and nobody else's", async () => {
    hevyAccount([tuesday()]); const b = await matched(), list = await b.send("/exercises");
    expect(JSON.parse(list.text)).toContainEqual(["Pull Up", "reps"]); expect(JSON.parse(list.text)).toContainEqual(["Squat (Barbell)", "weight reps"]);
    expect(list.headers.get("Cache-Control")).toBe("private, max-age=600"); expect(list.headers.get("Vary")).toBe("Cookie");
    expect((await new Browser().send("/exercises")).status).toBe(401);
  });
  it("changes sets and weights for Hevy only, shows the result first, then sends it", async () => {
    const hevy = hevyAccount([tuesday(), friday]), b = await matched(), { form } = await preview(b);
    const saved = (await b.post("/sessions", ORIGIN, { ...form, do: "save", ...row(0, "Squat 95 kg 4×4, stay tight") })).text;
    expect(saved).toContain("Change saved."); expect(words(saved)).toContain("4 × 4 95 kg"); expect(saved).toContain("Your calendar still has the original"); expect(hevy.writes).toEqual([]);
    await b.post("/sessions", ORIGIN, { ...fields(saved), do: "send" });
    expect(hevy.routines[0].exercises).toMatchObject([{ sets: [{ weight_kg: 95, reps: 4 }, {}, {}, {}] }, {}]);
    expect((await b.send("/sessions")).text).toContain("In Hevy, ready to start");
    const back = await b.post("/sessions", ORIGIN, { ...(await preview(b)).form, do: "reset" });
    expect(back.location).toBe("/sessions?event=1&notice=reset"); expect(words((await b.send(back.location!)).text)).toContain("3 × 5 100 kg"); expect(await rows("SELECT * FROM edits")).toEqual([]);
  });
  it("shows a change made in the same tap as sending, instead of sending it unseen", async () => {
    const hevy = hevyAccount([tuesday("- Squat 100 3×5")]), b = await matched(), { form } = await preview(b);
    const fixed = (await b.post("/sessions", ORIGIN, { ...form, do: "send", ...row(0, "Squat 100 kg 3×5") })).text;
    expect(fixed).toContain("Check it, then send it"); expect(words(fixed)).toContain("3 × 5 100 kg"); expect(hevy.writes).toEqual([]);
    expect((await b.post("/sessions", ORIGIN, { ...fields(fixed), do: "send" })).location).toContain("notice=sent");
  });
  it("swaps the Hevy exercise, and warns if the weight is then far from last time", async () => {
    const last = { exercises: [{ exercise_template_id: "BSSDB001", sets: [{ type: "normal", weight_kg: 12, reps: 8 }] }] };
    const hevy = hevyAccount([tuesday("- Barbell bulgarian split squat 40 kg 3×8")], { workouts: [last] }), b = await matched();
    const { page, form } = await preview(b); expect(page).toContain("<b>Bulgarian Split Squat (Barbell)</b>"); expect(page).not.toContain("last time");
    const swap = { ...form, ...row(0, "Barbell bulgarian split squat 40 kg 3×8", "BSSDB001") };
    const asked = (await b.post("/sessions", ORIGIN, swap)).text; // Even when they tap send, a number that now looks wrong is shown first.
    expect(asked).toContain("far from your last workout"); expect(asked).toContain("You did 12 kg last time"); expect(hevy.writes).toEqual([]);
    expect(await rows("SELECT template_id FROM matches WHERE name_key LIKE '%bulgarian%'")).toEqual([{ template_id: "BSSDB001" }]);
    expect((await b.post("/sessions", ORIGIN, { ...fields(asked), do: "send" })).location).toContain("notice=sent"); expect(hevy.routines[0].exercises[0].exercise_template_id).toBe("BSSDB001");
  });
  it("adds and removes exercises", async () => {
    hevyAccount([tuesday()]); const b = await matched(), { form } = await preview(b);
    const added = (await b.post("/sessions", ORIGIN, { ...form, do: "save", "name-new": "Squat", "weight-new": "60", "sets-new": "1", "reps-new": "10" })).text; expect(words(added)).toContain("1 × 10 60 kg");
    const removed = (await b.post("/sessions", ORIGIN, { ...fields(added), remove: "1" })).text; expect(removed).not.toContain("<b>Pull Up</b>"); expect(removed).not.toContain("changed while"); expect(words(removed)).toContain("1 × 10 60 kg");
  });
  it("sends a saved change by itself with auto-sync on, until the calendar says something new", async () => {
    const hevy = hevyAccount([tuesday(), friday]), b = await matched();
    await b.post("/sessions", ORIGIN, (await preview(b)).form); await b.post("/auto-sync", ORIGIN, { on: "1" }); hevy.writes = [];
    const saved = (await b.post("/sessions", ORIGIN, { ...(await preview(b)).form, do: "save", ...row(0, "Squat 90 kg 3×5", "SQUAT001") })).text;
    expect(saved).toContain("Hevy is up to date"); expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]); expect(hevy.routines[0].exercises[0]).toMatchObject({ sets: [{ weight_kg: 90 }, {}, {}] });
    await b.post("/sync"); expect(hevy.writes).toHaveLength(1); // It isn't put back.
    hevy.events = [tuesday("- Squat 105 kg 3×5"), friday]; await b.post("/sync");
    expect(hevy.routines[0].exercises).toMatchObject([{ sets: [{ weight_kg: 105 }, {}, {}] }]); expect((await b.send("/sessions")).text).not.toContain("still has the original");
  });
  describe("getting ahead of a later session", () => {
    const later = (description: string) => gym(description, { id: 2, name: "Strength B", start_date_local: "2027-01-08T00:00:00" });
    const swap = (hevy: ReturnType<typeof hevyAccount>, id: string, at = 0) => { hevy.routines[0].exercises[at].exercise_template_id = id; };
    const known = async () => Object.fromEntries((await rows("SELECT name_key, template_id FROM matches WHERE kind = 'weight'")).map(row => [row.name_key, row.template_id]));
    async function auto(first: string, second: string) {
      const hevy = hevyAccount([tuesday(first), later(second)]), b = await matched();
      await b.post("/sessions", ORIGIN, (await preview(b)).form); await b.post("/auto-sync", ORIGIN, { on: "1" }); hevy.writes = [];
      return { hevy, b };
    }

    it("remembers names that can only mean one thing without asking, for every session", async () => {
      const { hevy, b } = await auto("- Squat 100 kg 3×5", "- Pull-ups +10 kg 3×5\n- Barbell bulgarian split squat 40 kg 3×8");
      expect(await known()).toEqual({ squat: "SQUAT001", "pull up": "PULLUP02", "barbell bulgarian split squat": "BSSBAR01" });
      const page = (await b.send("/sessions")).text; expect(page).not.toContain("to check first"); expect(page).toContain("Goes to Hevy after Strength A."); expect(hevy.writes).toEqual([]);
      // It never changes an answer the person has given.
      await b.post("/sessions?event=2", ORIGIN, { ...(await preview(b, "2")).form, do: "save", "other-0": "Squat (Barbell)" }); await b.post("/sync");
      expect((await known())["pull up"]).toBe("SQUAT001");
    });
    it("asks when there's more than one version, with a button to answer now, and goes by what the person does", async () => {
      const { hevy, b } = await auto("- Squat 100 kg 3×5", "- Bulgarian split squat 20 kg 3×8");
      const list = (await b.send("/sessions")).text; expect(list).toContain("1 thing to check first."); expect(list).toContain('href="/sessions?event=2" aria-label="Check Strength B now">Check it now</a>');
      const { page, form } = await preview(b, "2"); expect(page).toContain("These are right</button>");
      expect((await b.post("/sessions", ORIGIN, { ...form, do: "confirm" })).location).toBe("/sessions?event=2&notice=checked");
      expect((await known())["bulgarian split squat"]).toBe("BSSBAR01"); expect((await b.send("/sessions")).text).not.toContain("to check first"); expect(hevy.writes).toEqual([]);
      // Forgotten, then worked out again from a workout they've logged since.
      await b.post("/matches/forget", ORIGIN, { key: "bulgarian split squat", kind: "weight" });
      hevy.workouts = [{ id: "w0", routine_id: null, start_time: "2026-12-01T09:00:00Z", exercises: [{ exercise_template_id: "BSSDB001", sets: [{ type: "normal", weight_kg: 20, reps: 8 }] }] }];
      expect((await b.send("/sessions")).text).not.toContain("to check first"); expect((await known())["bulgarian split squat"]).toBe("BSSDB001");
    });
    it("picks up an exercise swapped in Hevy, and uses it from then on", async () => {
      const { hevy, b } = await auto("- Bulgarian split squat 20 kg 3×8, slow\n- Pull-ups 3×8", "- Bulgarian split squat 22 kg 3×8");
      expect(hevy.routines[0].exercises[0].exercise_template_id).toBe("BSSBAR01"); swap(hevy, "BSSDB001");
      const page = (await b.send("/sessions")).text;
      expect(page).toContain("<b>Bulgarian Split Squat (Dumbbell)</b>"); expect(page).toContain("In Hevy, ready to start"); expect(page).not.toContain("Changed since");
      await b.post("/sync"); expect(hevy.writes).toEqual([]); expect((await rows("SELECT held FROM sync"))[0].held).toBeNull(); // It's the plan as it now stands, not an edit.
      hevy.events = [tuesday("- Bulgarian split squat 24 kg 3×8\n- Pull-ups 3×8"), later("- Bulgarian split squat 22 kg 3×8")]; await b.post("/sync");
      expect(hevy.routines[0].exercises[0]).toMatchObject({ exercise_template_id: "BSSDB001", sets: [{ weight_kg: 24 }, {}, {}] });
    });
    it("learns nothing from a routine that isn't the plan as it was sent, or a name that's still used for the old exercise", async () => {
      const { hevy, b } = await auto("- Barbell bulgarian split squat 40 kg 3×8", "- Squat 80 kg 3×8"), db = await mf.getD1Database("DB");
      await db.prepare("INSERT INTO matches SELECT id, 'bulgarian split squat', 'weight', 'BSSDB001', 'Bulgarian Split Squat (Dumbbell)', 0 FROM users").run();
      hevy.routines[0].exercises[0].rest_seconds = 300; hevy.events = [tuesday("- Bulgarian split squat 20 kg 3×8")]; await b.post("/sync");
      expect((await known())["bulgarian split squat"]).toBe("BSSDB001");
      hevy.events = [tuesday("- Bulgarian split squat 20 kg 3×8\n- Bulgarian split squat 10 kg 1×15")]; await b.post("/sessions", ORIGIN, (await preview(b)).form);
      swap(hevy, "BSSBAR01"); await b.post("/sync"); expect((await known())["bulgarian split squat"]).toBe("BSSDB001");
      swap(hevy, "BSSBAR01", 1); await b.post("/sync"); expect((await known())["bulgarian split squat"]).toBe("BSSBAR01");
    });
    it("stops waiting as soon as someone opens the page, if it can now work the name out", async () => {
      const { hevy, b } = await auto("- Bulgarian split squat 20 kg 3×8", "- Squat 80 kg 3×8"), db = await mf.getD1Database("DB");
      hevy.events = [tuesday("- Bulgarian split squat 22 kg 3×8")]; await db.batch(["DELETE FROM matches", "UPDATE sync SET held = 'match'"].map(sql => db.prepare(sql)));
      hevy.workouts = [{ id: "w0", routine_id: null, start_time: "2026-12-01T09:00:00Z", exercises: [{ exercise_template_id: "BSSDB001", sets: [{ type: "normal", weight_kg: 20, reps: 8 }] }] }];
      const page = (await b.send("/sessions")).text; expect(page).not.toContain("waiting for you"); expect(page).toContain("In Hevy, ready to start"); expect(hevy.writes).toEqual(["PUT /v1/routines/routine-1"]);
    });
    it("learns from a swap made during the workout, before the next session goes in", async () => {
      const { hevy, b } = await auto("- Bulgarian split squat 20 kg 3×8", "- Bulgarian split squat 22 kg 3×8");
      swap(hevy, "BSSDB001"); (hevy.routines[0].exercises[0] as any).sets[0].reps = 7;
      hevy.workouts = [{ id: "w1", routine_id: "routine-1", start_time: new Date().toISOString(), exercises: [] }]; await b.post("/sync");
      expect(hevy.routines[0]).toMatchObject({ title: "Strength B – Fri 8 Jan", exercises: [{ exercise_template_id: "BSSDB001", sets: [{ weight_kg: 22 }, {}, {}] }] });
    });
    it("leaves a swap for something else, or one with other changes, as the person made it", async () => {
      const { hevy, b } = await auto("- Squat 100 kg 3×5\n- Bulgarian split squat 20 kg 3×8", "- Squat 80 kg 3×8");
      swap(hevy, "BSSBAR01"); swap(hevy, "SQUAT001", 1); await b.send("/sessions"); await b.post("/sync"); // Two exercises that changed places.
      expect(await known()).toEqual({ squat: "SQUAT001", "bulgarian split squat": "BSSBAR01" });
      swap(hevy, "SQUAT001"); swap(hevy, "PULLUP02", 1); await b.post("/sync"); // The rack was taken.
      expect((await known())["bulgarian split squat"]).toBe("BSSBAR01");
      swap(hevy, "BSSDB001", 1); (hevy.routines[0].exercises[0] as any).sets[0].weight_kg = 90; await b.post("/sync");
      expect((await known())["bulgarian split squat"]).toBe("BSSDB001"); expect((await rows("SELECT held FROM sync"))[0].held).toBe("edited"); expect(hevy.writes).toEqual([]);
    });
    it("lets an unusual number be confirmed now, and asks again only if it changes", async () => {
      const { hevy, b } = await auto("- Squat 100 kg 3×5", "- Squat 160 kg 3×5"), log = (more = {}) => { hevy.workouts = [{ id: "w1", routine_id: "routine-1", start_time: "2026-12-01T09:00:00Z", exercises: [{ exercise_template_id: "SQUAT001", sets: [{ type: "normal", weight_kg: 100, reps: 5 }] }], ...more }]; };
      log(); expect((await b.send("/sessions")).text).toContain("1 thing to check first.");
      const { page, form } = await preview(b, "2"); expect(page).toContain("You did 100 kg last time. Is this right?"); expect(page).toContain("These are right</button>");
      expect((await b.post("/sessions", ORIGIN, { ...form, do: "confirm" })).location).toBe("/sessions?event=2&notice=checked");
      expect((await preview(b, "2")).page).not.toContain("last time"); expect((await b.send("/sessions")).text).not.toContain("to check first");
      const [row] = await rows("SELECT event_id, event_date, hash FROM checked"); expect(row).toEqual({ event_id: "2", event_date: "2027-01-08", hash: expect.stringMatching(/^\w{64}$/) });
      hevy.events = [tuesday("- Squat 100 kg 3×5"), later("- Squat 170 kg 3×5")]; expect((await b.send("/sessions")).text).toContain("1 thing to check first.");
      // Moving it to another day isn't a change to the numbers.
      hevy.events = [tuesday("- Squat 100 kg 3×5"), { ...later("- Squat 160 kg 3×5"), start_date_local: "2027-01-09T00:00:00" }];
      log({ start_time: new Date().toISOString() }); await b.post("/sync"); expect(hevy.routines[0].title).toBe("Strength B – Sat 9 Jan");
      const clean = async () => (await mf.getWorker()).scheduled({ cron: "17 3 * * *" });
      await clean(); expect(await rows("SELECT * FROM checked")).toHaveLength(1);
      await (await mf.getD1Database("DB")).prepare("UPDATE checked SET event_date = '2026-01-01'").run(); await clean(); expect(await rows("SELECT * FROM checked")).toEqual([]);
    });
    it("takes an answer and the warnings already on the page in one tap, but shows a new warning first", async () => {
      const { hevy, b } = await auto("- Squat 100 kg 3×5", "- Squat 160 kg 3×5\n- Cossack squat 12 kg 2×6\n- Zercher thing 12 kg 2×6"), confirm = async (more: Record<string, string>) => b.post("/sessions", ORIGIN, { ...(await preview(b, "2")).form, do: "confirm", ...more });
      hevy.workouts = [{ id: "w1", routine_id: null, start_time: "2026-12-01T09:00:00Z", exercises: [["SQUAT001", 100], ["BSSBAR01", 60]].map(([exercise_template_id, weight_kg]) => ({ exercise_template_id, sets: [{ type: "normal", weight_kg, reps: 5 }] })) }];
      const warned = await confirm({ "pick-1": "BSSDB001", "other-2": "Bulgarian Split Squat (Barbell)" }); expect(warned.text).toContain("One of these numbers is far"); expect(warned.text).toContain("You did 60 kg last time"); expect(await rows("SELECT * FROM checked")).toEqual([]);
      await (await mf.getD1Database("DB")).prepare("DELETE FROM matches WHERE name_key LIKE 'zercher%'").run();
      expect((await confirm({ "other-2": "Bulgarian Split Squat (Dumbbell)" })).location).toBe("/sessions?event=2&notice=checked"); expect(await rows("SELECT event_id FROM checked")).toEqual([{ event_id: "2" }]);
    });
    it("doesn't call a session checked while a line still can't be read", async () => {
      const { b } = await auto("- Squat 100 kg 3×5", "- Bulgarian split squat 20 kg 3×8\n- Squat 80 kh 3×8");
      expect((await b.send("/sessions")).text).toContain("2 things to check first.");
      const page = await b.post("/sessions", ORIGIN, { ...(await preview(b, "2")).form, do: "confirm" });
      expect(page.text).toContain("One line still can't be read"); expect(page.text).toContain('href="#line-1"'); expect((await known())["bulgarian split squat"]).toBe("BSSBAR01");
    });
  });
  it("forgets changes 30 days after the session, and with the account", async () => {
    hevyAccount([tuesday()]); const b = await matched(), save = async () => b.post("/sessions", ORIGIN, { ...(await preview(b)).form, do: "save", ...row(0, "Squat 90 kg 3×5", "SQUAT001") });
    const clean = async () => (await mf.getWorker()).scheduled({ cron: "17 3 * * *" }), db = await mf.getD1Database("DB");
    await save(); await clean(); expect(await rows("SELECT event_id FROM edits")).toEqual([{ event_id: "1" }]);
    await db.prepare("UPDATE edits SET event_date = '2026-01-01'").run(); await clean(); expect(await rows("SELECT * FROM edits")).toEqual([]);
    await save(); await b.post("/account/delete"); expect(await rows("SELECT * FROM edits")).toEqual([]);
  });
  it("works the same on the example, without storing the text", async () => {
    hevyAccount([]); const b = new Browser(); await b.connect("hevy");
    const page = (await b.post("/try", ORIGIN, { text: "- Squat 60 kg 3×5" })).text;
    const changed = (await b.post("/try", ORIGIN, { text: "- Squat 60 kg 3×5", hash: fields(page).hash, do: "save", ...row(0, "Squat 70 kg 3×5", "SQUAT001") })).text;
    expect(changed).toContain("- Squat 70 kg 3×5</textarea>"); expect(words(changed)).toContain("3 × 5 70 kg"); expect(await rows("SELECT * FROM edits")).toEqual([]);
  });
});
