// Reads the text of a planned gym session: one exercise per line, everything else is notes.
// A line that could mean two things is reported as a problem and never guessed, because a wrong guess ends up on the bar.

export type PlannedSet = {
  type: "warmup" | "normal";
  weightKg: number | null;
  reps: number | null;
  repRange: { start: number; end: number } | null;
  seconds: number | null;
};
/** `at` is which line of the text it came from, and `line` that line without its bullet, so it can be changed in place. */
export type PlannedExercise = { at: number; line: string; name: string; notes: string; sets: PlannedSet[]; restSeconds: number | null; superset: string | null; unit: "kg" | "lb" };
export type Problem = { at: number | null; line: string; reason: string };
export type Plan = { exercises: PlannedExercise[]; notes: string[]; problems: Problem[] };

const MAX_LINES = 100, MAX_LINE = 400, MAX_SETS = 12, MAX_TOTAL_SETS = 30, MAX_REPS = 100, MAX_KG = 600, MAX_SECONDS = 3600;

const NUM = String.raw`\d+(?:[.,]\d+)?`, UNIT = String.raw`(?:(?:kgs?|kilos?|lbs?|pounds?)\b|#)`, X = String.raw`\s*[x×*]\s*`, DASH = String.raw`\s*[-–—]\s*`;
const WEIGHT = new RegExp(String.raw`(?:(?:bw|bodyweight)\s*\+\s*|\+\s*)?(?<![\d.,])(${NUM})\s*(${UNIT})|\b(?:bw|bodyweight)\b`, "i");
// "2×16 kg" is not two sets of 16, hence the check that no weight unit follows. The x in "box 3×5" is part of a word.
const SETS = new RegExp(String.raw`(?<![\d.,/])(?<!(?<![aeiou])[×x*]\s?)(\d+)${X}(?:(\d+)(?:${DASH}(\d+))?(?![\d.,]*\d)(?!\s*${UNIT})(?:\s*(seconds|second|secs|sec|s|minutes|minute|mins|min|m)\b)?|(amrap|max|failure)\b)`, "i");
const PER_SIDE = String.raw`(?:(?:per|each|a|/)\s*(?:leg|side|arm|hand)|each|e/s)\b`;
const AFTER_SETS = new RegExp(String.raw`^\s*(?:reps?\b)?\s*(${PER_SIDE})?`, "i");
const WEIGHT_NEXT = new RegExp(String.raw`^\s*,?\s*(?:@|at\b|with\b|x|×|\*)?\s*(?:${WEIGHT.source})`, "i");
const SIDE_WEIGHT = /^\s*(?:\/|per|each|a)\s*side\b/i;
const STRAIGHT_AFTER = /\s+((?:straight|right|immediately) after)\s*$/i;
const SEPARATOR = /^\s*(?:[;,+&/]|then\b|and\b)\s*(?:then\b\s*)?/i;
const WARMUP_ITEM = String.raw`(${NUM})\s*(${UNIT})?${X}(\d+)(?!\d)`;
const WARMUP = new RegExp(String.raw`,?\s*(?:\bwu\b|\bwarm[- ]?ups?(?:\s+sets?)?\b)\s*:?\s*(${WARMUP_ITEM}(?:\s*[,;]\s*${WARMUP_ITEM})*)`, "i");
const TIME = String.raw`(?:(\d+)\s*(seconds|secs|sec|s|minutes|mins|min|m)\b|(\d+):([0-5]\d)\b)`;
const REST = new RegExp(String.raw`,?\s*\brest(?:ing)?\s*:?\s*(?:for\s+)?${TIME}`, "i"), REST_LAST = new RegExp(String.raw`,?\s*(?<![\d:])(?<![–—-]\s?)${TIME}\s*rest\b`, "i");
const BULLET = /^\s*(?:[-•*‣◦·–]\s+|•|\d{1,2}[.)]\s+)/;

