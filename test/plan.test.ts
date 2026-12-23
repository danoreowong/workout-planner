import { EXAMPLE, EXAMPLE_LB, INSTRUCTIONS, LINES } from "../src/guide";
import { describe, expect, it } from "vitest";
import { changeLines, readPlan, type PlannedSet, fromFields, toFields, type Fields } from "../src/plan";
import { type Match } from "../src/match";
import { toRoutine } from "../src/routine";

// Compact form: "w40x10" is a warm-up, "35x8-10" a rep range, "-x45s" a timed set with no weight.
const compact = (set: PlannedSet) =>
  `${set.type === "warmup" ? "w" : ""}${set.weightKg ?? "-"}x${set.repRange ? `${set.repRange.start}-${set.repRange.end}` : set.seconds ? `${set.seconds}s` : set.reps ?? "?"}`;
const read = (line: string) => {
  const { exercises: [exercise], problems } = readPlan(`- ${line}`);
  expect(problems, line).toEqual([]);
  return [exercise.name, exercise.sets.map(compact).join(" "), exercise.notes];
};

describe("reading an exercise line", () => {
  it.each([
    ["Squat 112.5 kg 2×3", "Squat", "112.5x3 112.5x3", ""],
    ["Pulldown straight after, 35 kg 2×8–10", "Pulldown", "35x8-10 35x8-10", "straight after"],
    ["Romanian deadlift 90 kg 3×8–10", "Romanian deadlift", "90x8-10 90x8-10 90x8-10", ""],
    ["Bulgarian split squat 10 kg 2×8 per leg", "Bulgarian split squat", "10x8 10x8", "per leg"],
    ["Deadlift 100 kg 2×3, only if the back, and hips, feel normal", "Deadlift", "100x3 100x3", "only if the back, and hips, feel normal"],
    ["Squat 3x5 @ 100kg", "Squat", "100x5 100x5 100x5", ""],
    ["Squat: 3 x 5 at 100 kg, 1x10 at 80 kg", "Squat", "100x5 100x5 100x5 80x10", ""],
    ["Squat 100 kg 1×5; 112.5 kg 2×3", "Squat", "100x5 112.5x3 112.5x3", ""],
    ["Squat 100 kg 1×5, 112.5 kg 2×3, belt on", "Squat", "100x5 112.5x3 112.5x3", "belt on"],
    ["Squat 3x5x100kg", "Squat", "100x5 100x5 100x5", ""],
    ["Squat 112,5 kg 3×5", "Squat", "112.5x5 112.5x5 112.5x5", ""],
    ["Squat 100kg paused 3×5", "Squat", "100x5 100x5 100x5", "paused"],
    ["3x10 goblet squat 16 kg, slow", "goblet squat", "16x10 16x10 16x10", "slow"],
    ["3 sets of 8 rows @ 40kg", "rows", "40x8 40x8 40x8", ""],
    ["1-arm row 20 kg 3×8 each side", "1-arm row", "20x8 20x8 20x8", "each side"],
    ["Pull-up bw 2×5", "Pull-up", "-x5 -x5", ""],
    ["Pull-up bw+10 kg 2×5", "Pull-up", "10x5 10x5", ""],
    ["Pull-up 2×AMRAP", "Pull-up", "-x? -x?", "AMRAP"],
    ["Box jump 60 cm 3×5", "Box jump 60 cm", "-x5 -x5 -x5", ""],
    ["90/90 switch 2×10", "90/90 switch", "-x10 -x10", ""],
    ["Plank 3×45s", "Plank", "-x45s -x45s -x45s", ""],
    ["Plank 2×1 min", "Plank", "-x60s -x60s", ""],
    ["Bench 135 lb 1x5 wu 45x10", "Bench", "w20.412x10 61.235x5", ""],
    ["Squat 1×5 @ 5 RM", "Squat", "-x5", "@ 5 RM"],
    ["Squat 3×5 @ 80%", "Squat", "-x5 -x5 -x5", "@ 80%"],
    // Numbers in a cue are not sets or weights.
    ["Squat 100 kg 2×3, last time 3×3", "Squat", "100x3 100x3", "last time 3×3"],
    ["Squat 100 kg 1×5, add 2.5 kg next time", "Squat", "100x5", "add 2.5 kg next time"],
  ])("%s", (line, name, sets, notes) => expect(read(line)).toEqual([name, sets, notes]));

  it.each([["rest 90s", 90], ["rest 2m", 120], ["rest 2:30", 150], ["2 min rest", 120]])("%s", (text, seconds) => {
    expect(readPlan(`- Curl 10 kg 3×12 ${text}`).exercises[0]).toMatchObject({ name: "Curl", notes: "", restSeconds: seconds });
  });
});

