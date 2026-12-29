import { fits, kindOf, matchKey, nameKey, suggest, unmatched, type Match, type Matches, type Template } from "./match";
import { readPlan } from "./plan";
import { prepare } from "./session";
import { contentHash, type HevyCopy, type Slot } from "./send";
import type { PlannedSession, Recent } from "./sources";
import { saveMatches } from "./store";

// With auto-sync on, the app settles what it can by itself, for every session on the calendar and not only the next one.

/** Picks up exercises the person has swapped in Hevy, then remembers any name that could only mean one thing. */
export async function learn<S extends Slot | null>(env: Env, userId: string, slot: S, saved: Matches, planned: PlannedSession[], recent: Recent, current: HevyCopy | null, templates: () => Promise<Template[]>): Promise<{ matches: Matches; slot: S; changed: boolean }> {
  const matches = new Map(saved), remember = async (found: Match[]) => {
    for (const match of found) matches.set(matchKey(match.kind, match.key), match);
    await saveMatches(env, userId, found);
  };
  const swapped = slot && current && current.hash !== slot.hevyHash ? await swaps(slot, matches, planned, current, templates) : null;
  if (slot && current && swapped?.found.length) {
    await remember(swapped.found);
    const sentHash = (await prepare(swapped.session, matches)).hash;
    // If that's all that changed, the routine is the session as it now stands, and not an edit to stay away from.
    if (await contentHash(swapped.before) === slot.hevyHash) {
      await env.DB.prepare("UPDATE slots SET sent_hash = ?, hevy_hash = ? WHERE user_id = ? AND position = 1 AND sent_hash = ?").bind(sentHash, current.hash, userId, slot.sentHash).run();
      slot = { ...slot, sentHash, hevyHash: current.hash };
    }
  }
  const names = unmatched(planned.flatMap(({ description }) => readPlan(description).exercises), matches);
  const clear = names.length ? suggest(names, await templates(), recent).flatMap(({ options: [best], clear }, i) =>
    clear ? [{ key: nameKey(names[i].name), kind: names[i].kind, templateId: best.id, title: best.title }] : []) : [];
  await remember(clear);
  return { matches, slot, changed: Boolean(swapped?.found.length || clear.length) };
}

/** Only for the session as it was sent, where each exercise in Hevy is the one on the same line of the plan. `before` is the routine with the swaps undone. */
async function swaps(slot: Slot, matches: Matches, planned: PlannedSession[], current: HevyCopy, templates: () => Promise<Template[]>) {
  const session = planned.find(({ id }) => id === slot.eventId);
  if (!session) return null;
  const { plan, routine, hash } = await prepare(session, matches);
  if (!routine || hash !== slot.sentHash || routine.exercises.length !== current.exercises.length) return null;
  const was = routine.exercises.map(exercise => exercise.exercise_template_id), now = current.exercises.map(exercise => String(exercise.exercise_template_id));
  // Something put in another place says nothing about what a name means.
  if (now.every((id, i) => id === was[i]) || now.some((id, i) => id !== was[i] && was.includes(id))) return null;
  const list = await templates(), found: Match[] = [];
  plan.exercises.forEach((exercise, i) => {
    const key = nameKey(exercise.name), kind = kindOf(exercise), template = list.find(({ id }) => id === now[i]);
    const everywhere = plan.exercises.every((other, j) => nameKey(other.name) !== key || now[j] === now[i]);
    if (now[i] !== was[i] && everywhere && template && fits(exercise.name, kind, template)) found.push({ key, kind, templateId: template.id, title: template.title });
  });
  return { session, found, before: current.exercises.map((exercise, i) => ({ ...exercise, exercise_template_id: was[i] })) };
}
