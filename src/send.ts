import { sha256 } from "./crypto";
import type { PlannedExercise } from "./plan";
import { callJson, ProviderError } from "./providers";
import type { HevyRoutine } from "./routine";
import { HEVY, list, type Page, type Recent } from "./sources";

// Writes planned sessions to Hevy. It only ever writes to a routine it created or one the person handed over.

export type Slot = { routineId: string | null; eventId: string | null; sentHash: string | null; hevyHash: string | null; pending: string | null; eventDate: string | null; filledAt: number | null; byHand: boolean };
export type SlotRow = { routine_id: string | null; event_id: string | null; sent_hash: string | null; hevy_hash: string | null; pending: string | null; event_date: string | null; filled_at: number | null; by_hand: number };
export const SLOT_COLUMNS = "routine_id, event_id, sent_hash, hevy_hash, pending, event_date, filled_at, by_hand";
export const toSlot = (row: SlotRow): Slot => ({ routineId: row.routine_id, eventId: row.event_id, sentHash: row.sent_hash, hevyHash: row.hevy_hash, pending: row.pending, eventDate: row.event_date, filledAt: row.filled_at, byHand: row.by_hand === 1 });

export async function readSlot(env: Env, userId: string): Promise<Slot | null> {
  const row = await env.DB.prepare(`SELECT ${SLOT_COLUMNS} FROM slots WHERE user_id = ? AND position = 1`).bind(userId).first<SlotRow>();
  return row && toSlot(row);
}

/** Changes whenever anything that would be written to Hevy changes. */
export const fingerprint = (routine: HevyRoutine) => sha256(JSON.stringify(routine));

export type HevyCopy = { id: string; title: string; folderId: number | null; createdAt: number; hash: string; exercises: Page[] };

/** What Hevy holds for each exercise, as a short code. */
export const contentHash = (exercises: Page[]) => sha256(JSON.stringify(exercises.map(e => [
  e.exercise_template_id, e.rest_seconds ?? null, e.superset_id ?? null, list(e.pinned_notes).map(note => note.content),
  list(e.sets).map(s => [s.type, s.weight_kg ?? null, s.reps ?? null, s.duration_seconds ?? null, (s.rep_range as Page | null)?.start ?? null, (s.rep_range as Page | null)?.end ?? null]),
])));

async function toCopy(value: unknown): Promise<HevyCopy | null> {
  const inner = value && typeof value === "object" && "routine" in value ? (value as Page).routine : value;
  const routine = (Array.isArray(inner) ? inner[0] : inner) as Page | null | undefined;
  if (!routine || typeof routine.id !== "string" || typeof routine.title !== "string") return null;
  const exercises = list(routine.exercises);
  return {
    id: routine.id, title: routine.title, folderId: typeof routine.folder_id === "number" ? routine.folder_id : null,
    createdAt: Date.parse(String(routine.created_at)) || 0, hash: await contentHash(exercises), exercises,
  };
}

/** Null when the routine has been deleted in Hevy. */
export async function readRoutine(token: string, id: string): Promise<HevyCopy | null> {
  try {
    return await toCopy(await callJson("hevy", `${HEVY}/routines/${encodeURIComponent(id)}`, token));
  } catch (error) {
    if (error instanceof ProviderError && error.status === 404) return null;
    throw error;
  }
}

export async function listRoutines(token: string, pages = 3): Promise<HevyCopy[]> {
  const found: HevyCopy[] = [];
  for (let page = 1; page <= pages; page++) {
    const data = await callJson("hevy", `${HEVY}/routines?page=${page}&pageSize=10`, token) as Page;
    for (const routine of list(data.routines)) { const copy = await toCopy(routine); if (copy) found.push(copy); }
    if (page >= Number(data.page_count)) break;
  }
  return found;
}

/**
 * Renames the routine when auto-sync can't fill it, so an old session isn't mistaken for the next one. The exercises stay as they are.
 * Only for a routine that hasn't been edited, so writing back what was read can't lose anything of the person's.
 */
