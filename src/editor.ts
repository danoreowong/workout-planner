import { canHold, kindOf, matchFor, matchKey, nameKey, suggest, type Match, type Matches, type Template } from "./match";
import { changeLines, fromFields, readPlan, toFields, type Fields, type PlannedExercise } from "./plan";
import { prepare, surprisesIn, type Prepared } from "./session";
import { exercises, type PlannedSession, type Recent } from "./sources";

// One session on one screen: read it, change what's wrong, send it. Shared by calendar sessions and the example.
// Every exercise's boxes are on the page from the start, so changing one opens straight away.

/** What stopped a change to one line. The boxes then show what was typed, so nothing has to be typed twice. */
export type Refusal = { reason: string; field: keyof Fields | "other"; fields?: Fields; search?: string };
/** `fields` is null for an exercise that can only be changed as text. `open` is a line that needs an answer. */
export type Row = {
  at: number | null; line: string; exercise: PlannedExercise | null; problem: string | null; match: Match | null; last: string | null;
  open: boolean; options: Template[]; fields: Fields | null; refusal: Refusal | null;
};
export type Editor = Prepared & { rows: Row[]; matches: Matches; assumed: Match[]; adding: Refusal | null; warned: boolean };

/** What one submit asks for. Fields end in the line they belong to, such as `weight-3`. */
export type Changes = { text: string; textChanged: boolean; chosen: Match[]; refusals: Map<number | "new", Refusal>; unread: boolean };

const FIELDS = ["name", "weight", "sets", "reps", "warmup", "rest", "notes"] as const;
const MAX_FIELD = 400;

export async function readChanges(form: URLSearchParams, text: string, matches: Matches, templates: () => Promise<Template[]>): Promise<Changes> {
  const before = readPlan(text), edits: { at: number | null; line: string }[] = [], refusals: Changes["refusals"] = new Map();
  const value = (field: string, at: number | "new") => (form.get(`${field}-${at}`) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_FIELD);
  const typed = (at: number | "new", name?: string) => Object.fromEntries(FIELDS.map(field => [field, field === "name" && name ? name : value(field, at)])) as Fields;
  const change = (at: number | "new", fields: Fields, unit: "kg" | "lb", superset?: string) => {
    const made = fromFields(fields, unit, superset);
    if ("line" in made) edits.push({ at: at === "new" ? null : at, line: made.line });
    // Its own name can't be read back, so boxes won't do. Rare enough to only find out here.
    else if (made.field === "name" && at !== "new") refusals.set(at, { field: "name", reason: "This one can only be changed as text." });
    else refusals.set(at, { ...made, fields });
  };
  for (const exercise of before.exercises) {
    const { at, line, name, unit } = exercise, fields = toFields(exercise);
    if (form.get("remove") === String(at)) edits.push({ at, line: "" });
    else if (form.has(`line-${at}`)) { if (value("line", at) !== line) edits.push({ at, line: value("line", at) }); }
    else if (fields && form.has(`sets-${at}`)) {
      const wanted = typed(at, name);
      if (FIELDS.some(field => wanted[field] !== fields[field])) change(at, wanted, unit, /^[A-Z]\d[.):]?\s+(?=\D)/.exec(line)?.[0]);
    }
  }
  for (const { at, line } of before.problems) {
    const now = form.get("remove") === String(at) ? "" : form.has(`line-${at}`) ? value("line", at!) : line;
    if (at !== null && now !== line) edits.push({ at, line: now });
  }
  const added = typed("new");
  if (FIELDS.some(field => added[field])) change("new", added, before.exercises[0]?.unit ?? "kg");

  const changed = edits.length ? changeLines(text, edits) : text, after = edits.length ? readPlan(changed) : before, chosen: Match[] = [];
  for (const old of before.exercises) {
    const { at } = old, search = value("other", at), pick = value("pick", at);
    if (!search && !pick) continue;
    const key = nameKey(old.name), exercise = after.exercises.find(({ name }) => nameKey(name) === key);
    if (!exercise || !key || key.length > 200) continue; // Removed, or the line now names something else.
    if (!search && matchFor(exercise, matches)?.templateId === pick) continue;
    // Checked against the person's own Hevy list, so only a real exercise that can hold the sets is ever saved.
    const kind = kindOf(exercise), template = (await templates()).find(({ id, title }) => search ? title.toLowerCase() === search.toLowerCase() : id === pick);
    if (template && canHold(template, kind)) chosen.push({ key, kind, templateId: template.id, title: template.title });
    else refusals.set(at, { ...refusals.get(at), search, field: "other", reason: template ? `${template.title} can't hold ${KIND_WORDS[kind]} in Hevy. Pick another.` : "That isn't the name of an exercise in your Hevy account. Pick the closest one." });
  }
  // Someone who adds an exercise by its exact Hevy name has already said which one they mean.
  const mine = added.name && edits.some(({ at }) => at === null) ? after.exercises.at(-1) : undefined, exact = mine && (await templates()).find(({ title }) => title.toLowerCase() === mine.name.toLowerCase());
  if (mine && exact && canHold(exact, kindOf(mine))) chosen.push({ key: nameKey(mine.name), kind: kindOf(mine), templateId: exact.id, title: exact.title });
  // Removing a line moves the ones after it up.
  const where = (at: number | "new") => { const old = before.exercises.find(exercise => exercise.at === at); return after.exercises.find(({ line }) => line === old?.line)?.at ?? at; };
  return { text: changed, textChanged: changed !== text, chosen, refusals: new Map([...refusals].map(([at, refusal]) => [where(at), refusal])), unread: after.problems.some(({ line }) => !before.problems.some(problem => problem.line === line)) };
}
const KIND_WORDS = { weight: "a weight", reps: "reps", time: "a time", weight_time: "a time with a weight" };

