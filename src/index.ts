import { readAccount } from "./account";
import { asset } from "./assets";
import { count, countVisit } from "./count";
import { demo } from "./demo";
import { EXAMPLE, EXAMPLE_LB } from "./guide";
import { assistantPage, demoPage, settingsPage, tryPage, trySentPage } from "./pages";
import { randomToken, sameSecret, sha256 } from "./crypto";
import { lazily, openEditor, readChanges, type Changes, type Editor } from "./editor";
import { learn } from "./learn";
import { canHold, KINDS, matchKey, nameKey, unmatched, type Kind, type Matches, type Template } from "./match";
import { AccessEnded, authorizeUrl, exchangeCode, isReady, ProviderError, revokeIntervals, type Provider } from "./providers";
import { day, type HevyRoutine } from "./routine";
import { listRoutines, readRoutine, readSlot, sendRoutine, type Outcome } from "./send";
import { exercisesHash, prepare, surprisesIn, upcoming } from "./session";
import { recentWork, type PlannedSession, type Recent } from "./sources";
import { accessToken, cleanUp, deleteUser, endSession, forgetEdit, forgetMatch, removeConnection, saveChecked, saveConnection, saveEdit, saveMatches, SESSION_DAYS, signIn, userForSession, type User } from "./store";
import { DAY_STARTS, dayIn, noteDone, runDue, setAuto, settle, setTimeZone, syncIfDue, syncNow } from "./sync";
import { webhook } from "./webhooks";
import { accessEndedPage, homePage, messagePage, privacyPage, sessionsPage, type Notice, type SessionState } from "./pages";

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

  const ours = request.headers.get("Origin") === env.APP_ORIGIN, blocked = () => messagePage("Request blocked", "That request didn't come from this site.", 403);

  if (pathname === "/demo" && ["GET", "HEAD", "POST"].includes(request.method)) {
    if (request.method === "POST" && !ours) return blocked();
    const current = await user();
    countVisit(env, request, "demo");
    return (request.method === "POST" && await tooMany(env, request, current)) || showDemo(env, request, current);
  }

  if (request.method === "GET" || request.method === "HEAD") {
    if (pathname === "/") {
      const current = await user();
      if (current?.connected.includes("intervals")) return redirect("/sessions");
      if (!current && !searchParams.has("notice")) countVisit(env, request, "home");
      return homePage(env, current, searchParams.get("notice"));
    }
    if (pathname === "/settings" || pathname === "/try" || pathname === "/try/sent") {
      const current = await user();
      if (!current) return pathname === "/try" ? redirect("/demo") : goHome("sign_in_first");
      if (pathname === "/settings") return settingsPage(env, current, (await readAccount(env, current.id)).matches, searchParams.get("notice"));
      return pathname === "/try" ? tryIt(env, current, request, null) : trySentPage(env, current, day(todayFor(request), true));
    }
    if (pathname === "/exercises") {
      const current = await user();
      return current ? exerciseNames(env, current) : new Response(null, { status: 401 });
    }
    if (pathname === "/privacy") return privacyPage(env);
    if (pathname === "/plan-with-ai") return assistantPage();
    if (pathname === "/sessions") {
      const current = await user();
      if (!current) return goHome("sign_in_first");
      if (!current.connected.includes("intervals")) return redirect("/");
      return sessions(env, current, request, searchParams, null);
    }
    const file = asset(new URL(request.url));
    if (file) return file;
    const auth = pathname.match(/^\/auth\/(hevy|intervals)(\/callback)?$/);
    if (auth) {
      const provider = auth[1] as Provider;
      if (!isReady(env, provider)) return messagePage("Not open yet", "This sign-in isn't set up yet. Check back soon.", 503);
      const current = provider === "intervals" ? await user() : null;
      if (provider === "intervals" && !current) return goHome("sign_in_first");
      if (auth[2]) return await tooMany(env, request, current) ?? finishAuth(env, provider, searchParams, cookies, current);
      if (provider === "hevy") countVisit(env, request, "hevy_start");
      return startAuth(env, provider);
    }
  }

  if (request.method === "POST" && ["/sign-out", "/disconnect/intervals", "/account/delete", "/matches/forget", "/sessions", "/auto-sync", "/sync", "/try"].includes(pathname)) {
    if (!ours) return blocked();
    const current = await user();
    if (!session || !current) return goHome("sign_in_first", [clear(SESSION)]);
    const refused = await tooMany(env, request, current);
    if (refused) return refused;
    if (pathname === "/sign-out") {
      await endSession(env, session);
      return goHome("signed_out", [clear(SESSION)]);
    }
    if (pathname === "/try") return tryIt(env, current, request, await readForm(request));
    if (pathname === "/sessions") return sessions(env, current, request, new URLSearchParams(), await readForm(request));
    if (pathname === "/matches/forget") {
      const form = await readForm(request);
      await forgetMatch(env, current.id, form.get("key") ?? "", form.get("kind") ?? "");
      return redirect("/settings?notice=forgotten");
    }
    if (pathname === "/auto-sync") {
      const on = (await readForm(request)).get("on") === "1";
      if (on && !(autoReady(env) && (await readSlot(env, current.id))?.routineId)) return redirect("/sessions?notice=send_first");
      await setAuto(env, current.id, on, zoneOf(request) ?? "UTC");
      count(env, on ? "auto_on" : "auto_off");
      if (on) await syncIfDue(env, current.id, true);
      return redirect(`/sessions?notice=${on ? "auto_on" : "auto_off"}`);
    }
    if (pathname === "/sync") {
      await syncNow(env, current.id);
      return redirect("/sessions?notice=synced");
    }
    await revoke(env, current);
    if (pathname === "/disconnect/intervals") {
      await setAuto(env, current.id, false, zoneOf(request) ?? "UTC");
      await removeConnection(env, current.id, "intervals");
      return goHome("intervals_disconnected");
    }
    await deleteUser(env, current.id);
    count(env, "left");
    return goHome("deleted", [clear(SESSION)]);
  }

  return messagePage("Page not found", "There's nothing at this address.", 404);
}