// "10 min easy bike" or "Stretch 5 min" around the lifting is a note. A plank or a carry isn't, so those words aren't here.
const CARDIO = /\b(?:warm[- ]?up|cool[- ]?down|stretch(?:es|ing)?|mobility|foam roll(?:er|ing)?|bike|spin|run|jog|treadmill|turbo)\b/i;
const PERCENT = /\(?@?\s*(?<![\d.,])\d+(?:[.,]\d+)?(?:\s?[-–]\s?\d+)?\s?%(?:\s?(?:of\s)?(?:e?1\s?rm|tm|max)\b)?\)?/i;

class Unclear extends Error {}

const number = (text: string) => Number(text.replace(",", "."));
const SETS_OF = new RegExp(String.raw`\b(\d+)\s*sets?\s*(?:of|x|×|,)?\s*(?=\d)`, "gi");
const LOOSE_SETS = new RegExp(String.raw`\d${X}\d`, "i");
const NEXT_SETS = new RegExp(`^\\s*(?:for\\s*)?(?:${SETS.source})`, "i");
const WARMUP_ITEMS = new RegExp(WARMUP_ITEM, "gi");
const isLb = (unit: string) => /^(lb|pound|#)/i.test(unit);
function toKg(text: string, lb: boolean): number {
  const kg = lb ? number(text) * 0.45359237 : number(text);
  if (kg > MAX_KG) throw new Unclear(`${text} looks too heavy to be right.`);
  return Math.round(kg * 1000) / 1000;
}
const toSeconds = (value: string, unit: string) => Number(value) * (/^m/i.test(unit) ? 60 : 1);
const tidy = (text: string) => text.replace(/\s+/g, " ").replace(/\s+([,.;:)])/g, "$1").replace(/^[\s,;:.–—-]+|[\s,;:–—-]+$/g, "");

const split = (text: string) => text.replace(/\r\n?/g, "\n").replace(/[\u00a0\u202f]/g, " ").split("\n").map(line => line.trim());
const bare = (line: string) => line.replace(BULLET, "").replaceAll("**", "").trim();
// Once a session uses bullets for its exercises, a sentence that mentions sets ("115 kg 3×3 is due next week") is a note.
const usesBullets = (lines: string[]) => lines.some(line => BULLET.test(line) && SETS.test(line));

/** Puts new words on the given lines, or at the end for no line, and removes a line that's now empty. Everything else stays as it was written. */
export function changeLines(text: string, changes: { at: number | null; line: string }[]): string {
  const lines = split(text), bullet = usesBullets(lines) || !lines.some(Boolean) ? "- " : "", added: string[] = [], removed = new Set<number>();
  for (const { at, line } of changes) {
    const words = bare(line.trim());
    if (at === null) { if (words) added.push(bullet + words); }
    else if (!words) removed.add(at);
    else lines[at] = (BULLET.exec(lines[at])?.[0] || bullet) + words;
  }
  return [...lines.filter((_, at) => !removed.has(at)), ...added].join("\n").trim();
}

export function readPlan(description: string): Plan {
  const plan: Plan = { exercises: [], notes: [], problems: [] };
  const lines = split(description), bulleted = usesBullets(lines);
  let read = 0;
  for (const [at, line] of lines.entries()) {
    if (!line) continue;
    if (++read > MAX_LINES) { plan.problems.push({ at: null, line: line.slice(0, MAX_LINE), reason: `Only the first ${MAX_LINES} lines are read.` }); break; }
    const isBullet = BULLET.test(line), text = bare(line);
    if (line.length > MAX_LINE) {
      plan.notes.push(text);
      if (isBullet) plan.problems.push({ at: null, line: text, reason: "This is too long to read as an exercise." });
      continue;
    }
    if (bulleted && !isBullet) {
      plan.notes.push(text);
      if (looksLikeExercise(text)) plan.problems.push({ at, line: text, reason: "This looks like an exercise but has no bullet, so it was kept as a note. Start it with a dash to include it." });
      continue;
    }
    try {
      const exercise = readExercise(text);
      if (exercise) { plan.exercises.push({ at, line: text, ...exercise }); continue; }
      if (isBullet && /\d/.test(text) && !(CARDIO.test(text) && !WEIGHT.test(text))) throw new Unclear("There are no sets and reps here, such as 3×8.");
      plan.notes.push(text);
    } catch (error) {
      if (!(error instanceof Unclear)) throw error;
      plan.notes.push(text);
      plan.problems.push({ at, line: text, reason: error.message });
    }
  }
  // A letter used once isn't a superset.
  for (const exercise of plan.exercises) {
    if (plan.exercises.filter(other => other.superset === exercise.superset).length < 2) exercise.superset = null;
  }
  return plan;
}