export async function markOutOfDate(env: Env, userId: string, token: string, current: HevyCopy, next: string): Promise<void> {
  const now = Date.now();
  const claimed = await env.DB.prepare("UPDATE slots SET busy_until = ?1 WHERE user_id = ?2 AND position = 1 AND routine_id = ?3 AND coalesce(busy_until, 0) <= ?4 AND sent_hash IS NOT NULL RETURNING position")
    .bind(now + BUSY, userId, current.id, now).first();
  if (!claimed) return;
  try {
    const exercises = current.exercises.map(e => ({
      exercise_template_id: e.exercise_template_id, superset_id: e.superset_id ?? null, rest_seconds: e.rest_seconds ?? null,
      pinned_notes: list(e.pinned_notes).map(({ content }) => ({ content })),
      sets: list(e.sets).map(s => ({
        type: s.type, weight_kg: s.weight_kg ?? null, reps: s.reps ?? null, ...(s.rep_range ? { rep_range: s.rep_range } : {}),
        duration_seconds: s.duration_seconds ?? null, distance_meters: s.distance_meters ?? null, custom_metric: s.custom_metric ?? null,
      })),
    }));
    await callJson("hevy", `${HEVY}/routines/${encodeURIComponent(current.id)}`, token, "PUT", { routine: {
      title: `Check the app before ${next}`, folder_id: current.folderId, exercises,
      notes: `This routine is out of date. Your next session needs a quick check before it can go here: ${env.APP_ORIGIN}/sessions`,
    } });
    // Without a sent_hash the next good sync always writes, and this isn't done twice.
    await env.DB.prepare("UPDATE slots SET sent_hash = NULL WHERE user_id = ? AND position = 1").bind(userId).run();
  } finally {
    await env.DB.prepare("UPDATE slots SET busy_until = NULL WHERE user_id = ? AND position = 1").bind(userId).run();
  }
}

const FOLDER = "Up next";
async function upNextFolder(token: string): Promise<number | null> {
  for (let page = 1; page <= 3; page++) {
    const data = await callJson("hevy", `${HEVY}/routine_folders?page=${page}&pageSize=10`, token) as Page;
    const folder = list(data.routine_folders).find(({ title }) => title === FOLDER);
    if (typeof folder?.id === "number") return folder.id;
    if (page >= Number(data.page_count)) break;
  }
  try {
    const made = await callJson("hevy", `${HEVY}/routine_folders`, token, "POST", { routine_folder: { title: FOLDER } }) as Page;
    const id = (made.routine_folder as Page | undefined)?.id ?? made.id;
    return typeof id === "number" ? id : null;
  } catch (error) {
    // The folder is a nicety: without it the routine goes in the default one.
    if (error instanceof ProviderError && error.refused) return null;
    throw error;
  }
}

const BUSY = 60_000, CLOCK_SLACK = 5 * 60_000;
export type Outcome = "sent" | "busy" | "full";