/**
 * Asked before every form and sign-in attempt, because database writes and sign-ins come out of limits everyone here shares.
 * Sixty a minute is far more than a person needs. Reading a page isn't counted: it only uses that person's own Hevy allowance.
 */
async function tooMany(env: Env, request: Request, user: User | null): Promise<Response | null> {
  const { success } = await env.LIMITER.limit({ key: user?.id ?? request.headers.get("CF-Connecting-IP") ?? "unknown" });
  return success ? null : messagePage("That's a lot of requests", "Nothing was changed by this one. Please wait a minute, then try again.", 429);
}

/** Every planned session, with one of them open to check, change and send. A submitted form is applied first and the result shown in the same reply. */
async function sessions(env: Env, user: User, request: Request, params: URLSearchParams, form: URLSearchParams | null): Promise<Response> {
  const account = await readAccount(env, user.id), token = await account.token("hevy"), templates = lazily(token);
  let { matches, slot, sync } = account;
  // The same day as auto-sync's, so a session done late at night doesn't vanish at midnight.
  const zone = zoneOf(request), today = dayIn(zone ?? sync.timeZone ?? "UTC", Date.now() - DAY_STARTS);
  if (sync.auto && zone && zone !== sync.timeZone) await setTimeZone(env, user.id, zone);
  const routineNow = () => slot?.routineId ? readRoutine(token, slot.routineId) : null;
  let [planned, { recent, workouts }, current] = await Promise.all([upcoming(account, today), recentWork(token), routineNow()]);
  const done = await noteDone(env, user.id, slot, workouts, account.done);
  const undone = planned.filter(({ id }) => !done.has(id)), wanted = form?.get("event") ?? params.get("event");
  const again = async () => { [{ slot, sync }, current] = await Promise.all([readAccount(env, user.id), routineNow()]); };
  const syncWith = (matches: Matches, planned: PlannedSession[]) => syncNow(env, user.id, { account: { ...account, matches, slot }, planned, recent, workouts, current, templates });
  if (sync.auto) {
    const learned = await learn(env, user.id, slot, matches, planned, recent, current, templates);
    ({ matches, slot } = learned);
    // Auto-sync may have been waiting for exactly this.
    if (learned.changed && sync.held && !sync.due) { await syncWith(matches, planned); await again(); }
  }
  const inHevy = undone.find(({ id }) => slot?.routineId && id === slot.eventId);
  let open = undone.find(({ id }) => id === wanted) ?? (form ? undefined : inHevy ?? undone[0]);
  if (form && !open) return redirect("/sessions?notice=not_ready");
  let notice = params.get("notice"), editor: Editor | null = null;
  if (open && form) {
    if (form.get("do") === "seen") { await forgetEdit(env, user.id, open.id); return redirect(`/sessions?event=${encodeURIComponent(open.id)}`); }
    const applied = await apply(env, user, token, open, matches, recent, templates, form, async changes => {
      if (changes.textChanged) await saveEdit(env, user.id, open!, open!.original ?? open!.description, changes.text);
    }, (session, matches) => syncWith(matches, planned.map(other => other.id === session.id ? session : other)));
    if (applied.done) return redirect(`/sessions?event=${encodeURIComponent(open.id)}&notice=${applied.notice}`);
    ({ notice, editor, matches } = applied);
    open = applied.session;
    planned = planned.map(session => session.id === open!.id ? open! : session);
    // Auto-sync may have sent the change already.
    if (applied.saved && sync.auto) await again();
    if (applied.saved && slot?.eventId === open.id && editor.hash && slot.sentHash === editor.hash) notice = "in_sync";
  }
  if (open) editor ??= await openEditor(open, matches, recent, templates);
  const state = ({ id }: PlannedSession, hash: string | null): SessionState =>
    done.has(id) ? "done" : current && slot?.eventId === id ? slot.sentHash === hash && hash ? "sent" : "changed" : hash ? "ready" : "waiting";
  const listed = await Promise.all(planned.map(async session => {
    const prepared = session.id === open?.id ? editor! : await prepare(session, matches);
    const toCheck = unmatched(prepared.plan.exercises, matches).length + prepared.plan.problems.length + (await surprisesIn(prepared, matches, recent)).length;
    return { ...prepared, state: state(session, prepared.hash), toCheck };
  }));
  return sessionsPage({
    sessions: listed, matches, notice, sync: autoReady(env) && (slot?.routineId || sync.auto) ? sync : null,
    open: editor && {
      ...editor, state: listed.find(({ session }) => session.id === open!.id)!.state, seen: await sha256(open!.description),
      replaces: current?.title ?? null, update: current !== null && slot?.eventId === open!.id,
      changedInHevy: current !== null && current.hash !== slot?.hevyHash && !done.has(slot?.eventId ?? ""),
      handOver: notice === "full" && !current ? await listRoutines(token) : null,
    },
  });
}