/** Just a name, sets and perhaps a weight: a forgotten bullet, not a sentence that mentions sets. */
function looksLikeExercise(text: string): boolean {
  if (/[.!?]$/.test(text)) return false;
  try {
    const exercise = readExercise(text);
    return exercise !== null && !exercise.notes && exercise.name.split(" ").length <= 5;
  } catch (error) {
    if (error instanceof Unclear) return false;
    throw error;
  }
}

function readExercise(line: string): Omit<PlannedExercise, "at" | "line"> | null {
  // One space at a time: a long run of them made the patterns below take seconds.
  line = line.replace(/\s+/g, " ");
  const prefix = /^([A-Z])\d[.):]?\s+(?=\D)/.exec(line);
  let text = prefix ? line.slice(prefix[0].length) : line;
  // Each check below is a plain search that saves starting up a much larger pattern.
  if (/set/i.test(text)) text = text.replace(SETS_OF, "$1×");
  if (text.includes(":")) text = text.replace(/([x×*] ?)(\d+):([0-5]\d)\b/gi, (_, by, min, sec) => `${by}${Number(min) * 60 + Number(sec)}s`);

  let restSeconds: number | null = null;
  const rest = /rest/i.test(text) ? REST.exec(text) ?? REST_LAST.exec(text) : null;
  if (rest) {
    restSeconds = rest[1] ? toSeconds(rest[1], rest[2]) : Number(rest[3]) * 60 + Number(rest[4]);
    if (restSeconds > MAX_SECONDS) throw new Unclear("The rest time looks too long to be right.");
    text = text.slice(0, rest.index) + " " + text.slice(rest.index + rest[0].length);
  }

  let warmup = "";
  const wu = /w(?:u|arm)/i.test(text) ? WARMUP.exec(text) : null;
  if (wu) {
    const after = text.slice(wu.index + wu[0].length);
    if (WEIGHT_NEXT.test(after)) throw new Unclear("Write warm-ups as weight × reps, such as wu 40×10, 70×5.");
    warmup = wu[1];
    text = text.slice(0, wu.index) + " " + after;
  } else if (/\bwu\b/i.test(text)) throw new Unclear("Write warm-ups as weight × reps, such as wu 40×10, 70×5.");

  const first = SETS.exec(text);
  if (!first) {
    if (warmup) throw new Unclear("There are warm-ups here but no working sets, such as 3×8.");
    if (LOOSE_SETS.test(text)) throw new Unclear("Write sets × reps with the weight next to it, such as 60 kg 3×5.");
    return null;
  }

  // Everything before the first sets × reps: the name, then maybe a cue and a weight.
  let head = text.slice(0, first.index), tail = text.slice(first.index), lb = false, weightKg: number | null = null, weighed = false;
  const cues: string[] = [], sets: PlannedSet[] = [];
  const use = (match: RegExpExecArray, after: string) => {
    if (SIDE_WEIGHT.test(after)) throw new Unclear("Is that weight per side? Write the total, with “per side” after the reps if you mean those.");
    weighed = true;
    if (match[1]) { lb = isLb(match[2]); weightKg = toKg(match[1], lb); } else weightKg = null;
  };
  // The app can't know what it's a percentage of, so it's kept as a note next to the exercise.
  const percent = head.includes("%") && PERCENT.exec(head);
  if (percent) { cues.push(percent[0].replace(/[@()]/g, "")); head = head.slice(0, percent.index) + " " + head.slice(percent.index + percent[0].length); }
  if (/\d\s*plates?\b/i.test(head)) throw new Unclear("Write the weight in kg or lb instead of plates, such as 100 kg or 225 lb.");
  const headWeight = WEIGHT.exec(head);
  if (headWeight) {
    const before = head.slice(0, headWeight.index), between = head.slice(headWeight.index + headWeight[0].length);
    if (/\d\s*[-–—x×*]\s*$|-\s*$/i.test(before)) throw new Unclear("Give one weight per set, such as 60 kg 3×5.");
    if (WEIGHT.test(between)) throw new Unclear("There is more than one weight before the sets.");
    use(headWeight, between);
    head = before.replace(/(?:@|\bat)\s*$/i, "");
    cues.push(between.replace(/\bfor\s*$/i, ""));
  }

  // One or more groups: "100 kg 1×5; 112.5 kg 2×3" or "3×5 @ 100 kg".
  for (;;) {
    const match = SETS.exec(tail)!;
    tail = tail.slice(match[0].length);
    const extra = AFTER_SETS.exec(tail)!;
    tail = tail.slice(extra[0].length);
    if (extra[1] && !cues.includes(extra[1])) cues.push(extra[1]);
    const next = WEIGHT_NEXT.exec(tail);
    // "1×5, 112.5 kg 2×3": that weight belongs to the sets after it, not these.
    const belongsToNext = next && !/^\s*,?\s*(?:@|at\b)/i.test(next[0]) && NEXT_SETS.test(tail.slice(next[0].length));
    if (next && !belongsToNext) {
      if (weighed && !sets.length) throw new Unclear("There are two weights for the same sets.");
      tail = tail.slice(next[0].length);
      use(next, tail);
      const late = AFTER_SETS.exec(tail)!;
      if (late[1]) { cues.push(late[1]); tail = tail.slice(late[0].length); }
    } else if (next && !weighed) throw new Unclear("Only some of these sets have a weight.");
    sets.push(...group(match, weightKg));
    if (sets.length > MAX_TOTAL_SETS) throw new Unclear("There are too many sets on one line.");
    if (match[5]) cues.push(match[5]);

    const separator = SEPARATOR.exec(tail), rest = separator ? tail.slice(separator[0].length) : tail;
    const weight = WEIGHT_NEXT.exec(rest), start = weight ? rest.slice(weight[0].length).replace(/^\s*(?:for\s*)?/i, "") : rest.trimStart();
    if (SETS.exec(start)?.index !== 0) break;
    if (weight) use(weight, start);
    tail = start;
  }

  if (!tidy(head)) {
    // "3×10 press-ups": the name follows the sets.
    const comma = tail.indexOf(","), named = comma < 0 ? tail : tail.slice(0, comma), later = WEIGHT.exec(named);
    head = named; tail = comma < 0 ? "" : tail.slice(comma);
    if (later && !weighed) {
      use(later, named.slice(later.index + later[0].length));
      for (const set of sets) set.weightKg = weightKg;
      head = named.slice(0, later.index).replace(/(?:@|\bat|\bwith)\s*$/i, "");
      cues.push(named.slice(later.index + later[0].length));
    }
  }
  if (/^\s*,?\s*(?:@|at\b|x|×|\*)?\s*\d+(?:[.,]\d+)?(?![\d.,]*\s*(?:%|rir\b|rm\b|reps?\b|s\b|secs?\b|mins?\b))(?=\s*(?:$|[,;)]))/i.test(tail) || /\s@?\s*\d+(?:[.,]\d+)?\s*$/.test(head)) {
    throw new Unclear("There is a number with no unit. Write 100 kg, 225 lb or RPE 8.");
  }
  if (!weighed && WEIGHT.test(tail)) throw new Unclear("Put the weight next to the sets, such as 60 kg 3×5.");

  // "Squat 100 kh": a mistyped unit would otherwise become part of the name and the weight would be lost.
  const stray = /\d/.test(head) && /\p{L}.*[\s@](\d[\d.,]*\s*\p{L}{0,3})[\s,:]*$/u.exec(head);
  if (stray && !/\d\s*(?:cm|mm|in|ft|m|s|deg)$/i.test(stray[1])) throw new Unclear(`“${stray[1].trim()}” isn't a weight this can read. Write it like 100 kg or 225 lb.`);

  const strayAfter = !weighed && /\d/.test(tail) && /^\s*,?\s*(?:@|at\b)?\s*(\d[\d.,]*\s*(?!(?:rm|s|m|x|h)\b)\p{L}{1,2})(?!\p{L})/iu.exec(tail);
  if (strayAfter) throw new Unclear(`“${strayAfter[1].trim()}” isn't a weight this can read. Write it like 100 kg or 225 lb.`);

  const comma = head.indexOf(",");
  if (comma >= 0) { cues.unshift(head.slice(comma)); head = head.slice(0, comma); }
  const straight = STRAIGHT_AFTER.exec(head);
  if (straight) { cues.unshift(straight[1]); head = head.slice(0, straight.index); }
  const name = tidy(head);
  if (!/[a-z]/i.test(name) && !/\p{L}/u.test(name)) throw new Unclear("There is no exercise name.");
  cues.push(tail);
  return { name, notes: cues.map(tidy).filter(Boolean).join(", "), sets: [...warmups(warmup, lb), ...sets], restSeconds, superset: prefix?.[1] ?? null, unit: lb ? "lb" : "kg" };
}

