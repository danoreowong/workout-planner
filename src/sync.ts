import { readAccount, type Account } from "./account";
import { count } from "./count";
import { lazily } from "./editor";
import { learn } from "./learn";
import type { Template } from "./match";
import { AccessEnded, ProviderError } from "./providers";
import { sessionTitle } from "./routine";
import { markOutOfDate, readRoutine, sendRoutine, type HevyCopy, type Slot } from "./send";
import { prepare, surprisesIn, upcoming } from "./session";
import { recentWork, type LoggedWorkout, type PlannedSession, type Recent } from "./sources";

// Keeps the routine on the next planned session. Webhooks, the new-day check and "Sync now" only mark someone as due;
// one place does the work, so a missed or repeated message can't leave things half done.

/** Why auto-sync is waiting for the person. No session is written to Hevy in any of these cases. */
export type Held = "match" | "problem" | "surprise" | "edited" | "deleted" | "access" | "failed";
export type SyncState = { auto: boolean; syncedAt: number | null; held: Held | null; due: boolean; timeZone: string | null };

export type SyncRow = { auto: number; synced_at: number | null; held: Held | null; due_at: number | null; time_zone: string };
export const toSync = (row: SyncRow | undefined): SyncState => ({ auto: row?.auto === 1, syncedAt: row?.synced_at ?? null, held: row?.held ?? null, due: row?.due_at != null, timeZone: row?.time_zone ?? null });

/** After someone sends a session themselves, there's nothing left to wait for. A message that has just arrived still counts. */
export const settle = (env: Env, userId: string) => env.DB.prepare("UPDATE sync SET held = NULL, synced_at = ? WHERE user_id = ? AND auto = 1").bind(Date.now(), userId).run();

export const setAuto = (env: Env, userId: string, auto: boolean, timeZone: string) => env.DB.prepare(
  `INSERT INTO sync (user_id, auto, time_zone, due_at) VALUES (?1, ?2, ?3, ?4)
   ON CONFLICT (user_id) DO UPDATE SET auto = ?2, time_zone = ?3, due_at = ?4, attempts = 0, held = NULL`,
).bind(userId, auto ? 1 : 0, timeZone, auto ? Date.now() : null).run();

/** For someone who has travelled. */
export const setTimeZone = (env: Env, userId: string, timeZone: string) => env.DB.prepare("UPDATE sync SET time_zone = ? WHERE user_id = ?").bind(timeZone, userId).run();

/** Marks people with auto-sync on as due, and returns who they are. */
export async function markDue(env: Env, by: "users.hevy_user_id" | "connections.external_id" | "users.id", values: string[]): Promise<string[]> {
  if (!values.length) return [];
  const who = by === "connections.external_id" ? "SELECT user_id FROM connections WHERE provider = 'intervals' AND external_id IN" : `SELECT id FROM users WHERE ${by} IN`;
  const { results } = await env.DB.prepare(`UPDATE sync SET due_at = ?, attempts = 0 WHERE auto = 1 AND user_id IN (${who} (SELECT value FROM json_each(?))) RETURNING user_id`)
    .bind(Date.now(), JSON.stringify(values)).all<{ user_id: string }>();
  return results.map(row => row.user_id);
}

/** What a page has just read. Passing it on saves asking both services for the same things again while someone waits. */
export type Known = { account: Account; planned: PlannedSession[]; recent: Recent; workouts: LoggedWorkout[]; current: HevyCopy | null; templates: () => Promise<Template[]> };

/** For something the person has just done on this site. Does nothing if they haven't turned auto-sync on. */
export async function syncNow(env: Env, userId: string, known?: Known): Promise<void> {
  for (const id of await markDue(env, "users.id", [userId])) await syncIfDue(env, id, true, known);
}

// Intl loads a whole locale just to format a date, which took longer than the rest of a page. Temporal doesn't.
declare const Temporal: { Instant: { fromEpochMilliseconds(at: number): { toZonedDateTimeISO(zone: string): { toPlainDate(): { toString(): string } } } } } | undefined;
export const dayIn = (timeZone: string, at = Date.now()) => typeof Temporal === "undefined" ? new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(at))
  : Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(timeZone).toPlainDate().toString();
// The day turns at 3am, so a session that runs past midnight isn't swapped out while someone is still lifting.
export const DAY_STARTS = 3 * 3_600_000;
// After a workout, Hevy saves what was lifted back to the routine, and may first ask about it. The next session waits for that to be over, or it would be overwritten.
const AFTER_WORKOUT = 3 * 60_000;
const BUSY = 90_000, MAX_ATTEMPTS = 8, PER_RUN = 2;

/** Runs every few minutes: starts new days, then handles whoever is due. A few at a time, to stay within the free plan's request limit. Whoever failed last time goes last, so one person's trouble never holds up the rest. */
export async function runDue(env: Env): Promise<void> {
  const { results: zones } = await env.DB.prepare("SELECT DISTINCT time_zone FROM sync WHERE auto = 1").all<{ time_zone: string }>();
  if (!zones.length) return;
  await env.DB.batch(zones.map(({ time_zone }) => env.DB.prepare("UPDATE sync SET due_at = ?1 WHERE auto = 1 AND time_zone = ?2 AND due_at IS NULL AND coalesce(synced_day, '') < ?3")
    .bind(Date.now(), time_zone, dayIn(time_zone, Date.now() - DAY_STARTS))));
  const { results } = await env.DB.prepare("SELECT user_id FROM sync WHERE auto = 1 AND due_at <= ?1 AND coalesce(busy_until, 0) <= ?1 ORDER BY attempts, due_at LIMIT ?2")
    .bind(Date.now(), PER_RUN).all<{ user_id: string }>();
  for (const { user_id } of results) await syncIfDue(env, user_id);
}