type Applied = { done: boolean; notice: string | null; saved: boolean; session: PlannedSession; matches: Matches; editor: Editor };

/**
 * Applies one submitted form, then sends the session if that was asked for. Only what the person has seen is ever sent:
 * after a change to the text, or a number that now looks wrong, they are shown the result first.
 */
async function apply(env: Env, user: User, token: string, session: PlannedSession, matches: Matches, recent: Recent, templates: () => Promise<Template[]>, form: URLSearchParams, keep: (changes: Changes) => Promise<void>, sync: (session: PlannedSession, matches: Matches) => Promise<void>): Promise<Applied> {
  const action = form.get("do") ?? "save", show = async (notice: string | null, changes?: Changes): Promise<Applied> => ({
    done: false, notice, session, matches, saved: Boolean(changes && (changes.textChanged || changes.chosen.length)), editor: await openEditor(session, matches, recent, templates, changes?.refusals),
  });
  if (form.has("seen") && form.get("seen") !== await sha256(session.description)) return show("changed");
  if (action === "reset" && session.original !== undefined) {
    await forgetEdit(env, user.id, session.id);
    await sync({ ...session, description: session.original, original: undefined }, matches);
    return { ...await show(null), done: true, notice: "reset" };
  }
  const changes = await readChanges(form, session.description, matches, templates), { textChanged, chosen } = changes, refused = changes.refusals.size > 0;
  if (changes.text.length > MAX_TEXT) return show("too_long");
  await Promise.all([keep(changes), saveMatches(env, user.id, chosen)]);
  if (textChanged) session = { ...session, description: changes.text, original: session.original ?? session.description, replaced: false };
  if (chosen.length) matches = new Map([...matches, ...chosen.map(match => [matchKey(match.kind, match.key), match] as const)]);
  const ask = action === "send" || action === "confirm";
  if (!ask || textChanged || refused) {
    if (textChanged || chosen.length) await sync(session, matches);
    return show(refused ? "some" : changes.unread ? "unread" : ask ? "updated" : textChanged || chosen.length ? "saved" : null, changes);
  }
  const shown = await show(null, changes), { routine, hash, assumed, warned } = shown.editor;
  if (!routine) return { ...shown, notice: "choose" };
  if (!chosen.length && hash !== form.get("hash")) return { ...shown, notice: "changed" };
  // Any other warning was already on the page.
  if (shown.editor.rows.some(({ exercise, last }) => last && chosen.some(({ key }) => key === nameKey(exercise!.name)))) return { ...shown, notice: "check" };
  if (action === "confirm") {
    await saveMatches(env, user.id, assumed);
    if (warned) {
      const checked = await exercisesHash(routine);
      await saveChecked(env, user.id, session, checked);
      session = { ...session, checked };
    }
    await sync(session, shown.editor.matches);
    // Auto-sync would still wait for a line that can't be read.
    if (shown.editor.plan.problems.length) return { ...shown, notice: "unread" };
    return { ...shown, done: true, notice: "checked" };
  }
  if (form.has("routine") && !form.get("routine")) return { ...shown, notice: "full" };
  const outcome = await sendNow(env, user, token, session, routine, form.get("routine"));
  if (outcome !== "sent") return { ...shown, notice: outcome };
  await saveMatches(env, user.id, assumed); // Sending it is the person's yes to these.
  if (!session.typed) await settle(env, user.id);
  if (session.replaced) await forgetEdit(env, user.id, session.id);
  return { ...shown, done: true, notice: "sent" };
}