describe("lines it won't guess", () => {
  it.each([
    ["Squat 100 3×5", "no unit"], ["Squat 3×5 @ 100", "no unit"], ["Squat 3×5 @8", "no unit"],
    ["Squat 100x5", "100 sets"], ["DB press 2×16 kg 3×10", "one weight"], ["DB press 16–18 kg 3×10", "one weight"],
    ["Assisted pull-up -20 kg 3×8", "one weight"], ["Squat 20 kg per side 3×5", "per side"], ["Squat 3×5 @ 20 kg/side", "per side"],
    ["Squat 3×5, add 2.5 kg next time", "next to the sets"], ["Squat 1×5, 112.5 kg 2×3", "Only some"], ["Squat 3×5 60 kg 3×3 80 kg", "Only some"],
    ["Squat 100 kg 3×5 @ 90 kg", "two weights"], ["Farmer carry 24 kg 3×20m", "metres or minutes"], ["Squat 3×5 wu bar×10", "warm-ups"],
    ["Squat 1000 kg 3×5", "too heavy"], ["Squat 5/3/1", "no sets"], ["Plank 2 min", "no sets"],
    ["Squat 100 kh 3×5", "“100 kh” isn't a weight"], ["Squat 3×5 @ 100 kh", "“100 kh” isn't a weight"], ["Squat 3×5 100k", "“100k” isn't a weight"], ["Squat 100 k 3×5", "“100 k” isn't a weight"], ["Squat 100.5.5 kg 3×5", "isn't a weight"], ["Squat 100 kg 3xx5", "no sets"], ["Squat 100 kg 33×5", "33 sets"], ["3×5", "no exercise name"],
  ])("%s", (line, reason) => {
    const plan = readPlan(`- ${line}`);
    expect(plan.exercises).toEqual([]);
    expect(plan.problems).toMatchObject([{ line, reason: expect.stringContaining(reason) }]);
    expect(plan.notes).toEqual([line]);
  });
});

const SESSION = `Easy week: volume down.

- A1 Squat 112.5 kg 2×3 wu 40×10, 70×5 rest 2m
- A2 Pulldown 35 kg 2×8–10, light on the left
- Face pulls 16.25 kg 2×15 rest 90s
- Mobility

Next week, 115 kg 3×3.`;