/** The weight as the person wrote it. */
export const inUnit = (kg: number, unit: "kg" | "lb") => unit === "lb" ? Math.round(kg / 0.045359237) / 10 : kg;

/** One line as separate boxes to fill in. `rest` is in minutes. `reps` may be 5, 8–10, max or, for a timed set, 45 s. */
export type Fields = Record<"name" | "weight" | "sets" | "reps" | "warmup" | "rest" | "notes", string>;

/** Null when the sets differ from each other, such as 1×5 then 2×3: those are changed as text. */
export function toFields({ name, sets, unit, restSeconds, notes }: PlannedExercise): Fields | null {
  const work = sets.filter(set => set.type === "normal"), [first] = work;
  if (work.some(set => JSON.stringify(set) !== JSON.stringify(first))) return null;
  const max = !first.seconds && !first.reps && !first.repRange;
  return {
    name, notes: max ? notes.replace(/^(?:amrap|max|failure)(?:, |$)/i, "") : notes, sets: String(work.length), weight: first.weightKg === null ? "" : String(inUnit(first.weightKg, unit)),
    reps: first.seconds ? `${first.seconds} s` : first.repRange ? `${first.repRange.start}–${first.repRange.end}` : max ? "max" : String(first.reps),
    warmup: sets.filter(set => set.type === "warmup").map(set => `${inUnit(set.weightKg!, unit)}×${set.reps}`).join(", "),
    rest: restSeconds === null ? "" : String(Math.round(restSeconds / 0.6) / 100),
  };
}

