import type { Template } from "./match";
import { callJson, ProviderError } from "./providers";
import type { Session } from "./routine";

export const HEVY = "https://api.hevyapp.com/v1";
const TEMPLATE_PAGES = 12;
export const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.filter(item => item && typeof item === "object") : [];
export type Page = Record<string, unknown>;

/** Hevy's exercises plus the person's own. Read each time it's needed and never stored. */
export async function exercises(token: string): Promise<Template[]> {
  const read = async (page: number) => await callJson("hevy", `${HEVY}/exercise_templates?page=${page}&pageSize=100`, token) as Page;
  const first = await read(1), count = Number(first.page_count);
  if (!Number.isInteger(count) || count > TEMPLATE_PAGES) throw new ProviderError("hevy exercise list has an unexpected size");
  const rest = await Promise.all(Array.from({ length: Math.max(0, count - 1) }, (_, i) => read(i + 2)));
  return [first, ...rest].flatMap(page => list(page.exercise_templates)).flatMap(({ id, title, type }) =>
    typeof id === "string" && typeof title === "string" && typeof type === "string" ? [{ id, title, type }] : []);
}

/** The heaviest set and most reps the last time each exercise was done. */
export type Recent = Map<string, { kg: number; reps: number }>;

export type LoggedWorkout = { routineId: string | null; startedAt: number; savedAt: number };

/** The last 10 workouts, newest first. Without them there are only fewer suggestions, warnings and ticks. */
export async function recentWork(token: string): Promise<{ recent: Recent; workouts: LoggedWorkout[] }> {
  const logged = await callJson("hevy", `${HEVY}/workouts?page=1&pageSize=10`, token).then(page => list((page as Page).workouts), () => []);
  const recent: Recent = new Map();
  for (const exercise of logged.flatMap(workout => list(workout.exercises))) {
    const id = exercise.exercise_template_id, sets = list(exercise.sets).filter(set => set.type !== "warmup");
    if (typeof id !== "string") continue;
    // After a day of warm-up sets only, the numbers come from the time before.
    const known = recent.get(id);
    if (!known || !(known.kg || known.reps)) recent.set(id, { kg: Math.max(0, ...sets.map(set => Number(set.weight_kg) || 0)), reps: Math.max(0, ...sets.map(set => Number(set.reps) || 0)) });
  }
  const at = (time: unknown) => Date.parse(String(time)) || 0;
  return { recent, workouts: logged.map(({ routine_id, start_time, end_time, created_at }) => ({ routineId: typeof routine_id === "string" ? routine_id : null, startedAt: at(start_time), savedAt: at(created_at) || at(end_time) })) };
}

/**
 * `original` is the calendar's own text when the person changed the session here. `replaced` means they had, but the calendar has said something new since.
 * `checked` is a short code for the exercises they last said were right.
 */
export type PlannedSession = Session & { id: string; description: string; original?: string; replaced?: boolean; checked?: string };
export const DAYS_AHEAD = 14;

/** Planned gym sessions from today to two weeks ahead, soonest first. Athlete 0 is whoever the token belongs to. */
export async function plannedSessions(token: string, today: string): Promise<PlannedSession[]> {
  const newest = new Date(Date.parse(today) + DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
  const events = list(await callJson("intervals", `https://intervals.icu/api/v1/athlete/0/events?oldest=${today}&newest=${newest}`, token));
  return events.filter(event => event.category === "WORKOUT" && event.type === "WeightTraining" && /^\d{4}-\d{2}-\d{2}/.test(String(event.start_date_local)))
    .map(event => ({
      id: String(event.id), date: String(event.start_date_local).slice(0, 10), name: typeof event.name === "string" ? event.name : "",
      minutes: typeof event.moving_time === "number" && event.moving_time > 0 ? Math.round(event.moving_time / 60) : null,
      description: typeof event.description === "string" ? event.description : "",
    }))
    .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).slice(0, 20);
}