describe("reading a session", () => {
  it("keeps other lines as notes, even when they mention sets", () => {
    const plan = readPlan(SESSION);
    expect(plan.exercises.map(e => [e.name, e.superset])).toEqual([["Squat", "A"], ["Pulldown", "A"], ["Face pulls", null]]);
    expect(plan.notes).toEqual(["Easy week: volume down.", "Mobility", "Next week, 115 kg 3×3."]);
    expect(plan.problems).toEqual([]);
  });
  it("points out an exercise with a forgotten bullet, but not a sentence about sets", () => {
    const plan = readPlan("- Squat 60 kg 3×5\nRow 40 kg 3×8\nNext week, 115 kg 3×3.\nLast time I managed 3×5 which felt fine");
    expect(plan.exercises.map(e => e.name)).toEqual(["Squat"]);
    expect(plan.problems).toMatchObject([{ line: "Row 40 kg 3×8", reason: expect.stringContaining("no bullet") }]);
    expect(plan.notes).toHaveLength(3);
  });
  it("reads • bullets, numbered lists, plain lines and Windows line endings", () => {
    for (const text of ["• Squat 60 kg 3×5\r\n• Row 40 kg 3×8", "1. Squat 60 kg 3×5\n2. Row 40 kg 3×8", "Squat 60 kg 3×5\nRow 40 kg 3×8"]) {
      expect(readPlan(text).exercises.map(e => e.name)).toEqual(["Squat", "Row"]);
    }
  });
  it("doesn't treat one lettered exercise as a superset", () => {
    expect(readPlan("- A1 Squat 60 kg 3×5\n- B1 Row 40 kg 3×8").exercises.map(e => e.superset)).toEqual([null, null]);
  });
  it("handles empty and oversized text", () => {
    expect(readPlan(" \n ")).toEqual({ exercises: [], notes: [], problems: [] });
    expect(readPlan("- Squat 60 kg 3×5\n".repeat(500)).exercises).toHaveLength(100);
    expect(readPlan(`- Squat ${"1×5 ".repeat(90)}`).problems[0].reason).toContain("too many sets");
  });
});

describe("building the Hevy routine", () => {
  const matches = new Map([["squat", "SQUAT001"], ["pulldown", "PULL0001"], ["face pull", "FACE0001"]].map(([key, templateId]): [string, Match] => [`weight:${key}`, { key, kind: "weight", templateId, title: key }]));
  const session = { name: "Strength A", date: "2027-01-05", minutes: 40 };
  it("fills in every field Hevy takes", () => {
    const routine = toRoutine(readPlan(SESSION), session, matches);
    expect(routine.title).toBe("Strength A – Tue 5 Jan");
    expect(routine.notes).toBe("~40 min\nEasy week: volume down.\nMobility\nNext week, 115 kg 3×3.\nSynced from intervals.icu, 5 Jan");
    const none = { distance_meters: null, custom_metric: null, duration_seconds: null };
    expect(routine.exercises[0]).toEqual({
      exercise_template_id: "SQUAT001", superset_id: 0, rest_seconds: 120, pinned_notes: [],
      sets: [
        { type: "warmup", weight_kg: 40, reps: 10, ...none }, { type: "warmup", weight_kg: 70, reps: 5, ...none },
        { type: "normal", weight_kg: 112.5, reps: 3, ...none }, { type: "normal", weight_kg: 112.5, reps: 3, ...none },
      ],
    });
    expect(routine.exercises[1]).toMatchObject({ superset_id: 0, pinned_notes: [{ content: "light on the left" }], sets: [{ reps: null, rep_range: { start: 8, end: 10 } }, {}] });
    expect(routine.exercises[2]).toMatchObject({ exercise_template_id: "FACE0001", superset_id: null, rest_seconds: 90 });
  });
  it("won't build with an exercise that has no match", () => {
    expect(() => toRoutine(readPlan("- Squat 60 kg 3×5\n- Row 40 kg 3×8"), session, matches)).toThrow("No Hevy exercise for: Row");
  });
});

describe("instructions for an AI assistant", () => {
  it("only teach what the reader understands", () => {
    const plan = readPlan(EXAMPLE), pounds = readPlan(EXAMPLE_LB);
    expect(pounds.problems).toEqual([]); expect(pounds.exercises.map(({ name, sets }) => [name, sets.length])).toEqual(plan.exercises.map(({ name, sets }) => [name, sets.length]));
    expect(plan.problems).toEqual([]);
    expect(plan.notes).toEqual(["Keep 2 reps in reserve on everything."]);
    expect(plan.exercises.map(e => [e.name, e.sets.filter(s => s.type === "normal").length, e.restSeconds])).toEqual([
      ["Squat", 3, 180], ["Romanian deadlift", 3, null], ["Bulgarian split squat", 2, null], ["Pull-ups", 3, null], ["Plank", 3, null],
    ]);
    const lines = Object.values(LINES).flat(), all = readPlan(lines.join("\n"));
    expect(all.problems).toEqual([]); expect(all.exercises).toHaveLength(lines.length);
    expect(all.exercises.slice(-2).map(e => [e.name, e.superset])).toEqual([["Bench press", "A"], ["Dumbbell row", "A"]]);
    expect(all.exercises.find(e => e.name === "Deadlift")!.sets.map(s => s.weightKg)).toEqual([100, 110, 110]);
    expect(all.exercises.find(e => e.name === "Overhead press")!.restSeconds).toBe(120);
    for (const line of lines) expect(INSTRUCTIONS).toContain(line.slice(2));
  });
});

