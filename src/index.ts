import { asset } from "./assets";
import { assistantPage } from "./pages";
import { randomToken, sameSecret } from "./crypto";
import { canHold, KINDS, matchFor, nameKey, suggest, unmatched, type Kind, type Match } from "./match";
import { readPlan } from "./plan";
import { AccessEnded, authorizeUrl, exchangeCode, isReady, ProviderError, revokeIntervals, type Provider } from "./providers";
import { toRoutine } from "./routine";
import { fingerprint, listRoutines, readRoutine, readSlot, sendRoutine, surprises } from "./send";
import { exercises, plannedSessions, recentWork } from "./sources";
import { accessToken, cleanUp, currentToken, deleteUser, endSession, forgetMatch, readMatches, removeConnection, saveConnection, saveMatches, SESSION_DAYS, signIn, userForSession, type User } from "./store";
import { accessEndedPage, homePage, messagePage, privacyPage, sendPage, sessionsPage, type Notice } from "./pages";

const SESSION = "__Host-session";
const stateCookie = (provider: Provider) => `__Host-oauth-${provider}`;

export default {
  async fetch(request, env) {
    try {
      return secure(await route(request, env));
    } catch (error) {
      if (error instanceof AccessEnded) return secure(accessEndedPage(error.provider));
      log("request_failed", { path: new URL(request.url).pathname, error });
      if (error instanceof ProviderError || (error instanceof Error && error.name === "TimeoutError")) {
        return secure(messagePage("Couldn't reach Hevy or intervals.icu", "One of them didn't answer properly. Nothing was changed. Please try again in a minute.", 502));
      }
      return secure(messagePage("Something went wrong", "That didn't work, and nothing was changed in Hevy. Please try again.", 500));
    }
  },
  async scheduled(_event, env) {
    log("clean_up", await cleanUp(env));
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const cookies = readCookies(request);
  const session = cookies.get(SESSION);
  const user = () => session ? userForSession(env, session) : Promise.resolve(null);

  if (request.method === "GET" || request.method === "HEAD") {
    if (pathname === "/") return homePage(env, await user(), searchParams.get("notice"));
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

  if (request.method === "POST" && ["/sign-out", "/disconnect/intervals", "/account/delete", "/matches", "/matches/forget", "/sessions/send"].includes(pathname)) {
    if (request.headers.get("Origin") !== env.APP_ORIGIN) return messagePage("Request blocked", "That request didn't come from this site.", 403);
    const current = await user();
    if (!session || !current) return goHome("sign_in_first", [clear(SESSION)]);
    if (pathname === "/sign-out") {
      await endSession(env, session);
      return goHome("signed_out", [clear(SESSION)]);
    }
    if (pathname === "/matches") return saveChoices(env, current, await readForm(request));
    if (pathname === "/matches/forget") {
      const form = await readForm(request);
      await forgetMatch(env, current.id, form.get("key") ?? "", form.get("kind") ?? "");
      return redirect("/sessions?notice=forgotten");
    }
    if (pathname === "/sessions/send") return send(env, current, todayFor(request), await readForm(request));
    await revoke(env, current);
    if (pathname === "/disconnect/intervals") {
      await removeConnection(env, current.id, "intervals");
      return goHome("intervals_disconnected");
    }
    await deleteUser(env, current.id);
    return goHome("deleted", [clear(SESSION)]);
  }

  return messagePage("Page not found", "There's nothing at this address.", 404);
}

async function showSessions(env: Env, user: User, today: string, notice: string | null): Promise<Response> {
  const [planned, matches, slot] = await Promise.all([currentToken(env, user.id, "intervals").then(token => plannedSessions(token, today)), readMatches(env, user.id), readSlot(env, user.id)]);
  const sessions = await Promise.all(planned.map(async session => {
    const plan = readPlan(session.description), ready = plan.exercises.length > 0 && !unmatched(plan.exercises, matches).length;
    const inHevy = slot?.eventId === session.id && slot.routineId;
    const state = !ready ? "waiting" as const : !inHevy ? "ready" as const : slot.sentHash === await fingerprint(toRoutine(plan, session, matches)) ? "sent" as const : "changed" as const;
    return { session, plan, state };
  }));
  const missing = unmatched(sessions.flatMap(({ plan }) => plan.exercises), matches).slice(0, MAX_CHOICES);
  if (!missing.length) return sessionsPage({ sessions, matches, toMatch: [], templates: [], notice });
  const token = await currentToken(env, user.id, "hevy");
  const [templates, used] = await Promise.all([exercises(token), recentWork(token)]);
  const suggestions = suggest(missing, templates, used);
  return sessionsPage({ sessions, matches, toMatch: missing.map((item, i) => ({ ...item, suggestion: suggestions[i] })), templates, notice });
}

/** The session exactly as it would be written to Hevy, or null if it can't be sent as it stands. */
async function readyToSend(env: Env, user: User, today: string, eventId: string) {
  const [planned, matches] = await Promise.all([currentToken(env, user.id, "intervals").then(token => plannedSessions(token, today)), readMatches(env, user.id)]);
  const session = planned.find(({ id }) => id === eventId);
  if (!session) return null;
  const plan = readPlan(session.description);
  if (!plan.exercises.length || unmatched(plan.exercises, matches).length) return null;
  const routine = toRoutine(plan, session, matches);
  return { session, plan, matches, routine, hash: await fingerprint(routine) };
}

async function showSend(env: Env, user: User, today: string, eventId: string, notice: string | null): Promise<Response> {
  const [ready, slot] = await Promise.all([readyToSend(env, user, today, eventId), readSlot(env, user.id)]);
  if (!ready) return redirect("/sessions?notice=not_ready");
  const token = await currentToken(env, user.id, "hevy");
  const [recent, current] = await Promise.all([recentWork(token), slot?.routineId ? readRoutine(token, slot.routineId) : null]);
  const full = notice === "full" && !current;
  return sendPage({
    ...ready, notice, replaces: current?.title ?? null, edited: current !== null && current.hash !== slot?.hevyHash, update: current !== null && slot?.eventId === ready.session.id,
    surprises: surprises(ready.plan.exercises.map(exercise => ({ exercise, ...matchFor(exercise, ready.matches)! })), recent),
    handOver: full ? await listRoutines(token) : null,
  });
}

/** Sends only what the person saw: if the plan or a match changed since the preview, they are shown the new version instead. */
async function send(env: Env, user: User, today: string, form: URLSearchParams): Promise<Response> {
  const eventId = form.get("event") ?? "", back = (notice: string) => redirect(`/sessions/send?event=${encodeURIComponent(eventId)}&notice=${notice}`);
  const ready = await readyToSend(env, user, today, eventId);
  if (!ready) return redirect("/sessions?notice=not_ready");
  if (ready.hash !== form.get("hash")) return back("changed");
  if (form.has("routine") && !form.get("routine")) return back("full");
  try {
    const outcome = await sendRoutine(env, user.id, await currentToken(env, user.id, "hevy"), ready.session, ready.routine, form.get("routine"));
    return outcome === "sent" ? redirect("/sessions?notice=sent") : back(outcome);
  } catch (error) {
    if (error instanceof AccessEnded) throw error;
    log("send_failed", { error });
    return back(error instanceof ProviderError && error.refused ? "refused" : "unknown");
  }
}

const MAX_CHOICES = 40;

/** Each choice is checked against the person's own Hevy list, so only a real exercise that fits the sets is ever saved. */
async function saveChoices(env: Env, user: User, form: URLSearchParams): Promise<Response> {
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
  return redirect(`/sessions?notice=${refused || !matches.length ? "some" : "saved"}`);
}

/** Today where the person is, going by the time zone Cloudflare works out for the request. Not stored. */
function todayFor(request: Request): string {
  const format = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  try { return format((request.cf?.timezone as string | undefined) ?? "UTC"); } catch { return format("UTC"); }
}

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
    return goHome("intervals_connected", [done]);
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
