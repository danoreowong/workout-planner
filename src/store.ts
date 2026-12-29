import { open, randomToken, seal, sha256 } from "./crypto";
import { matchKey, type Kind, type Match, type Matches } from "./match";
import { AccessEnded, ProviderError, refreshHevy, type Grant, type Provider } from "./providers";

const DAY = 86_400_000;
export const SESSION_DAYS = 30;
const INACTIVE_DAYS = 365, ENDED_DAYS = 30;

export type User = { id: string; connected: Provider[] };
const context = (userId: string, provider: Provider, field: "access" | "refresh") => `${userId}:${provider}:${field}`;

export async function signIn(env: Env, grant: Grant): Promise<{ session: string; isNew: boolean }> {
  const now = Date.now();
  const user = await env.DB.prepare(
    `INSERT INTO users (id, hevy_user_id, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?3)
     ON CONFLICT (hevy_user_id) DO UPDATE SET last_seen_at = ?3 RETURNING id, created_at`,
  ).bind(crypto.randomUUID(), grant.externalId, now).first<{ id: string; created_at: number }>();
  if (!user) throw new Error("user was not saved");
  const session = randomToken();
  await env.DB.batch([
    await connectionStatement(env, user.id, "hevy", grant),
    env.DB.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(await sha256(session), user.id, now + SESSION_DAYS * DAY),
  ]);
  return { session, isNew: user.created_at === now };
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

const RENEW_BEFORE = 60_000, RENEWAL_TIME = 20_000, WAIT = 500;

export type TokenRow = { access_token: string; refresh_token: string | null; expires_at: number | null; refreshing_until: number | null };

/** A token that works now. Hevy's last an hour, and each refresh token works once, so only one request at a time may renew it. `known` saves reading the row again. */
export async function currentToken(env: Env, userId: string, provider: Provider, known?: TokenRow): Promise<string> {
  for (let waited = 0; waited < RENEWAL_TIME / 2; waited += WAIT) {
    const row = known ?? await env.DB.prepare("SELECT access_token, refresh_token, expires_at, refreshing_until FROM connections WHERE user_id = ? AND provider = ?")
      .bind(userId, provider).first<TokenRow>();
    known = undefined;
    if (!row) throw new AccessEnded(provider);
    const now = Date.now();
    if (row.expires_at === null || row.expires_at > now + RENEW_BEFORE) return open(env.TOKEN_KEY, row.access_token, context(userId, provider, "access"));
    if (!row.refresh_token) throw new AccessEnded(provider);
    if ((row.refreshing_until ?? 0) <= now) {
      const claimed = await env.DB.prepare(
        "UPDATE connections SET refreshing_until = ?1 WHERE user_id = ?2 AND provider = ?3 AND refresh_token = ?4 AND coalesce(refreshing_until, 0) <= ?5 RETURNING user_id",
      ).bind(now + RENEWAL_TIME, userId, provider, row.refresh_token, now).first();
      if (claimed) return renew(env, userId, row.refresh_token);
    }
    await scheduler.wait(WAIT);
  }
  throw new ProviderError(`${provider} token renewal took too long`);
}

async function renew(env: Env, userId: string, sealed: string): Promise<string> {
  const grant = await refreshHevy(env, await open(env.TOKEN_KEY, sealed, context(userId, "hevy", "refresh"))).catch(async error => {
    // Access was ended in Hevy. The rest is kept for a while, in case they connect again.
    if (error instanceof AccessEnded && error.refused) await env.DB.prepare("DELETE FROM connections WHERE user_id = ? AND provider = 'hevy' AND refresh_token = ?").bind(userId, sealed).run();
    throw error;
  });
  const access = await seal(env.TOKEN_KEY, grant.accessToken, context(userId, "hevy", "access"));
  const refresh = await seal(env.TOKEN_KEY, grant.refreshToken!, context(userId, "hevy", "refresh"));
  // Saved before use. The last condition leaves a newer sign-in alone.
  await env.DB.prepare(
    "UPDATE connections SET access_token = ?, refresh_token = ?, expires_at = ?, refreshing_until = NULL, updated_at = ? WHERE user_id = ? AND provider = 'hevy' AND refresh_token = ?",
  ).bind(access, refresh, grant.expiresAt, Date.now(), userId, sealed).run();
  return grant.accessToken;
}

export type MatchRow = { name_key: string; kind: Kind; template_id: string; title: string };
export const toMatches = (rows: MatchRow[]): Matches =>
  new Map(rows.map(row => [matchKey(row.kind, row.name_key), { key: row.name_key, kind: row.kind, templateId: row.template_id, title: row.title }]));

export type EditRow = { event_id: string; source_hash: string; text: string };
export type Edits = ReadonlyMap<string, { sourceHash: string; text: string }>;
export const toEdits = (rows: EditRow[]): Edits => new Map(rows.map(row => [row.event_id, { sourceHash: row.source_hash, text: row.text }]));

/** Keeps the person's own version of a session, or drops it when it says the same as the calendar again. */
export async function saveEdit(env: Env, userId: string, { id, date }: { id: string; date: string }, source: string, text: string): Promise<void> {
  if (text === source) await forgetEdit(env, userId, id);
  else await env.DB.prepare("INSERT OR REPLACE INTO edits (user_id, event_id, event_date, source_hash, text) VALUES (?, ?, ?, ?, ?)").bind(userId, id, date, await sha256(source), text).run();
}

export const forgetEdit = (env: Env, userId: string, eventId: string) => env.DB.prepare("DELETE FROM edits WHERE user_id = ? AND event_id = ?").bind(userId, eventId).run();

/** Remembers that the person has looked at an unusual number in this session and it's right. */
export const saveChecked = (env: Env, userId: string, { id, date }: { id: string; date: string }, hash: string) =>
  env.DB.prepare("INSERT OR REPLACE INTO checked (user_id, event_id, event_date, hash) VALUES (?, ?, ?, ?)").bind(userId, id, date, hash).run();

export async function saveMatches(env: Env, userId: string, matches: Match[]): Promise<void> {
  if (!matches.length) return;
  const statement = env.DB.prepare("INSERT OR REPLACE INTO matches (user_id, name_key, kind, template_id, title, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
  await env.DB.batch(matches.map(match => statement.bind(userId, match.key, match.kind, match.templateId, match.title, Date.now())));
}

export const forgetMatch = (env: Env, userId: string, key: string, kind: string) =>
  env.DB.prepare("DELETE FROM matches WHERE user_id = ? AND name_key = ? AND kind = ?").bind(userId, key, kind).run();

export const removeConnection = (env: Env, userId: string, provider: Provider) =>
  env.DB.prepare("DELETE FROM connections WHERE user_id = ? AND provider = ?").bind(userId, provider).run();

export const endSession = async (env: Env, session: string) =>
  env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(await sha256(session)).run();

// Everything else goes with the user (ON DELETE CASCADE).
export const deleteUser = (env: Env, userId: string) => env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();

export async function cleanUp(env: Env): Promise<{ sessions: number; users: number }> {
  const now = Date.now();
  const [sessions, users] = await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM users WHERE last_seen_at < ?1 OR (last_seen_at < ?2 AND id NOT IN (SELECT user_id FROM connections WHERE provider = 'hevy')) RETURNING id").bind(now - INACTIVE_DAYS * DAY, now - ENDED_DAYS * DAY),
    ...["done", "edits", "checked"].map(table => env.DB.prepare(`DELETE FROM ${table} WHERE event_date < ?`).bind(new Date(now - 30 * DAY).toISOString().slice(0, 10))),
  ]);
  return { sessions: sessions.meta.changes, users: users.results.length };
}
