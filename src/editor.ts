import { canHold, kindOf, matchFor, matchKey, nameKey, suggest, unmatched, type Match, type Matches, type Template } from "./match";
import { changeLines, readPlan, type PlannedExercise } from "./plan";
import { prepare, surprisesIn, type Prepared } from "./session";
import { exercises, type PlannedSession, type Recent } from "./sources";

// One session on one screen: read it, change what's wrong, send it. Shared by calendar sessions and the example.

export type Row = {
  at: number | null; line: string; exercise: PlannedExercise | null; problem: string | null;
  match: Match | null; last: string | null; open: boolean; options: Template[];
};
export type Editor = Prepared & { rows: Row[]; matches: Matches; assumed: Match[]; adding: boolean; templates: Template[]; warned: boolean };

/** What one submit asks for. Fields repeat once per open row, always all four, so they line up. */
export type Changes = { text: string; textChanged: boolean; chosen: Match[]; refused: boolean };

const MAX_ROWS = 60;

export async function readChanges(form: URLSearchParams, text: string, matches: Matches, templates: () => Promise<Template[]>): Promise<Changes> {
  const [ats, lines, picks, others] = ["at", "line", "pick", "other"].map(field => form.getAll(field).slice(0, MAX_ROWS));
  const before = readPlan(text), current = new Map([...before.exercises, ...before.problems].map(item => [String(item.at), item.line]));
  const edits = ats.flatMap((at, i): { at: number | null; line: string }[] => {
    const line = (lines[i] ?? "").replace(/\s+/g, " ").trim();
    if (at === "new") return line ? [{ at: null, line }] : [];
    return current.has(at) && line !== current.get(at) ? [{ at: Number(at), line }] : [];
  });
  const changed = edits.length ? changeLines(text, edits) : text, after = edits.length ? readPlan(changed) : before;
  const chosen: Match[] = [];
  let refused = false;
  for (const [i, at] of ats.entries()) {
    const typed = others[i]?.trim().toLowerCase(), old = before.exercises.find(exercise => String(exercise.at) === at);
    if (!old || (!typed && !picks[i])) continue;
    const key = nameKey(old.name), exercise = after.exercises.find(({ name }) => nameKey(name) === key);
    if (!exercise || !key || key.length > 200) continue; // The line now names something else.
    if (!typed && matchFor(exercise, matches)?.templateId === picks[i]) continue;
    // Checked against the person's own Hevy list, so only a real exercise that can hold the sets is ever saved.
    const kind = kindOf(exercise), template = (await templates()).find(({ id, title }) => typed ? title.toLowerCase() === typed : id === picks[i]);
    if (template && canHold(template, kind)) chosen.push({ key, kind, templateId: template.id, title: template.title }); else refused = true;
  }
  return { text: changed, textChanged: changed !== text, chosen, refused };
}

/** `open` is the line someone wants to change, or "new" to add one. Names nobody has matched yet are filled in when Hevy's list is clear about them, and asked about when it isn't. */
export async function openEditor(session: PlannedSession, saved: Matches, recent: Recent, templates: () => Promise<Template[]>, open: string | null): Promise<Editor> {
  const plan = readPlan(session.description), missing = unmatched(plan.exercises, saved);
  const list = missing.length || (open && open !== "new") ? await templates() : [];
  const matches = new Map(saved), assumed: Match[] = [];
  if (missing.length) suggest(missing, list, recent).forEach(({ options: [best], sure }, i) => {
    if (!sure) return;
    const { name, kind } = missing[i], key = nameKey(name), match = { key, kind, templateId: best.id, title: best.title };
    matches.set(matchKey(kind, key), match); assumed.push(match);
  });
  const prepared = await prepare(session, matches);
  const warnings = surprisesIn(plan, matches, recent);
  const rows: Row[] = [
    ...plan.exercises.map(exercise => {
      const match = matchFor(exercise, matches), isOpen = !match || open === String(exercise.at);
      const options = isOpen ? suggest([{ name: exercise.name, kind: kindOf(exercise) }], list, recent)[0].options : [];
      const now = match && !options.some(({ id }) => id === match.templateId) ? list.filter(({ id }) => id === match.templateId) : [];
      return { at: exercise.at, line: exercise.line, exercise, problem: null, match, last: warnings.find(warning => warning.exercise === exercise)?.last ?? null, open: isOpen, options: [...now, ...options] };
    }),
    ...plan.problems.map(({ at, line, reason }) => ({ at, line, exercise: null, problem: reason, match: null, last: null, open: at !== null, options: [] })),
  ].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return { ...prepared, rows, matches, assumed, adding: open === "new" || !rows.length, templates: rows.some(({ exercise, open }) => exercise && open) ? list : [], warned: warnings.length > 0 };
}

/** Reads Hevy's list at most once per request, and only if something needs it. */
export function lazily(token: string): () => Promise<Template[]> {
  let list: Promise<Template[]> | null = null;
  return () => list ??= exercises(token);
}