export async function syncIfDue(env: Env, userId: string, asked = false, known?: Known): Promise<void> {
  const now = Date.now();
  // Counted before starting: a try that uses up its processing time is stopped without getting to say so.
  const claim = await env.DB.prepare("UPDATE sync SET busy_until = ?1, attempts = attempts + 1 WHERE user_id = ?2 AND auto = 1 AND due_at <= ?3 AND coalesce(busy_until, 0) <= ?3 RETURNING due_at, attempts, time_zone")
    .bind(now + BUSY, userId, now).first<{ due_at: number; attempts: number; time_zone: string }>();
  if (!claim) return;
  const today = dayIn(claim.time_zone, now - DAY_STARTS);
  // A message that arrived while this ran has moved due_at on, so it stays due and is handled next.
  const finish = (held: Held | null) => env.DB.prepare(
    "UPDATE sync SET busy_until = NULL, due_at = CASE WHEN due_at = ?1 THEN NULL ELSE due_at END, attempts = 0, synced_at = ?2, synced_day = ?3, held = ?4 WHERE user_id = ?5",
  ).bind(claim.due_at, Date.now(), today, held, userId).run();
  const giveUp = () => { count(env, "auto_failed"); return finish("failed"); };
  if (claim.attempts > MAX_ATTEMPTS) { await giveUp(); return; }
  try {
    const result = await syncOnce(env, userId, today, asked, known);
    if (typeof result === "number") await env.DB.prepare("UPDATE sync SET busy_until = NULL, attempts = 0, due_at = max(due_at, ?) WHERE user_id = ?").bind(result, userId).run();
    else await finish(result);
  } catch (error) {
    if (error instanceof AccessEnded) { await finish("access"); return; }
    if (claim.attempts >= MAX_ATTEMPTS) await giveUp();
    else await env.DB.prepare("UPDATE sync SET busy_until = NULL, due_at = max(due_at, ?) WHERE user_id = ?").bind(Date.now() + 5 * 60_000 * 2 ** (claim.attempts - 1), userId).run();
    console.error(JSON.stringify({ event: "sync_failed", attempt: claim.attempts, error: error instanceof Error ? error.message : "unknown" }));
  }
}

/** What it's waiting for the person to do, null when all is well, or a time to try again. */
async function syncOnce(env: Env, userId: string, today: string, asked: boolean, known?: Known): Promise<Held | null | number> {
  const account = known?.account ?? await readAccount(env, userId);
  let { matches, slot } = account;
  // Auto-sync only starts after a first send by hand. If the routine is gone, the person removed it.
  if (!slot?.routineId) return "deleted";
  const filled = slot.routineId;
  const token = await account.token("hevy");
  const [planned, { recent, workouts }, current] = known ? [known.planned, known, known.current]
    : await Promise.all([upcoming(account, today), recentWork(token), readRoutine(token, filled)]);
  if (!current) return "deleted";
  const done = await noteDone(env, userId, slot, workouts, account.done);
  const saved = workouts.find(({ routineId }) => routineId === filled)?.savedAt ?? 0, since = Date.now() - saved;
  if (!asked && since < AFTER_WORKOUT && since > -AFTER_WORKOUT) return saved + AFTER_WORKOUT;
  ({ matches, slot } = await learn(env, userId, slot, matches, planned, recent, current, known?.templates ?? lazily(token)));
  const waiting = planned.filter(session => !done.has(session.id));
  // Someone who sends Friday's session on a Tuesday wants to do that one first.
  const next = waiting.find(session => slot.byHand && session.id === slot.eventId) ?? waiting[0];
  if (!next) return null;
  const prepared = await prepare(next, matches), { plan, routine, hash } = prepared;
  if (slot.eventId === next.id && slot.sentHash === hash && hash) return null;
  const edited = current.hash !== slot.hevyHash;
  const held = !routine ? plan.exercises.length ? "match" : "problem" : plan.problems.length ? "problem" : (await surprisesIn(prepared, matches, recent)).length ? "surprise" : null;
  if (held || !routine) {
    // Hevy offers to update the routine after a workout, so once the session is done, a change isn't one to protect.
    if ((!edited || done.has(slot.eventId ?? "")) && slot.sentHash) await markOutOfDate(env, userId, token, current, sessionTitle(next));
    return held;
  }
  if (edited && slot.eventId === next.id) return "edited";
  const outcome = await sendRoutine(env, userId, token, next, routine, { existing: current });
  if (outcome !== "sent") throw new ProviderError(`send is ${outcome}`);
  count(env, "auto_sent");
  // Someone who trains but never opens the site is still active, so their account isn't cleaned up.
  await env.DB.prepare("UPDATE users SET last_seen_at = ? WHERE id = ?").bind(Date.now(), userId).run();
  return null;
}

/** Works out from the person's workouts which planned sessions have been done, so a missed webhook doesn't matter. */
export async function noteDone(env: Env, userId: string, slot: Slot | null, workouts: LoggedWorkout[], done: Set<string>): Promise<Set<string>> {
  if (slot?.eventId && !done.has(slot.eventId) && slot.routineId && slot.filledAt !== null && workouts.some(({ routineId, startedAt }) => routineId === slot.routineId && startedAt >= slot.filledAt!)) {
    await env.DB.prepare("INSERT OR IGNORE INTO done (user_id, event_id, event_date) VALUES (?, ?, ?)").bind(userId, slot.eventId, slot.eventDate).run();
    done.add(slot.eventId);
  }
  return done;
}