/** Names nobody has matched yet are filled in when Hevy's list is clear about them, and asked about when it isn't. */
export async function openEditor(session: PlannedSession, saved: Matches, recent: Recent, templates: () => Promise<Template[]>, refusals: Changes["refusals"] = new Map()): Promise<Editor> {
  const plan = readPlan(session.description), asked = plan.exercises.filter(exercise => !matchFor(exercise, saved) || refusals.get(exercise.at)?.search !== undefined);
  const list = asked.length ? await templates() : [];
  // All in one go: reading Hevy's 500 or so names is the slow part.
  const found = new Map(asked.length ? suggest(asked.map(exercise => ({ name: refusals.get(exercise.at)?.search || exercise.name, kind: kindOf(exercise) })), list, recent).map((suggestion, i) => [asked[i], suggestion]) : []);
  const matches = new Map(saved), assumed: Match[] = [];
  for (const [exercise, { options: [best], sure }] of found) {
    if (!sure || matchFor(exercise, matches) || refusals.get(exercise.at)?.search !== undefined) continue;
    const kind = kindOf(exercise), key = nameKey(exercise.name), match = { key, kind, templateId: best.id, title: best.title };
    matches.set(matchKey(kind, key), match); assumed.push(match);
  }
  const prepared = await prepare(session, matches, plan);
  const warnings = await surprisesIn(prepared, matches, recent);
  const rows: Row[] = [
    ...plan.exercises.map(exercise => {
      const { at, line } = exercise, match = matchFor(exercise, matches), refusal = refusals.get(at) ?? null, options = found.get(exercise)?.options ?? [];
      return { at, line, exercise, problem: null, match, last: warnings.find(warning => warning.exercise === exercise)?.last ?? null, open: !match || refusal !== null, options, fields: refusal?.fields ?? (refusal?.field === "name" ? null : toFields(exercise)), refusal };
    }),
    ...plan.problems.map(({ at, line, reason }) => ({ at, line, exercise: null, problem: reason, match: null, last: null, open: at !== null, options: [], fields: null, refusal: null })),
  ].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  return { ...prepared, rows, matches, assumed, adding: refusals.get("new") ?? null, warned: warnings.length > 0 };
}

/** Reads Hevy's list at most once per request, and only if something needs it. */
export function lazily(token: string): () => Promise<Template[]> {
  let list: Promise<Template[]> | null = null;
  return () => list ??= exercises(token);
}
