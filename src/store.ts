import { open, randomToken, seal, sha256 } from "./crypto";
import type { Grant, Provider } from "./providers";

const DAY = 86_400_000;
export const SESSION_DAYS = 30;
const INACTIVE_DAYS = 365;

export type User = { id: string; connected: Provider[] };
const context = (userId: string, provider: Provider, field: "access" | "refresh") => `${userId}:${provider}:${field}`;

export async function signIn(env: Env, grant: Grant): Promise<string> {
  const now = Date.now();
  const user = await env.DB.prepare(
    `INSERT INTO users (id, hevy_user_id, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?3)
     ON CONFLICT (hevy_user_id) DO UPDATE SET last_seen_at = ?3 RETURNING id`,
  ).bind(crypto.randomUUID(), grant.externalId, now).first<{ id: string }>();
  if (!user) throw new Error("user was not saved");
  const session = randomToken();
  await env.DB.batch([
    await connectionStatement(env, user.id, "hevy", grant),
    env.DB.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256(session), user.id, now + SESSION_DAYS * DAY),
  ]);
  return session;
}

export async function saveConnection(env: Env, userId: string, provider: Provider, grant: Grant): Promise<void> {
  await (await connectionStatement(env, userId, provider, grant)).run();
}

async function connectionStatement(env: Env, userId: string, provider: Provider, grant: Grant) {
  const access = await seal(env.TOKEN_KEY, grant.accessToken, context(userId, provider, "access"));
  const refresh = grant.refreshToken && await seal(env.TOKEN_KEY, grant.refreshToken, context(userId, provider, "refresh"));
  return env.DB.prepare(
    `INSERT OR REPLACE INTO connections (user_id, provider, external_id, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(userId, provider, grant.externalId, access, refresh, grant.expiresAt, Date.now());
}

export async function userForSession(env: Env, session: string): Promise<User | null> {
  const now = Date.now();
  const row = await env.DB.prepare(
    `SELECT u.id, u.last_seen_at, (SELECT group_concat(provider) FROM connections c WHERE c.user_id = u.id) AS providers
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? AND s.expires_at > ?`,
  ).bind(await sha256(session), now).first<{ id: string; last_seen_at: number; providers: string | null }>();
  if (!row) return null;
  if (row.last_seen_at < now - DAY) await env.DB.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").bind(now, row.id).run();
  return { id: row.id, connected: (row.providers?.split(",") ?? []) as Provider[] };
}

export async function accessToken(env: Env, userId: string, provider: Provider): Promise<string | null> {
  const row = await env.DB.prepare("SELECT access_token FROM connections WHERE user_id = ? AND provider = ?").bind(userId, provider).first<{ access_token: string }>();
  return row && open(env.TOKEN_KEY, row.access_token, context(userId, provider, "access"));
}

export const removeConnection = (env: Env, userId: string, provider: Provider) =>
  env.DB.prepare("DELETE FROM connections WHERE user_id = ? AND provider = ?").bind(userId, provider).run();

export const endSession = async (env: Env, session: string) =>
  env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256(session)).run();

// Connections and sessions go with the user (ON DELETE CASCADE).
export const deleteUser = (env: Env, userId: string) => env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();

export async function cleanUp(env: Env): Promise<{ sessions: number; users: number }> {
  const now = Date.now();
  const [sessions, users] = await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM users WHERE last_seen_at < ? RETURNING id").bind(now - INACTIVE_DAYS * DAY),
  ]);
  return { sessions: sessions.meta.changes, users: users.results.length };
}
