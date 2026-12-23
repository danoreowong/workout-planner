import { sha256 } from "./crypto";
import { matchFor, unmatched, type Matches } from "./match";
import { readPlan, type Plan } from "./plan";
import { toRoutine, type HevyRoutine } from "./routine";
import { fingerprint, surprises, type Surprise } from "./send";
import { plannedSessions, type PlannedSession, type Recent } from "./sources";
import { currentToken, readEdits } from "./store";

/** A planned session read and matched. `routine` is null while anything still needs the person. */
export type Prepared = { session: PlannedSession; plan: Plan; routine: HevyRoutine | null; hash: string | null };

export async function prepare(session: PlannedSession, matches: Matches): Promise<Prepared> {
  const plan = readPlan(session.description);
  const routine = plan.exercises.length && !unmatched(plan.exercises, matches).length ? toRoutine(plan, session, matches) : null;
  return { session, plan, routine, hash: routine && await fingerprint(routine) };
}

export const surprisesIn = (plan: Plan, matches: Matches, recent: Recent): Surprise[] =>
  surprises(plan.exercises.flatMap(exercise => { const match = matchFor(exercise, matches); return match ? [{ exercise, ...match }] : []; }), recent);

/** The person's calendar, with their own version of any session they changed here. A later change on the calendar wins. */
export async function upcoming(env: Env, userId: string, today: string): Promise<PlannedSession[]> {
  const [planned, edits] = await Promise.all([currentToken(env, userId, "intervals").then(token => plannedSessions(token, today)), readEdits(env, userId)]);
  return Promise.all(planned.map(async session => {
    const edit = edits.get(session.id);
    return edit && edit.sourceHash === await sha256(session.description) ? { ...session, description: edit.text, original: session.description } : session;
  }));
}