/** `existing` is for auto-sync: the routine as it was just read. */
export async function sendRoutine(env: Env, userId: string, token: string, session: { id: string; date: string }, routine: HevyRoutine, { handOver = null, existing = null }: { handOver?: string | null; existing?: HevyCopy | null } = {}): Promise<Outcome> {
  const now = Date.now();
  // One send at a time, so a double tap can't create two routines.
  const row = await env.DB.prepare(
    `INSERT INTO slots (user_id, position, busy_until) VALUES (?1, 1, ?2)
     ON CONFLICT (user_id, position) DO UPDATE SET busy_until = ?2 WHERE coalesce(slots.busy_until, 0) <= ?3
     RETURNING ${SLOT_COLUMNS}`,
  ).bind(userId, now + BUSY, now).first<SlotRow>();
  if (!row) return "busy";
  const slot = toSlot(row);
  const set = (field: "pending" | "busy_until", value: string | null) => env.DB.prepare(`UPDATE slots SET ${field} = ? WHERE user_id = ? AND position = 1`).bind(value, userId).run();
  let unconfirmed = false;
  try {
    // Auto-sync passes the routine it has just read, and never makes a new one.
    if (existing && existing.id !== slot.routineId) return "busy";
    let current = existing ?? (slot.routineId ? await readRoutine(token, slot.routineId) : null);
    if (!current && slot.pending) current = await findCreated(token, slot.pending);
    if (!current && handOver) {
      current = await readRoutine(token, handOver);
      if (!current) throw new ProviderError("the routine to replace was not found", 404);
    }
    let saved: HevyCopy | null;
    if (current) {
      // Its own folder is sent back, because Hevy doesn't say what leaving it out does.
      saved = await toCopy(await callJson("hevy", `${HEVY}/routines/${encodeURIComponent(current.id)}`, token, "PUT", { routine: { ...routine, folder_id: current.folderId } }))
        ?? await readRoutine(token, current.id);
    } else {
      const folder_id = await upNextFolder(token);
      // Noted before creating: if the answer never arrives, the next send looks for this routine instead of making another.
      await set("pending", `${Date.now()}:${await sha256(routine.title)}`);
      try {
        saved = await toCopy(await callJson("hevy", `${HEVY}/routines`, token, "POST", { routine: { ...routine, folder_id } }));
      } catch (error) {
        if (error instanceof ProviderError && error.refused) {
          await set("pending", null);
          if (error.code === "routine-limit-exceeded") return "full";
        } else unconfirmed = true;
        throw error;
      }
    }
    if (!saved) { unconfirmed = !current; throw new ProviderError("hevy did not return the saved routine"); }
    // Read back, so a later comparison is with what Hevy keeps and not with how it answers a write.
    saved = await readRoutine(token, saved.id).catch(() => null) ?? saved;
    await env.DB.prepare("UPDATE slots SET routine_id = ?, event_id = ?, event_date = ?, sent_hash = ?, hevy_hash = ?, pending = NULL, updated_at = ?, filled_at = ?, by_hand = ? WHERE user_id = ? AND position = 1")
      .bind(saved.id, session.id, session.date, await fingerprint(routine), saved.hash, Date.now(), slot.eventId === session.id && slot.routineId === saved.id ? slot.filledAt : now, existing && !(slot.byHand && slot.eventId === session.id) ? 0 : 1, userId).run();
    return "sent";
  } finally {
    // Hevy may still be creating it, so another try has to wait until it would show up in the list.
    if (!unconfirmed) await set("busy_until", null);
  }
}

async function findCreated(token: string, pending: string): Promise<HevyCopy | null> {
  const [at, title] = pending.split(":");
  for (const routine of await listRoutines(token)) {
    if (routine.createdAt >= Number(at) - CLOCK_SLACK && await sha256(routine.title) === title) return routine;
  }
  return null;
}

export type Surprise = { exercise: PlannedExercise; title: string; planned: string; last: string };
/** Numbers far from the person's last workout: the typo no reader can spot, such as 10 kg for 100 kg. */
export function surprises(exercises: { exercise: PlannedExercise; templateId: string; title: string }[], recent: Recent): Surprise[] {
  return exercises.flatMap(({ exercise, templateId, title }) => {
    const last = recent.get(templateId), sets = exercise.sets.filter(set => set.type === "normal");
    if (!last) return [];
    const kg = Math.max(...sets.map(set => set.weightKg ?? 0)), reps = Math.max(...sets.map(set => set.repRange?.end ?? set.reps ?? 0));
    const weight = (value: number) => exercise.unit === "lb" ? `${Math.round(value / 0.45359237)} lb` : `${value} kg`;
    if (kg && last.kg && (kg > last.kg * 1.3 || kg < last.kg * 0.5)) return [{ exercise, title, planned: weight(kg), last: weight(last.kg) }];
    if (reps > 20 && last.reps && reps > last.reps * 3) return [{ exercise, title, planned: `${reps} reps`, last: `${last.reps} reps` }];
    return [];
  });
}