describe("changing lines in place", () => {
  it("changes, removes and adds lines, and leaves the rest as written", () => {
    const text = "Deload week.\r\n\r\n• **Deadlift** 100 kg 2×3, easy\n• Front squat 60 kg 2×5\n\nNo extras.";
    const [deadlift, squat] = readPlan(text).exercises;
    expect(deadlift.line).toBe("Deadlift 100 kg 2×3, easy");
    expect(changeLines(text, [{ at: deadlift.at, line: "Deadlift 90 kg 2×3" }, { at: squat.at, line: " " }, { at: null, line: "- Plank 3×45s" }]))
      .toBe("Deload week.\n\n• Deadlift 90 kg 2×3\n\nNo extras.\n- Plank 3×45s");
  });
  it("keeps to the way the session is written, and gives a forgotten bullet back", () => {
    expect(changeLines("Squat 60 kg 3×5\nRow 40 kg 3×8", [{ at: null, line: "Plank 3×45s" }])).toBe("Squat 60 kg 3×5\nRow 40 kg 3×8\nPlank 3×45s");
    const text = "- Squat 60 kg 3×5\nRow 40 kg 3×8", [problem] = readPlan(text).problems;
    expect(readPlan(changeLines(text, [{ at: problem.at, line: problem.line + ", slow" }])).exercises.map(e => e.name)).toEqual(["Squat", "Row"]);
    expect(changeLines("", [{ at: null, line: "Squat 60 kg 3×5" }])).toBe("- Squat 60 kg 3×5");
  });

  it("reads # as pounds, and never drops a weight given in plates", () => {
    expect(readPlan("- OHP 95# 3x5, wu 45#x5").exercises[0]).toMatchObject({ name: "OHP", unit: "lb", sets: [{ type: "warmup", weightKg: 20.412 }, { weightKg: 43.091, reps: 5 }, {}, {}] });
    expect(readPlan("- Leg press 2.5 plates 3x10")).toMatchObject({ exercises: [], problems: [{ reason: expect.stringContaining("instead of plates") }] });
    expect(readPlan("- Front raise 45 lb plate 3x10").exercises[0]).toMatchObject({ unit: "lb" });
  });

  it("keeps a percentage as a note, and reads minutes and seconds as one time", () => {
    for (const [line, note] of [["Squat @70% 3x5", "70%"], ["Squat 70-75% 1RM 3x5", "70-75% 1RM"], ["Squat 70% of max 3x5", "70% of max"], ["Squat 100 kg (80%) 3x5", "80%"]])
      expect(readPlan(`- ${line}`).exercises[0], line).toMatchObject({ name: "Squat", notes: note, sets: [{ reps: 5 }, {}, {}] });
    expect(readPlan("- Plank 3x1:30").exercises[0]).toMatchObject({ notes: "", sets: [{ seconds: 90, reps: null }, {}, {}] });
  });
  it("tells a word ending in x from a multiplication", () => {
    expect(readPlan("- Squat off box 3x5").exercises[0]).toMatchObject({ name: "Squat off box", sets: [{ reps: 5 }, {}, {}] });
    for (const line of ["Squat 100kgx5x3", "Squat 100 kg x 5 x 3"]) expect(readPlan(`- ${line}`), line).toMatchObject({ exercises: [], problems: [{}] });
  });
  it("keeps cardio and mobility around the lifting as notes, but asks about anything that could be an exercise", () => {
    const { notes, problems, exercises } = readPlan("- 10 min bike warm up\n- Squat 60 kg 3×5\n- Run 5 km easy\n- Plank 2 min\n- Farmer walk 40 m\n- Warm-up squat 60 kg, 5 reps");
    expect(exercises.map(({ name }) => name)).toEqual(["Squat"]);
    expect(problems.map(({ line }) => line)).toEqual(["Plank 2 min", "Farmer walk 40 m", "Warm-up squat 60 kg, 5 reps"]);
    expect(notes).toEqual(expect.arrayContaining(["10 min bike warm up", "Run 5 km easy"]));
  });

  it("gives the same exercise back after a trip through the boxes", () => {
    for (const line of ["Squat 100 kg 3×5, stay tight", "Deadlift 100 kg 2×3, wu 40×5, 60×3, 60×2, only if the back feels normal", "Bulgarian split squat 10 kg 2×8 per leg", "OHP 95# 3x5, wu 45#x5", "Pull-ups +10 kg 3×5", "Pull-ups 3×8–10", "Plank 3 x 2 min", "Nordic curls 3×max", "Squat 102,5 kg 3×5 rest 2:30", "Pulldown straight after, 35 kg 2×8–10", "Squat 70% 3x5", "Squat (Barbell) 60 kg 1×10", "Row 24 kg 3×10, RIR 2, rest 100 s"]) {
      const [exercise] = readPlan(`- ${line}`).exercises, made = fromFields(toFields(exercise)!, exercise.unit) as { line: string };
      expect({ ...readPlan(`- ${made.line}`).exercises[0], line: "" }, line).toEqual({ ...exercise, line: "" });
    }
    expect(toFields(readPlan("- Squat 100 kg 1×5; 90 kg 2×5").exercises[0])).toBeNull();
  });
  it("never saves a box as something other than what was typed", () => {
    const make = (typed: Partial<Fields>) => fromFields({ name: "Squat", weight: "100", sets: "3", reps: "5", warmup: "", rest: "", notes: "", ...typed }, "kg");
    expect(make({ weight: "225 lb" })).toEqual({ line: "Squat 225 lb 3×5" }); expect(make({ weight: "" })).toEqual({ line: "Squat 3×5" });
    expect(make({ warmup: "40 kg x 10; 70x5", rest: "1.5", reps: "8-10" })).toEqual({ line: "Squat 100 kg 3×8–10, wu 40×10, 70×5, rest 90 s" });
    for (const [typed, field] of [[{ weight: "heavy" }, "weight"], [{ weight: "9999" }, "weight"], [{ sets: "20" }, "sets"], [{ reps: "10-8" }, "reps"], [{ warmup: "bar x 10" }, "warmup"], [{ warmup: "95 lb x 5" }, "warmup"], [{ rest: "90" }, "rest"], [{ notes: "then 3x10 press-ups" }, "notes"], [{ notes: "rest 90 s" }, "notes"], [{ name: "" }, "name"], [{ name: "Squat 3x5" }, "name"]] as const)
      expect(make(typed), JSON.stringify(typed)).toMatchObject({ field, reason: expect.any(String) });
  });

  it("reads any text quickly, because one slow session could use up a whole run", () => {
    const lines = ["- rest wu 3x5 " + " \t".repeat(190) + "3x5", "- Squat" + " ".repeat(380) + "60 kg 3x5", "- " + "3x5;".repeat(95), "- " + "@ 1,".repeat(95), "1–1 ".repeat(99), "- " + "60 kg ".repeat(65) + "rest 90s"];
    for (const line of lines) {
      const text = Array(100).fill(line).join("\n"), started = performance.now();
      readPlan(text);
      expect(performance.now() - started, JSON.stringify(line.slice(0, 30))).toBeLessThan(400);
    }
    expect(readPlan("- Squat   60  kg   3 × 5").exercises[0]).toMatchObject({ name: "Squat", line: "Squat   60  kg   3 × 5" });
  });
});
