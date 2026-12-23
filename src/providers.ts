import { validKey } from "./crypto";

export type Provider = "hevy" | "intervals";
export type Grant = { externalId: string; accessToken: string; refreshToken: string | null; expiresAt: number | null };
export class ProviderError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly code: string | null = null) { super(message); }
  /** The service said no, so nothing was changed. Otherwise a write may or may not have happened. */
  get refused() { return this.status !== null && this.status >= 400 && this.status < 500 && this.status !== 408; }
}
/** The person has to approve access again. */
export class AccessEnded extends Error {
  /** `refused` when the service itself said the stored token is no good any more. */
  constructor(readonly provider: Provider, readonly refused = false) { super(`${provider} access has ended`); }
}

const TIMEOUT_MS = 8_000, WRITE_TIMEOUT_MS = 20_000;
const MAX_BODY = 1024 * 1024;

export function isReady(env: Env, provider: Provider): boolean {
  const [id, secret] = credentials(env, provider);
  return Boolean(id && secret && validKey(env.TOKEN_KEY));
}

const credentials = (env: Env, provider: Provider) =>
  provider === "hevy" ? [env.HEVY_CLIENT_ID, env.HEVY_CLIENT_SECRET] : [env.INTERVALS_CLIENT_ID, env.INTERVALS_CLIENT_SECRET];

export const redirectUri = (env: Env, provider: Provider) => `${env.APP_ORIGIN}/auth/${provider}/callback`;

export function authorizeUrl(env: Env, provider: Provider, state: string): string {
  const url = new URL(provider === "hevy" ? "https://hevy.com/oauth/authorize" : "https://intervals.icu/oauth/authorize");
  url.searchParams.set("client_id", credentials(env, provider)[0]);
  url.searchParams.set("redirect_uri", redirectUri(env, provider));
  // Hevy scopes are fixed when the app is created, so only intervals.icu takes them here.
  if (provider === "intervals") url.searchParams.set("scope", "CALENDAR:READ");
  url.searchParams.set("state", state);
  return url.toString();
}

export const exchangeCode = (env: Env, provider: Provider, code: string) => requestGrant(env, provider, { grant_type: "authorization_code", code });

/** Hevy refresh tokens work once: only call this through currentToken in store.ts, which makes sure of that. */
export const refreshHevy = (env: Env, refreshToken: string) => requestGrant(env, "hevy", { grant_type: "refresh_token", refresh_token: refreshToken });

async function requestGrant(env: Env, provider: Provider, fields: Record<string, string>): Promise<Grant> {
  const [client_id, client_secret] = credentials(env, provider);
  const response = await fetch(provider === "hevy" ? "https://hevy.com/api/token" : "https://intervals.icu/api/oauth/token", {
    method: "POST",
    body: new URLSearchParams({ ...fields, client_id, client_secret }),
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const { error } = await readJson(response).catch(() => ({ error: null }));
    if (response.status === 400 && fields.refresh_token) throw new AccessEnded(provider, error === "invalid_grant");
    throw new ProviderError(`${provider} token request returned ${response.status}`);
  }
  const data = await readJson(response);
  const accessToken = text(data.access_token);
  if (provider === "hevy") {
    const externalId = text(data.user_id), refreshToken = text(data.refresh_token);
    if (!accessToken || !externalId || !refreshToken || typeof data.expires_in !== "number") throw new ProviderError("hevy token response is missing fields");
    return { externalId, accessToken, refreshToken, expiresAt: Date.now() + data.expires_in * 1000 };
  }
  const externalId = text((data.athlete as { id?: unknown } | undefined)?.id);
  if (!accessToken || !externalId) throw new ProviderError("intervals token response is missing fields");
  if (!/(^|[\s,])CALENDAR:(READ|WRITE)($|[\s,])/.test(text(data.scope) ?? "")) throw new ProviderError("intervals calendar access was not granted");
  // intervals.icu issues no refresh token or expiry.
  return { externalId, accessToken, refreshToken: null, expiresAt: null };
}

export async function callJson(provider: Provider, url: string, token: string, method: "GET" | "POST" | "PUT" = "GET", body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(method === "GET" ? TIMEOUT_MS : WRITE_TIMEOUT_MS),
  });
  if (response.ok) return readJson(response);
  if (response.status === 401) { await response.body?.cancel(); throw new AccessEnded(provider); }
  const { error } = await readJson(response).catch(() => ({ error: null }));
  const code = typeof error === "string" && /^[a-z-]{1,60}$/.test(error) ? error : null;
  throw new ProviderError(`${provider} returned ${response.status} for ${method} ${new URL(url).pathname}`, response.status, code);
}

// Tells intervals.icu to drop the connection, which also stops its webhooks. Hevy has no equivalent call.
export async function revokeIntervals(accessToken: string): Promise<void> {
  const response = await fetch("https://intervals.icu/api/v1/disconnect-app", {
    method: "DELETE", headers: { Authorization: `Bearer ${accessToken}` }, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (!response.ok) throw new ProviderError(`intervals disconnect returned ${response.status}`);
}

const text = (value: unknown) => typeof value === "string" && value ? value : typeof value === "number" ? String(value) : null;

async function readJson(response: Response): Promise<Record<string, unknown>> {
  if (Number(response.headers.get("Content-Length") ?? 0) > MAX_BODY) { await response.body?.cancel(); throw new ProviderError("response too large"); }
  const body = await response.text();
  if (body.length > MAX_BODY) throw new ProviderError("response too large");
  try {
    const data: unknown = JSON.parse(body);
    if (data && typeof data === "object") return data as Record<string, unknown>;
  } catch {}
  throw new ProviderError("response was not JSON");
}
