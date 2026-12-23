import { asset } from "./assets";
import { demo, DEMO_A } from "./demo";
import { EXAMPLE } from "./guide";
import { assistantPage, demoPage, settingsPage, tryPage, trySentPage } from "./pages";
import { randomToken, sameSecret } from "./crypto";
import { canHold, KINDS, nameKey, suggest, unmatched, type Kind, type Match } from "./match";
import { AccessEnded, authorizeUrl, exchangeCode, isReady, ProviderError, revokeIntervals, type Provider } from "./providers";
import { day, type HevyRoutine } from "./routine";
import { listRoutines, readRoutine, readSlot, sendRoutine, type Outcome } from "./send";
import { prepare, surprisesIn } from "./session";
import { exercises, plannedSessions, recentWork, type PlannedSession } from "./sources";
import { accessToken, cleanUp, currentToken, deleteUser, endSession, forgetMatch, readMatches, removeConnection, saveConnection, saveMatches, SESSION_DAYS, signIn, userForSession, type User } from "./store";
import { dayIn, noteDone, readSync, runDue, setAuto, syncIfDue, syncNow } from "./sync";
import { webhook } from "./webhooks";
import { accessEndedPage, homePage, messagePage, privacyPage, sendPage, sessionsPage, type Notice } from "./pages";

const SESSION = "__Host-session";
const stateCookie = (provider: Provider) => `__Host-oauth-${provider}`;

