import { matchFor, unmatched, type Matches } from "./match";
import { readPlan, type Plan } from "./plan";
import { toRoutine, type HevyRoutine } from "./routine";
import { fingerprint, surprises, type Surprise } from "./send";
import type { PlannedSession, Recent } from "./sources";

/** A planned session read and matched. `routine` is null while anything still needs the person. */
export type Prepared = { session: PlannedSession; plan: Plan; routine: HevyRoutine | null; hash: string | null };

export async function prepare(session: PlannedSession, matches: Matches): Promise<Prepared> {
  const plan = readPlan(session.description);
  const routine = plan.exercises.length && !unmatched(plan.exercises, matches).length ? toRoutine(plan, session, matches) : null;
  return { session, plan, routine, hash: routine && await fingerprint(routine) };
}

export const surprisesIn = (plan: Plan, matches: Matches, recent: Recent): Surprise[] =>
  surprises(plan.exercises.map(exercise => ({ exercise, ...matchFor(exercise, matches)! })), recent);