async function sendNow(env: Env, user: User, token: string, session: PlannedSession, routine: HevyRoutine, handOver: string | null): Promise<Outcome | "refused" | "unknown"> {
  try {
    const outcome = await sendRoutine(env, user.id, token, session, routine, { handOver });
    if (outcome === "sent") count(env, session.typed ? "example_sent" : "sent");
    return outcome;
  } catch (error) {
    if (error instanceof AccessEnded) throw error;
    count(env, "send_failed");
    log("send_failed", { error });
    return error instanceof ProviderError && error.refused ? "refused" : "unknown";
  }
}

const TYPED = "typed", MAX_TYPED = 5_000, MAX_TEXT = 20_000;

/** The same screen for a session written here, for anyone without an intervals.icu account. The text travels in the form each time and is never stored. */
async function tryIt(env: Env, user: User, request: Request, form: URLSearchParams | null): Promise<Response> {
  const account = await readAccount(env, user.id), { matches, slot } = account, token = await account.token("hevy"), templates = lazily(token);
  const [{ recent }, current] = await Promise.all([recentWork(token), slot?.routineId ? readRoutine(token, slot.routineId) : null]);
  const session: PlannedSession = { id: TYPED, name: "Example session", date: todayFor(request), minutes: null, description: (form?.get("text") ?? (unitOf(request) === "lb" ? EXAMPLE_LB : EXAMPLE)).slice(0, MAX_TYPED), typed: true };
  const applied = form?.has("do") || form?.has("remove") ? await apply(env, user, token, session, matches, recent, templates, form, async () => {}, () => syncNow(env, user.id)) : null;
  if (applied?.done) return redirect("/try/sent");
  const editor = applied?.editor ?? await openEditor(session, matches, recent, templates), notice = applied?.notice ?? null;
  return tryPage(notice, {
    ...editor, state: "ready", seen: null, replaces: current?.title ?? null, update: current !== null && slot?.eventId === TYPED, changedInHevy: false,
    handOver: notice === "full" && !current ? await listRoutines(token) : null,
  });
}

/** For searching while someone types: each name in the person's Hevy list, with which kinds of sets it can hold. Kept by their browser for a few minutes. */
async function exerciseNames(env: Env, user: User): Promise<Response> {
  const list = await lazily(await (await readAccount(env, user.id)).token("hevy"))();
  return Response.json(list.map(template => [template.title, KINDS.filter(kind => canHold(template, kind)).join(" ")]), { headers: { "Cache-Control": "private, max-age=600", Vary: "Cookie" } });
}

/** Without the webhook secret, auto-sync couldn't hear about calendar changes, so it isn't offered. */
const autoReady = (env: Env) => Boolean(env.INTERVALS_WEBHOOK_SECRET);

/** Open to everyone, and changes nothing. */
async function showDemo(env: Env, request: Request, user: User | null): Promise<Response> {
  const form = request.method === "POST" ? await readForm(request) : new URLSearchParams();
  if (form.get("done") === "1") count(env, "demo_sent");
  return demoPage(env, user, demo(todayFor(request), form.get("text")?.slice(0, MAX_TYPED) ?? null, form.get("done") === "1", unitOf(request)));
}

/** Only for the made-up sessions. A real one says which it means. */
const unitOf = (request: Request) => request.cf?.country === "US" ? "lb" : "kg";

/** The time zone Cloudflare works out for the request. Stored only for people with auto-sync set up. */
function zoneOf(request: Request): string | null {
  const zone = request.cf?.timezone;
  try { if (typeof zone === "string") { dayIn(zone); return zone; } } catch {}
  return null;
}
const todayFor = (request: Request) => dayIn(zoneOf(request) ?? "UTC");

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
    count(env, "calendar_done");
    return redirect("/sessions?notice=connected", [done]);
  }
  const before = cookies.get(SESSION);
  if (before) await endSession(env, before); // So a replaced sign-in can't be used again.
  const { session, isNew } = await signIn(env, grant);
  count(env, isNew ? "joined" : "returned");
  return goHome("signed_in", [done, cookie(SESSION, session, SESSION_DAYS * 86_400)]);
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
  headers.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  headers.set("Strict-Transport-Security", "max-age=31536000");
  headers.set("X-Content-Type-Options", "nosniff");
  // Not no-referrer: that makes browsers send "Origin: null" on our own forms.
  headers.set("Referrer-Policy", "same-origin");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}
