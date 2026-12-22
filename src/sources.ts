import type { Template } from "./match";
import { getJson, ProviderError } from "./providers";
import type { Session } from "./routine";

const HEVY = "https://api.hevyapp.com/v1", TEMPLATE_PAGES = 12, RECENT_PAGES = [1, 2];
const list = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.filter(item => item && typeof item === "object") : [];
type Page = Record<string, unknown>;

/** Hevy's exercises plus the person's own. Read each time it's needed and never stored. */
export async function exercises(token: string): Promise<Template[]> {
  const read = async (page: number) => await getJson("hevy", `${HEVY}/exercise_templates?page=${page}&pageSize=100`, token) as Page;
  const first = await read(1), count = Number(first.page_count);
  if (!Number.isInteger(count) || count > TEMPLATE_PAGES) throw new ProviderError("hevy exercise list has an unexpected size");
  const rest = await Promise.all(Array.from({ length: Math.max(0, count - 1) }, (_, i) => read(i + 2)));
  return [first, ...rest].flatMap(page => list(page.exercise_templates)).flatMap(({ id, title, type }) =>
    typeof id === "string" && typeof title === "string" && typeof type === "string" ? [{ id, title, type }] : []);
}

/** Exercises in the last 20 workouts. Only improves the order of suggestions, so a failure here is not a problem. */
export async function recentlyUsed(token: string): Promise<Set<string>> {
  const pages = await Promise.allSettled(RECENT_PAGES.map(page => getJson("hevy", `${HEVY}/workouts?page=${page}&pageSize=10`, token)));
  return new Set(pages.flatMap(page => page.status === "fulfilled" ? list((page.value as Page).workouts) : [])
    .flatMap(workout => list(workout.exercises)).flatMap(({ exercise_template_id: id }) => typeof id === "string" ? [id] : []));
}

export type PlannedSession = Session & { id: string; description: string };
export const DAYS_AHEAD = 14;

/** Planned gym sessions from today to two weeks ahead, soonest first. Athlete 0 is whoever the token belongs to. */
export async function plannedSessions(token: string, today: string): Promise<PlannedSession[]> {
  const newest = new Date(Date.parse(today) + DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
  const events = list(await getJson("intervals", `https://intervals.icu/api/v1/athlete/0/events?oldest=${today}&newest=${newest}`, token));
  return events.filter(event => event.category === "WORKOUT" && event.type === "WeightTraining" && /^\d{4}-\d{2}-\d{2}/.test(String(event.start_date_local)))
    .map(event => ({
      id: String(event.id), date: String(event.start_date_local).slice(0, 10), name: typeof event.name === "string" ? event.name : "",
      minutes: typeof event.moving_time === "number" && event.moving_time > 0 ? Math.round(event.moving_time / 60) : null,
      description: typeof event.description === "string" ? event.description : "",
    }))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 20);
}
