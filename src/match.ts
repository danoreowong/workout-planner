import type { PlannedExercise } from "./plan";

// Suggests which Hevy exercise a name in a plan means. The person always confirms: this only decides what is offered first.

export type Template = { id: string; title: string; type: string };
/** What the sets hold. Hevy's "Pull Up" can't store a weight and "Pull Up (Weighted)" can, so the name alone isn't enough. */
export type Kind = "weight" | "reps" | "time" | "weight_time";
export type Match = { key: string; kind: Kind; templateId: string; title: string };

const HOLDS: Record<Kind, string[]> = {
  weight: ["weight_reps", "bodyweight_weighted", "bodyweight_assisted"],
  reps: ["reps_only", "bodyweight_reps", "weight_reps", "bodyweight_weighted", "bodyweight_assisted"],
  time: ["duration", "weight_duration"],
  weight_time: ["weight_duration"],
};
export const KINDS = Object.keys(HOLDS) as Kind[];

/** What a match is saved under, so "Face pull" and "Face Pulls " are not asked about twice. */
export function nameKey(name: string): string {
  const lower = name.toLowerCase();
  // The first pair is the second for plain letters, and much cheaper to start up.
  return ASCII.test(lower) ? lower.replace(/[^a-z0-9]+/g, " ").trim().replace(/(?<=[a-z]{2})(?<!s)s$/, "")
    : lower.replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/(?<=\p{L}{2})(?<!s)s$/u, "");
}
const ASCII = /^[\x00-\x7f]*$/;
export type Matches = ReadonlyMap<string, Match>;
export const matchKey = (kind: Kind, key: string) => `${kind}:${key}`;

/** An exercise planned with no weight today still uses the match made when it had one. */
export function matchFor(exercise: PlannedExercise, matches: Matches): Match | null {
  const kind = kindOf(exercise), key = nameKey(exercise.name);
  return matches.get(matchKey(kind, key)) ?? (kind === "reps" ? matches.get(matchKey("weight", key)) : null) ?? null;
}

export function unmatched(exercises: PlannedExercise[], matches: Matches): { name: string; kind: Kind }[] {
  const missing = new Map<string, { name: string; kind: Kind }>();
  for (const exercise of exercises) {
    const kind = kindOf(exercise), key = matchKey(kind, nameKey(exercise.name));
    if (!matchFor(exercise, matches) && !missing.has(key)) missing.set(key, { name: exercise.name, kind });
  }
  return [...missing.values()];
}

export function kindOf(exercise: PlannedExercise): Kind {
  const weight = exercise.sets.some(set => set.weightKg !== null), time = exercise.sets.some(set => set.seconds !== null);
  return time ? (weight ? "weight_time" : "time") : weight ? "weight" : "reps";
}
export const canHold = (template: Template, kind: Kind) => HOLDS[kind].includes(template.type);

// Applied in order to lower-case text with punctuation already turned into spaces, one name per line. None may match across lines.
const SAME: [RegExp, string][] = [
  [/\b(?:ohp|military press|strict press)\b/g, "overhead press"], [/\bs(?:ingle )?l(?:eg)? rdls?\b/g, "single leg romanian deadlift"], [/\brdls?\b/g, "romanian deadlift"],
  [/\bbss\b/g, "bulgarian split squat"], [/\bdbs?\b/g, "dumbbell"], [/\bbb\b/g, "barbell"], [/\bkbs?\b/g, "kettlebell"],
  [/\b(?:1|one) (arm|leg)(?:ed)?\b/g, "single $1"], [/\bsingle (arm|leg)ed\b/g, "single $1"],
  [/\bpress ups?\b/g, "pushup"], [/\b(pull|push|chin|sit|step|muscle) ?ups?\b/g, "$1up"], [/^curls?$/gm, "bicep curl"], [/\bpull downs?\b/g, "pulldown"], [/\bpush downs?\b/g, "pushdown"],
  [/\bback squats?\b/g, "squat barbell"], [/\bnordics?\b(?! ham)/g, "nordic hamstring curl"], [/\bskull ?crushers?\b/g, "skullcrusher"],
  [/\bbench\b(?! press| dip)/g, "bench press"], [/\bfarmer s?\b/g, "farmers "], [/\bcarr(?:y|ies)\b/g, "walk"], [/\btrap bar\b/g, "trapbar"], [/\bsmith( machine)?\b/g, "smith"],
];
const EQUIPMENT = new Set(["barbell", "dumbbell", "kettlebell", "cable", "machine", "band", "smith", "suspension", "plate", "trapbar", "weighted", "assisted", "bodyweight", "sandbag"]);
// Offered first when the plan doesn't say what equipment to use.
const USUAL: Record<string, number> = { barbell: 0.06, dumbbell: 0.05, weighted: 0.05, cable: 0.04, machine: 0.03 };