/** The line those boxes make, or which box is wrong and why. It's read back before it's used, so what's saved is always what was typed. */
export function fromFields(typed: Fields, unit: "kg" | "lb", superset = ""): { line: string } | { reason: string; field: keyof Fields } {
  const plain = (text: string) => text.replace(/\s+/g, " ").trim().replace(/[-–—]/g, "–").replace(/(\d) ?[x*] ?(?=\d)/gi, "$1×").replace(/,(?=\d)/g, ".").toLowerCase();
  // A unit typed with the number wins: "225 lb" is never read as 225 kg.
  const units = (text: string) => (text.match(/kg|lb|#/gi) ?? []).map(found => isLb(found) ? "lb" as const : "kg" as const);
  unit = units(typed.weight)[0] ?? unit;
  const { name, notes } = typed, weight = plain(typed.weight).replace(/ ?(?:kgs?|lbs?|#)$/, ""), sets = plain(typed.sets), rest = plain(typed.rest).replace(/ ?min$/, "");
  const reps = plain(typed.reps).replace(/^(?:amrap|failure)$/, "max").replace(/^(\d+) ?min$/, (_, min) => `${min * 60} s`).replace(/^(\d+) ?s(?:ec)?$/, "$1 s").replace(/^(\d+)–\1$/, "$1");
  const warmup = typed.warmup.replace(/\s+/g, " ").trim().replace(/ ?(?:kgs?|lbs?|#)\b/gi, "").split(/[,;] ?(?=\d+(?:[.,]\d+)? ?[x×*])/i).filter(Boolean).map(plain);
  const number = /^\d*\.?\d*$/, [low, high = low] = reps.split("–").map(Number), wrong = (field: keyof Fields, reason: string) => ({ field, reason });
  if (!name.trim()) return wrong("name", "Give the exercise a name.");
  if (!number.test(weight)) return wrong("weight", "Weight needs to be a number, or empty for bodyweight.");
  if (Number(weight) * (unit === "lb" ? 0.45359237 : 1) > MAX_KG) return wrong("weight", `${weight} ${unit} looks too heavy to be right.`);
  if (!/^\d+$/.test(sets) || Number(sets) < 1 || Number(sets) > MAX_SETS) return wrong("sets", `Sets can be 1 to ${MAX_SETS}.`);
  if (/^\d+ s$/.test(reps) ? !parseInt(reps) || parseInt(reps) > MAX_SECONDS : reps !== "max" && (!/^\d+(?:–\d+)?$/.test(reps) || low < 1 || high < low || high > MAX_REPS)) return wrong("reps", "Reps can be a number like 5, a range like 8–10, max, or a time like 45 s.");
  if (warmup.some(set => !/^\d+(?:\.\d+)?×\d+$/.test(set))) return wrong("warmup", "Write warm-ups as weight × reps, such as 40x10, 70x5.");
  if (units(typed.warmup).some(other => other !== unit)) return wrong("warmup", `Use ${unit} here too, like the weight above.`);
  if (!number.test(rest) || Number(rest) * 60 > MAX_SECONDS) return wrong("rest", "Rest is in minutes, such as 3 or 1.5.");
  const line = [`${superset}${name.trim()}${Number(weight) ? ` ${weight} ${unit}` : ""} ${sets}×${reps}`, warmup.length ? `wu ${warmup.join(", ")}` : "", Number(rest) ? `rest ${Math.round(Number(rest) * 60)} s` : "", notes.trim()].filter(Boolean).join(", ");
  const { exercises: [read], problems } = readPlan(`- ${line}`), back = read && !problems.length && toFields(read);
  if (back && back.name === tidy(name) && back.notes === tidy(notes) && Number(back.weight) === Number(weight) && back.sets === String(Number(sets)) && back.reps === reps.replace(/\b0+(?=\d)/g, "") && read.restSeconds === (Number(rest) ? Math.round(Number(rest) * 60) : null)
    && back.warmup === warmup.map(set => set.split("×").map(Number).join("×")).join(", ")) return { line };
  return wrong(notes.trim() && (!back || back.name === tidy(name)) ? "notes" : "name", "This reads as part of the sets or weight. Try it in words only.");
}

function group(match: RegExpExecArray, weightKg: number | null): PlannedSet[] {
  const [, count, low, high, unit] = match, n = Number(count);
  if (n < 1 || n > MAX_SETS) throw new Unclear(`${n} sets looks wrong. Write sets first, then reps, such as 3×8.`);
  const set: PlannedSet = { type: "normal", weightKg, reps: null, repRange: null, seconds: null };
  if (low && unit) {
    if (unit.toLowerCase() === "m") throw new Unclear("“m” could be metres or minutes. Write min for minutes.");
    if (high) throw new Unclear("Give one time per set, such as 3×45s.");
    set.seconds = toSeconds(low, unit);
    if (!set.seconds || set.seconds > MAX_SECONDS) throw new Unclear("That time looks wrong.");
  } else if (low) {
    const start = Number(low), end = high ? Number(high) : start;
    if (start < 1 || end < start || end > MAX_REPS) throw new Unclear("Those reps look wrong.");
    if (end > start) set.repRange = { start, end }; else set.reps = start;
  }
  return Array.from({ length: n }, () => ({ ...set }));
}

function warmups(text: string, lb: boolean): PlannedSet[] {
  return [...text.matchAll(WARMUP_ITEMS)].map(([, weight, unit, reps]) => {
    if (Number(reps) < 1 || Number(reps) > MAX_REPS) throw new Unclear("Those warm-up reps look wrong.");
    return { type: "warmup", weightKg: toKg(weight, unit ? isLb(unit) : lb), reps: Number(reps), repRange: null, seconds: null };
  });
}
