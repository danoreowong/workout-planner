import type { Plan, PlannedSet } from "./plan";

// The body Hevy takes to create or update a routine: https://developers.hevy.com/docs
export type HevyRoutine = {
  title: string;
  notes: string;
  exercises: {
    exercise_template_id: string;
    superset_id: number | null;
    rest_seconds: number;
    pinned_notes: { content: string }[];
    sets: {
      type: PlannedSet["type"];
      weight_kg: number | null;
      reps: number | null;
      rep_range: { start: number; end: number } | null;
      duration_seconds: number | null;
      distance_meters: null;
      custom_metric: null;
    }[];
  }[];
};
export type Session = { name: string; date: string; minutes: number | null };

const DEFAULT_REST = 120;

/** The key a confirmed exercise match is saved under, so "Face pull" and "Face Pulls " are not asked about twice. */
export const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/(?<=\p{L}{3})(?<!s)s$/u, "");

const day = (date: string, weekday: boolean) =>
  new Intl.DateTimeFormat("en-GB", { ...(weekday && { weekday: "short" }), day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)).replace(",", "");

/** Exercise names with no confirmed Hevy exercise yet. A routine is only built once this is empty. */
export function unmatched(plan: Plan, templates: ReadonlyMap<string, string>): string[] {
  const missing = new Map<string, string>();
  for (const { name } of plan.exercises) if (!templates.has(nameKey(name))) missing.set(nameKey(name), missing.get(nameKey(name)) ?? name);
  return [...missing.values()];
}

/** Lines the reader couldn't use stay in the notes, so nothing the person wrote is lost. */
export function toRoutine(plan: Plan, session: Session, templates: ReadonlyMap<string, string>): HevyRoutine {
  const missing = unmatched(plan, templates);
  if (missing.length) throw new Error(`No Hevy exercise for: ${missing.join(", ")}`);
  const supersets = [...new Set(plan.exercises.map(exercise => exercise.superset).filter(letter => letter !== null))];
  return {
    title: `${session.name.trim() || "Gym session"} – ${day(session.date, true)}`,
    notes: [...(session.minutes ? [`~${session.minutes} min`] : []), ...plan.notes, `Synced from intervals.icu, ${day(session.date, false)}`].join("\n"),
    exercises: plan.exercises.map(exercise => ({
      exercise_template_id: templates.get(nameKey(exercise.name))!,
      superset_id: exercise.superset === null ? null : supersets.indexOf(exercise.superset),
      rest_seconds: exercise.restSeconds ?? DEFAULT_REST,
      pinned_notes: exercise.notes ? [{ content: exercise.notes }] : [],
      sets: exercise.sets.map(set => ({
        type: set.type, weight_kg: set.weightKg, reps: set.reps, rep_range: set.repRange, duration_seconds: set.seconds, distance_meters: null, custom_metric: null,
      })),
    })),
  };
}
