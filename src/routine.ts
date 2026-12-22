import { matchFor, unmatched, type Matches } from "./match";
import type { Plan, PlannedSet } from "./plan";

// The body Hevy takes to create or update a routine: https://developers.hevy.com/docs
// rep_range is left out when there is none: the docs call it nullable, but updates with null are refused (seen on the live API, October 2026).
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
      rep_range?: { start: number; end: number };
      duration_seconds: number | null;
      distance_meters: null;
      custom_metric: null;
    }[];
  }[];
};
/** `typed` is for a session written on this site instead of on the calendar. */
export type Session = { name: string; date: string; minutes: number | null; typed?: boolean };

export const DEFAULT_REST = 120;

export const day = (date: string, weekday: boolean) =>
  new Intl.DateTimeFormat("en-GB", { ...(weekday && { weekday: "short" }), day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)).replace(",", "");

export const sessionTitle = (session: Session) => `${session.name.trim() || "Gym session"} – ${day(session.date, true)}`;

/** Lines the reader couldn't use stay in the notes, so nothing the person wrote is lost. Every exercise needs a match first. */
export function toRoutine(plan: Plan, session: Session, matches: Matches): HevyRoutine {
  const missing = unmatched(plan.exercises, matches);
  if (missing.length) throw new Error(`No Hevy exercise for: ${missing.map(({ name }) => name).join(", ")}`);
  const supersets = [...new Set(plan.exercises.map(exercise => exercise.superset).filter(letter => letter !== null))];
  return {
    title: sessionTitle(session),
    notes: [...(session.minutes ? [`~${session.minutes} min`] : []), ...plan.notes, `${session.typed ? "Sent from Workout Planner" : "Synced from intervals.icu"}, ${day(session.date, false)}`].join("\n"),
    exercises: plan.exercises.map(exercise => ({
      exercise_template_id: matchFor(exercise, matches)!.templateId,
      superset_id: exercise.superset === null ? null : supersets.indexOf(exercise.superset),
      rest_seconds: exercise.restSeconds ?? DEFAULT_REST,
      pinned_notes: exercise.notes ? [{ content: exercise.notes }] : [],
      sets: exercise.sets.map(set => ({
        type: set.type, weight_kg: set.weightKg, reps: set.reps, ...(set.repRange && { rep_range: set.repRange }), duration_seconds: set.seconds, distance_meters: null, custom_metric: null,
      })),
    })),
  };
}