export default {
  async fetch(request, env, ctx) {
    try {
      return secure(await route(request, env, ctx));
    } catch (error) {
      if (error instanceof AccessEnded) return secure(accessEndedPage(error.provider));
      log("request_failed", { path: new URL(request.url).pathname, error });
      if (error instanceof ProviderError || (error instanceof Error && error.name === "TimeoutError")) {
        return secure(messagePage("Couldn't reach Hevy or intervals.icu", "One of them didn't answer properly. Nothing was changed. Please try again in a minute.", 502));
      }
      return secure(messagePage("Something went wrong", "That didn't work, and nothing was changed in Hevy. Please try again.", 500));
    }
  },
  async scheduled(event, env) {
    if (event.cron === "*/5 * * * *") await runDue(env);
    else log("clean_up", await cleanUp(env));
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const hook = pathname.match(/^\/webhooks\/(hevy|intervals)$/);
  if (hook) return request.method === "POST" ? webhook(request, env, ctx, hook[1] as Provider) : new Response(null, { status: 405, headers: { Allow: "POST" } });
  const cookies = readCookies(request);
  const session = cookies.get(SESSION);
  const user = () => session ? userForSession(env, session) : Promise.resolve(null);

  if (pathname === "/demo" && ["GET", "HEAD", "POST"].includes(request.method)) return showDemo(env, request, await user());

  if (request.method === "GET" || request.method === "HEAD") {
    if (pathname === "/") {
      const current = await user();
      return current?.connected.includes("intervals") ? redirect("/sessions") : homePage(env, current, searchParams.get("notice"));
    }
    if (pathname === "/settings" || pathname === "/try" || pathname === "/try/sent") {
      const current = await user();
      if (!current) return pathname === "/try" ? redirect("/demo") : goHome("sign_in_first");
      if (pathname === "/settings") return settingsPage(env, current);
      return pathname === "/try" ? tryIt(env, current, todayFor(request), null) : trySentPage(env, current, day(todayFor(request), true));
    }
    if (pathname === "/privacy") return privacyPage(env);
    if (pathname === "/plan-with-ai") return assistantPage();
    if (pathname === "/sessions") {
      const current = await user();
      if (!current) return goHome("sign_in_first");
      if (!current.connected.includes("intervals")) return redirect("/");
      return showSessions(env, current, todayFor(request), searchParams.get("notice"));
    }
    if (pathname === "/sessions/send") {
      const current = await user();
      if (!current) return goHome("sign_in_first");
      if (!current.connected.includes("intervals")) return redirect("/");
      return showSend(env, current, todayFor(request), searchParams.get("event") ?? "", searchParams.get("notice"));
    }
    const file = asset(new URL(request.url));
    if (file) return file;
    const auth = pathname.match(/^\/auth\/(hevy|intervals)(\/callback)?$/);
    if (auth) {
      const provider = auth[1] as Provider;
      if (!isReady(env, provider)) return messagePage("Not open yet", "This sign-in isn't set up yet. Check back soon.", 503);
      const current = provider === "intervals" ? await user() : null;
      if (provider === "intervals" && !current) return goHome("sign_in_first");
      return auth[2] ? finishAuth(env, provider, searchParams, cookies, current) : startAuth(env, provider);
    }
  }

  if (request.method === "POST" && ["/sign-out", "/disconnect/intervals", "/account/delete", "/matches", "/matches/forget", "/sessions/send", "/auto-sync", "/sync", "/try"].includes(pathname)) {
    if (request.headers.get("Origin") !== env.APP_ORIGIN) return messagePage("Request blocked", "That request didn't come from this site.", 403);
    const current = await user();
    if (!session || !current) return goHome("sign_in_first", [clear(SESSION)]);
    if (pathname === "/sign-out") {
      await endSession(env, session);
      return goHome("signed_out", [clear(SESSION)]);
    }
    if (pathname === "/try") return tryIt(env, current, todayFor(request), await readForm(request));
    if (pathname === "/matches") {
      const notice = await saveChoices(env, current, await readForm(request));
      await syncNow(env, current.id);
      return redirect(`/sessions?notice=${notice}`);
    }
    if (pathname === "/matches/forget") {
      const form = await readForm(request);
      await forgetMatch(env, current.id, form.get("key") ?? "", form.get("kind") ?? "");
      return redirect("/sessions?notice=forgotten");
    }
    if (pathname === "/auto-sync") {
      const on = (await readForm(request)).get("on") === "1";
      if (on && !(autoReady(env) && (await readSlot(env, current.id))?.routineId)) return redirect("/sessions?notice=send_first");
      await setAuto(env, current.id, on, zoneOf(request));
      if (on) await syncIfDue(env, current.id);
      return redirect(`/sessions?notice=${on ? "auto_on" : "auto_off"}`);
    }
    if (pathname === "/sync") {
      await syncNow(env, current.id);
      return redirect("/sessions?notice=synced");
    }
    if (pathname === "/sessions/send") return send(env, current, todayFor(request), await readForm(request));
    await revoke(env, current);
    if (pathname === "/disconnect/intervals") {
      await setAuto(env, current.id, false, zoneOf(request));
      await removeConnection(env, current.id, "intervals");
      return goHome("intervals_disconnected");
    }
    await deleteUser(env, current.id);
    return goHome("deleted", [clear(SESSION)]);
  }

  return messagePage("Page not found", "There's nothing at this address.", 404);
}

async function showSessions(env: Env, user: User, today: string, notice: string | null): Promise<Response> {
  const [planned, matches, slot, sync] = await Promise.all([
    currentToken(env, user.id, "intervals").then(token => plannedSessions(token, today)), readMatches(env, user.id), readSlot(env, user.id), readSync(env, user.id),
  ]);
  const prepared = await Promise.all(planned.map(session => prepare(session, matches)));
  const missing = unmatched(prepared.flatMap(({ plan }) => plan.exercises), matches).slice(0, MAX_CHOICES);
  // Hevy is only read when there is something to learn from it: a name to match, or whether a sent session has been done.
  const token = missing.length || slot?.routineId ? await currentToken(env, user.id, "hevy") : null;
  const [work, templates] = await Promise.all([token ? recentWork(token) : null, token && missing.length ? exercises(token) : []]);
  const done = await noteDone(env, user.id, slot, work?.workouts ?? []);
  const suggestions = work ? suggest(missing, templates, work.recent) : [];
  return sessionsPage({
    sessions: prepared.map(({ session, plan, routine, hash }) => ({
      session, plan, state: done.has(session.id) ? "done" : !routine ? "waiting" : slot?.eventId !== session.id || !slot.routineId ? "ready" : slot.sentHash === hash ? "sent" : "changed",
    })),
    matches, toMatch: missing.map((item, i) => ({ ...item, suggestion: suggestions[i] })), templates, notice, sync: autoReady(env) && (slot?.routineId || sync.auto) ? sync : null,
  });
}

/** Without the webhook secret, auto-sync couldn't hear about calendar changes, so it isn't offered. */
const autoReady = (env: Env) => Boolean(env.INTERVALS_WEBHOOK_SECRET);

/** The session exactly as it would be written to Hevy, or null if it can't be sent as it stands. */
async function readyToSend(env: Env, user: User, today: string, eventId: string) {
  const [planned, matches] = await Promise.all([currentToken(env, user.id, "intervals").then(token => plannedSessions(token, today)), readMatches(env, user.id)]);
  const session = planned.find(({ id }) => id === eventId);
  if (!session) return null;
  const { plan, routine, hash } = await prepare(session, matches);
  return routine && hash ? { session, plan, matches, routine, hash } : null;
}

async function showSend(env: Env, user: User, today: string, eventId: string, notice: string | null): Promise<Response> {
  const [ready, slot] = await Promise.all([readyToSend(env, user, today, eventId), readSlot(env, user.id)]);
  if (!ready) return redirect("/sessions?notice=not_ready");
  const token = await currentToken(env, user.id, "hevy");
  const [{ recent, workouts }, current] = await Promise.all([recentWork(token), slot?.routineId ? readRoutine(token, slot.routineId) : null]);
  const done = await noteDone(env, user.id, slot, workouts);
  const full = notice === "full" && !current;
  return sendPage({
    ...ready, notice, replaces: current?.title ?? null, edited: current !== null && current.hash !== slot?.hevyHash && !done.has(slot?.eventId ?? ""), update: current !== null && slot?.eventId === ready.session.id,
    surprises: surprisesIn(ready.plan, ready.matches, recent),
    handOver: full ? await listRoutines(token) : null,
  });
}

/** Open to everyone. Changes nothing, so it needs no sign-in or same-origin check. */
async function showDemo(env: Env, request: Request, user: User | null): Promise<Response> {
  const form = request.method === "POST" ? await readForm(request) : new URLSearchParams();
  return demoPage(env, user, demo(todayFor(request), (form.get("text") ?? DEMO_A).slice(0, MAX_TYPED), form.get("done") === "1"));
}

const TYPED = "typed", MAX_TYPED = 5_000;

/**
 * One page that reads, matches, previews and sends a session written here, for anyone without an intervals.icu account.
 * The text travels in the form each time and is never stored.
 */
async function tryIt(env: Env, user: User, today: string, form: URLSearchParams | null): Promise<Response> {
  const text = (form?.get("text") ?? EXAMPLE).slice(0, MAX_TYPED);
  let notice: string | null = form?.has("name") ? await saveChoices(env, user, form) : null;
  const [matches, slot, token] = await Promise.all([readMatches(env, user.id), readSlot(env, user.id), currentToken(env, user.id, "hevy")]);
  const { session, plan, routine, hash } = await prepare({ id: TYPED, name: "Example session", date: today, minutes: null, description: text, typed: true }, matches);
  if (form?.has("hash") && routine) {
    if (hash !== form.get("hash")) notice = "changed";
    else if (form.has("routine") && !form.get("routine")) notice = "full";
    else {
      const outcome = await trySending(env, user, token, session, routine, form.get("routine"));
      if (outcome === "sent") return redirect("/try/sent");
      notice = outcome;
    }
  }
  const missing = unmatched(plan.exercises, matches).slice(0, MAX_CHOICES);
  const [{ recent }, templates, current] = await Promise.all([recentWork(token), missing.length ? exercises(token) : [], routine && slot?.routineId ? readRoutine(token, slot.routineId) : null]);
  const suggestions = suggest(missing, templates, recent);
  return tryPage({
    text, notice, toMatch: missing.map((item, i) => ({ ...item, suggestion: suggestions[i] })), templates, plan, matches,
    send: routine && hash ? {
      session, plan, matches, routine, hash, replaces: current?.title ?? null, edited: false, update: current !== null && slot?.eventId === TYPED,
      surprises: surprisesIn(plan, matches, recent), handOver: notice === "full" && !current ? await listRoutines(token) : null,
    } : null,
  });
}

async function trySending(env: Env, user: User, token: string, session: PlannedSession, routine: HevyRoutine, handOver: string | null): Promise<Outcome | "refused" | "unknown"> {
  try {
    return await sendRoutine(env, user.id, token, session, routine, { handOver });
  } catch (error) {
    if (error instanceof AccessEnded) throw error;
    log("send_failed", { error });
    return error instanceof ProviderError && error.refused ? "refused" : "unknown";
  }
}

/** Sends only what the person saw: if the plan or a match changed since the preview, they are shown the new version instead. */
async function send(env: Env, user: User, today: string, form: URLSearchParams): Promise<Response> {
  const eventId = form.get("event") ?? "", back = (notice: string) => redirect(`/sessions/send?event=${encodeURIComponent(eventId)}&notice=${notice}`);
  const ready = await readyToSend(env, user, today, eventId);
  if (!ready) return redirect("/sessions?notice=not_ready");
  if (ready.hash !== form.get("hash")) return back("changed");
  if (form.has("routine") && !form.get("routine")) return back("full");
  const outcome = await trySending(env, user, await currentToken(env, user.id, "hevy"), ready.session, ready.routine, form.get("routine"));
  if (outcome !== "sent") return back(outcome);
  await syncNow(env, user.id); // Clears whatever auto-sync was waiting for.
  return redirect("/sessions?notice=sent");
}

const MAX_CHOICES = 40;

/** Each choice is checked against the person's own Hevy list, so only a real exercise that fits the sets is ever saved. */
async function saveChoices(env: Env, user: User, form: URLSearchParams): Promise<"saved" | "some"> {
  const [names, kinds, picks, others] = ["name", "kind", "pick", "other"].map(field => form.getAll(field));
  const templates = await exercises(await currentToken(env, user.id, "hevy"));
  const matches: Match[] = [];
  let refused = names.length > MAX_CHOICES;
  for (const [i, name] of names.slice(0, MAX_CHOICES).entries()) {
    const kind = kinds[i] as Kind, key = nameKey(name), typed = others[i]?.trim().toLowerCase();
    if (!typed && !picks[i]) continue;
    const template = templates.find(({ id, title }) => typed ? title.toLowerCase() === typed : id === picks[i]);
    if (template && key && key.length <= 200 && KINDS.includes(kind) && canHold(template, kind)) matches.push({ key, kind, templateId: template.id, title: template.title });
    else refused = true;
  }
  await saveMatches(env, user.id, matches);
  return refused || !matches.length ? "some" : "saved";
}

/** The time zone Cloudflare works out for the request. Stored only when auto-sync is turned on or off. */
function zoneOf(request: Request): string {
  const zone = request.cf?.timezone;
  try { if (typeof zone === "string") { dayIn(zone); return zone; } } catch {}
  return "UTC";
}
const todayFor = (request: Request) => dayIn(zoneOf(request));

async function readForm(request: Request): Promise<URLSearchParams> {
  if (Number(request.headers.get("Content-Length") ?? Infinity) > 64 * 1024) throw new Error("form too large");
  return new URLSearchParams(await request.text());
}

function startAuth(env: Env, provider: Provider): Response {
  const state = randomToken();
  return redirect(authorizeUrl(env, provider, state), [cookie(stateCookie(provider), state, 600)]);
}

async function finishAuth(env: Env, provider: Provider, params: URLSearchParams, cookies: Map<string, string>, user: User | null): Promise<Response> {
  const done = clear(stateCookie(provider));
  const expected = cookies.get(stateCookie(provider)), state = params.get("state"), code = params.get("code");
  if (!expected || !state || !await sameSecret(expected, state)) return goHome("expired", [done]);
  if (params.get("error") === "access_denied") return goHome("cancelled", [done]);
  if (!code) return goHome("failed", [done]);
  let grant;
  try {
    grant = await exchangeCode(env, provider, code);
  } catch (error) {
    log("sign_in_failed", { provider, error });
    return goHome("failed", [done]);
  }
  if (provider === "intervals") {
    await saveConnection(env, user!.id, provider, grant);
    return redirect("/sessions?notice=connected", [done]);
  }
  return goHome("signed_in", [done, cookie(SESSION, await signIn(env, grant), SESSION_DAYS * 86_400)]);
}

// Our copy is deleted either way, so a failure here is logged and doesn't block the user.
async function revoke(env: Env, user: User): Promise<void> {
  if (!user.connected.includes("intervals")) return;
  try {
    const token = await accessToken(env, user.id, "intervals");
    if (token) await revokeIntervals(token);
  } catch (error) {
    log("revoke_failed", { provider: "intervals", error });
  }
}

const goHome = (notice: Notice, cookies: string[] = []) => redirect(`/?notice=${notice}`, cookies);

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ Location: location });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}

const cookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const clear = (name: string) => cookie(name, "", 0);

function readCookies(request: Request): Map<string, string> {
  const pairs = (request.headers.get("Cookie") ?? "").split(";").map(part => part.trim().split("=", 2));
  return new Map(pairs.filter((pair): pair is [string, string] => pair.length === 2 && pair[1] !== ""));
}

// Messages only: never log tokens, codes or query strings.
function log(event: string, details: { error?: unknown; [key: string]: unknown }) {
  const { error, ...rest } = details;
  const entry = JSON.stringify({ event, ...rest, ...(error ? { error: error instanceof Error ? error.message : "unknown" } : {}) });
  if (error) console.error(entry); else console.log(entry);
}

function secure(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  headers.set("Strict-Transport-Security", "max-age=31536000");
  headers.set("X-Content-Type-Options", "nosniff");
  // Not no-referrer: that makes browsers send "Origin: null" on our own forms.
  headers.set("Referrer-Policy", "same-origin");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}
