import { randomToken, sameSecret } from "./crypto";
import { authorizeUrl, exchangeCode, isReady, revokeIntervals, type Provider } from "./providers";
import { accessToken, cleanUp, deleteUser, endSession, removeConnection, saveConnection, SESSION_DAYS, signIn, userForSession, type User } from "./store";
import { homePage, messagePage, privacyPage, type Notice } from "./pages";
import { LOGO } from "./logo";
import { CSS } from "./style";

const SESSION = "__Host-session";
const stateCookie = (provider: Provider) => `__Host-oauth-${provider}`;

export default {
  async fetch(request, env) {
    try {
      return secure(await route(request, env));
    } catch (error) {
      log("request_failed", { path: new URL(request.url).pathname, error });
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
    if (pathname === "/style.css") return new Response(CSS, { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=300" } });
    if (pathname === "/logo.svg") return new Response(LOGO, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
    const auth = pathname.match(/^\/auth\/(hevy|intervals)(\/callback)?$/);
    if (auth) {
      const provider = auth[1] as Provider;
      if (!isReady(env, provider)) return messagePage("Not open yet", "This sign-in isn't set up yet. Check back soon.", 503);
      const current = provider === "intervals" ? await user() : null;
      if (provider === "intervals" && !current) return goHome("sign_in_first");
      return auth[2] ? finishAuth(env, provider, searchParams, cookies, current) : startAuth(env, provider);
    }
  }

  if (request.method === "POST" && ["/sign-out", "/disconnect/intervals", "/account/delete"].includes(pathname)) {
    if (request.headers.get("Origin") !== env.APP_ORIGIN) return messagePage("Request blocked", "That request didn't come from this site.", 403);
    const current = await user();
    if (!session || !current) return goHome("sign_in_first", [clear(SESSION)]);
    if (pathname === "/sign-out") {
      await endSession(env, session);
      return goHome("signed_out", [clear(SESSION)]);
    }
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
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  headers.set("Strict-Transport-Security", "max-age=31536000");
  headers.set("X-Content-Type-Options", "nosniff");
  // Not no-referrer: that makes browsers send "Origin: null" on our own forms.
  headers.set("Referrer-Policy", "same-origin");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return new Response(response.body, { status: response.status, headers });
}