const SKIP = new Set(["and", "the", "with", "a", "to"]);

type Words = { base: Set<string>; equipment: Set<string> };
/** All names go through the replacements as one text: doing Hevy's 500 or so one by one used most of the free plan's processing time. */
function words(names: string[]): Words[] {
  let plain = names.map(name => name.replaceAll("\n", " ")).join("\n").toLowerCase();
  plain = /[^\x00-\x7f]/.test(plain) ? plain.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}\n]+/gu, " ") : plain.replace(/[^a-z0-9\n]+/g, " ");
  plain = plain.replace(/^ | $/gm, "");
  for (const [pattern, meaning] of SAME) plain = plain.replace(pattern, meaning);
  return plain.split("\n").map(line => {
    const base = new Set<string>(), equipment = new Set<string>();
    for (const word of line.split(" ")) {
      const one = word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
      if (!one || SKIP.has(one)) continue;
      (EQUIPMENT.has(one) ? equipment : base).add(one);
    }
    return { base, equipment };
  });
}

export type Suggestion = { options: Template[]; sure: boolean };
/** True for one slip (a wrong, missing, extra or swapped letter), or two in a long word. */
function nearly(a: string, b: string): boolean {
  const allowed = a.length >= 8 ? 2 : a.length >= 4 ? 1 : 0;
  if (!allowed || Math.abs(a.length - b.length) > allowed) return false;
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last; last = row;
  }
  return last[b.length] <= allowed;
}

/** Swaps misspelt words for the word in Hevy's list they most likely mean. A corrected name is never treated as sure. */
function correct(wanted: Words, vocabulary: ReadonlySet<string>): boolean {
  let corrected = false;
  for (const word of [...wanted.base]) {
    if (vocabulary.has(word)) continue;
    const meant = [...vocabulary].find(other => nearly(word, other));
    if (!meant) continue;
    wanted.base.delete(word);
    (EQUIPMENT.has(meant) ? wanted.equipment : wanted.base).add(meant);
    corrected = true;
  }
  return corrected;
}

/** Best first, and `sure` when the top one says the same thing as the name, give or take a word. `used` holds the exercises in the person's own recent workouts, which are the likeliest meaning. */
export function suggest(names: { name: string; kind: Kind }[], templates: Template[], used: { has(id: string): boolean }, limit = 6): Suggestion[] {
  const read = words(templates.map(({ title }) => title)), known = templates.map((template, i) => ({ template, ...read[i] }));
  const vocabulary = new Set(EQUIPMENT);
  for (const { base } of read) for (const word of base) vocabulary.add(word);
  const asked = words(names.map(({ name }) => name));
  return names.map(({ kind }, i) => {
    const wanted = asked[i], corrected = correct(wanted, vocabulary);
    const found: { template: Template; score: number; covered: boolean }[] = [];
    for (const { template, base, equipment } of known) {
      if (!canHold(template, kind)) continue;
      // A weight on an assisted exercise is help, not load.
      if (template.type === "bodyweight_assisted" && !wanted.equipment.has("assisted") && !wanted.equipment.has("band")) continue;
      let shared = 0;
      for (const word of wanted.base) if (base.has(word)) shared++;
      if (!shared) continue;
      let score = (2 * shared) / (wanted.base.size + base.size);
      if (wanted.equipment.size) {
        for (const word of wanted.equipment) score += equipment.has(word) ? 0.2 : -0.1;
      } else if (equipment.size) {
        score += Math.max(...[...equipment].map(word => USUAL[word] ?? 0));
      } else score += kind === "weight" ? 0.055 : 0.07;
      if (kind === "reps" && template.type === "bodyweight_weighted") score -= 0.1;
      if (used.has(template.id)) score += 0.25;
      found.push({ template, score, covered: !corrected && shared === wanted.base.size && base.size - shared <= 1 &&
        base.has("single") === wanted.base.has("single") && [...wanted.equipment].every(word => equipment.has(word)) });
    }
    found.sort((a, b) => b.score - a.score || (a.template.title < b.template.title ? -1 : 1));
    const best = found[0];
    const options = found.slice(0, limit).filter(({ score }) => score > 0.35 && score > best.score / 2).map(({ template }) => template);
    return { options, sure: options.length > 0 && best.covered };
  });
}
