import { matchKey, nameKey, suggest, unmatched, type Match, type Matches, type Template } from "./match";
import { readPlan, type Plan } from "./plan";
import type { Session } from "./routine";

// A made-up week that anyone can play with. It uses the real reader and matching, but calls nothing, stores nothing and needs no account.

type Sessions = { a: string; b: string };
const KG: Sessions = { a: `Keep 2 reps in reserve on everything.

- Squat 100 kg 3×5, wu 40×10, 70×5, rest 3 min
- OHP 42.5 kg 3×5
- Pull-ups 3×6
- Plank 3×45s`, b: `- Deadlift 120 kg 2×3, wu 60×5, 90×3, rest 3 min
- Bulgarian split squat 12 kg 2×8 per leg
- DB row 26 kg 3×8–12` };
const LB: Sessions = { a: `Keep 2 reps in reserve on everything.

- Squat 225 lb 3×5, wu 95×10, 155×5, rest 3 min
- OHP 95 lb 3×5
- Pull-ups 3×6
- Plank 3×45s`, b: `- Deadlift 275 lb 2×3, wu 135×5, 205×3, rest 3 min
- Bulgarian split squat 25 lb 2×8 per leg
- DB row 55 lb 3×8–12` };

// Common names from Hevy's list. Signed in, the person's own full list is used.
const LIST: [type: string, titles: string][] = [
  ["weight_reps", `Squat (Barbell), Front Squat, Deadlift (Barbell), Romanian Deadlift (Barbell), Romanian Deadlift (Dumbbell), Single Leg Romanian Deadlift (Dumbbell), Sumo Deadlift, Bench Press (Barbell),
Bench Press (Dumbbell), Incline Bench Press (Barbell), Incline Bench Press (Dumbbell), Overhead Press (Barbell), Overhead Press (Dumbbell), Bent Over Row (Barbell), Dumbbell Row, Seated Cable Row, T Bar Row,
Lat Pulldown (Cable), Face Pull, Lateral Raise (Dumbbell), Bulgarian Split Squat (Dumbbell), Lunge (Dumbbell), Goblet Squat, Leg Press (Machine), Leg Extension (Machine), Lying Leg Curl (Machine), Seated Leg Curl (Machine),
Hip Thrust (Barbell), Standing Calf Raise (Machine), Seated Calf Raise, Bicep Curl (Barbell), Bicep Curl (Dumbbell), Triceps Pushdown, Kettlebell Swing, Power Clean, Good Morning (Barbell), Step Up (Dumbbell)`],
  ["reps_only", "Pull Up, Chin Up, Push Up, Triceps Dip, Hanging Leg Raise, Crunch, Nordic Hamstrings Curls, Dead Bug, Back Extension (Hyperextension)"],
  ["bodyweight_weighted", "Pull Up (Weighted), Chin Up (Weighted), Triceps Dip (Weighted)"],
  ["duration", "Plank, Side Plank, Wall Sit, Dead Hang"],
];
const TEMPLATES: Template[] = LIST.flatMap(([type, titles]) => titles.split(",").map(title => ({ id: title.trim(), title: title.trim(), type })));

export type Demo = { days: { date: string; name: string; gym: boolean }[]; text: string; session: Session; plan: Plan; matches: Matches; toAsk: string[]; done: boolean; unit: "kg" | "lb" };

/** `typed` is the visitor's own version of the first session. */
export function demo(today: string, typed: string | null, done: boolean, unit: "kg" | "lb"): Demo {
  const { a, b } = unit === "lb" ? LB : KG, text = typed ?? a;
  const on = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const days = [
    { date: on(0), name: "Strength A", gym: true }, { date: on(1), name: "Ride: sweet spot, 2 × 12 min", gym: false },
    { date: on(2), name: "Strength B", gym: true }, { date: on(4), name: "Ride: 3 hours easy", gym: false },
  ];
  const { date, name } = done ? days[2] : days[0], plan = readPlan(done ? b : text), names = unmatched(plan.exercises, new Map());
  const matches = new Map<string, Match>(), toAsk: string[] = [];
  suggest(names, TEMPLATES, new Set()).forEach(({ options: [best], sure }, i) => {
    const { name, kind } = names[i], key = nameKey(name);
    if (sure) matches.set(matchKey(kind, key), { key, kind, templateId: best.id, title: best.title }); else toAsk.push(name);
  });
  return { days, text, session: { name, date, minutes: null }, plan, matches, toAsk, done, unit };
}
