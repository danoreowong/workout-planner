import { describe, expect, it } from "vitest";
import { nameKey, suggest, unmatched, type Kind, type Template } from "../src/match";
import { describeSets } from "../src/pages";
import { readPlan } from "../src/plan";

// Titles and types as they are in Hevy; the IDs are made up.
const TEMPLATES: Template[] = Object.entries({
  weight_reps: ["Squat (Barbell)", "Squat (Dumbbell)", "Squat (Band)", "Front Squat", "Goblet Squat", "Bulgarian Split Squat (Barbell)", "Bulgarian Split Squat (Dumbbell)", "Deadlift (Barbell)", "Deadlift (Trap bar)",
    "Romanian Deadlift (Barbell)", "Romanian Deadlift (Dumbbell)", "Single Leg Romanian Deadlift (Barbell)", "Lat Pulldown (Cable)", "Lat Pulldown (Machine)", "Overhead Press (Barbell)", "Overhead Press (Dumbbell)", "Face Pull",
    "Bench Press (Barbell)", "Bench Press (Dumbbell)", "Incline Bench Press (Dumbbell)", "Bicep Curl (Barbell)", "Leg Press (Machine)", "Kettlebell Swing", "Lunge (Dumbbell)", "Dumbbell Step Up"],
  reps_only: ["Pull Up", "Push Up", "Single Leg Glute Bridge", "Nordic Hamstrings Curls", "Squat (Bodyweight)"],
  bodyweight_weighted: ["Pull Up (Weighted)"], bodyweight_assisted: ["Pull Up (Assisted)"], duration: ["Plank", "Side Plank"], short_distance_weight: ["Walking Lunge (Dumbbell)"],
}).flatMap(([type, titles]) => titles.map(title => ({ id: title, title, type })));
const first = (name: string, kind: Kind = "weight", used: string[] = []) => {
  const [{ options, sure }] = suggest([{ name, kind }], TEMPLATES, new Set(used));
  return [options[0]?.title, sure];
};

describe("suggesting Hevy exercises", () => {
  it.each([
    ["Squat", "Squat (Barbell)"], ["Back squat", "Squat (Barbell)"], ["Front squat", "Front Squat"], ["Pulldown", "Lat Pulldown (Cable)"], ["Lat pull-downs", "Lat Pulldown (Cable)"],
    ["OHP", "Overhead Press (Barbell)"], ["Face pulls", "Face Pull"], ["Trap bar deadlift", "Deadlift (Trap bar)"], ["RDL", "Romanian Deadlift (Barbell)"], ["DB RDL", "Romanian Deadlift (Dumbbell)"],
    ["1-leg RDL", "Single Leg Romanian Deadlift (Barbell)"], ["DB bench", "Bench Press (Dumbbell)"], ["Incline DB press", "Incline Bench Press (Dumbbell)"], ["Curls", "Bicep Curl (Barbell)"],
    ["KB swings", "Kettlebell Swing"], ["Step-ups", "Dumbbell Step Up"], ["Pull-ups", "Pull Up (Weighted)"], ["Assisted pull-up", "Pull Up (Assisted)"],
  ])("%s", (name, title) => expect(first(name)).toEqual([title, true]));
  it("goes by what the sets hold", () => {
    expect(first("Pull-ups", "reps")).toEqual(["Pull Up", true]);
    expect(first("Press-ups", "reps")).toEqual(["Push Up", true]);
    expect(first("Plank", "time")).toEqual(["Plank", true]);
    expect(first("Plank", "weight")).toEqual([undefined, false]);
  });
  it("puts what the person already does first", () => {
    expect(first("Bulgarian split squat")[0]).toBe("Bulgarian Split Squat (Barbell)");
    expect(first("Bulgarian split squat", "weight", ["Bulgarian Split Squat (Dumbbell)"])[0]).toBe("Bulgarian Split Squat (Dumbbell)");
  });
  it.each([
    ["Sqaut", "Squat (Barbell)"], ["Deadlfit", "Deadlift (Barbell)"], ["Pulldwn", "Lat Pulldown (Cable)"], ["Romainian deadlift", "Romanian Deadlift (Barbell)"],
    ["Bulgrian split squat", "Bulgarian Split Squat (Barbell)"], ["Overhed press", "Overhead Press (Barbell)"], ["Dumbell bench press", "Bench Press (Dumbbell)"],
  ])("offers the right exercise for the typo %s, without choosing it", (name, title) => expect(first(name)).toEqual([title, false]));
  it("isn't sure about a different exercise", () => {
    for (const name of ["Cossack squat", "Walking lunge", "KB squat"]) expect(first(name)[1], name).toBe(false);
    expect(first("Glute bridge", "reps")).toEqual(["Single Leg Glute Bridge", false]);
    expect(first("Something else")).toEqual([undefined, false]);
  });
});

describe("names", () => {
  it("treats small differences as the same exercise", () => {
    expect(nameKey("Face Pulls ")).toBe(nameKey("face-pull"));
    expect(nameKey("Pull-ups")).toBe(nameKey("pull up"));
    expect(nameKey("Bench press")).toBe("bench press");
  });
  it("asks once for each name and kind, and reuses a weighted match when no weight is given", () => {
    const { exercises } = readPlan("- Squat 60 kg 3×5\n- squats 1×12\n- Row 40 kg 3×8\n- Rows 40 kg 1×12");
    expect(unmatched(exercises, new Map())).toEqual([{ name: "Squat", kind: "weight" }, { name: "squats", kind: "reps" }, { name: "Row", kind: "weight" }]);
    expect(unmatched(exercises, new Map([["weight:squat", { key: "squat", kind: "weight", templateId: "x", title: "x" }]]))).toEqual([{ name: "Row", kind: "weight" }]);
  });
});

it.each([
  ["Squat 112.5 kg 2×3 wu 40×10, 70×5", "warm-up 10 at 40 kg, warm-up 5 at 70 kg, 2 sets of 3 at 112.5 kg"], ["Bench 135 lb 1×5", "1 set of 5 at 135 lb"],
  ["Row 40 kg 3×8–10", "3 sets of 8 to 10 at 40 kg"], ["Plank 2×45s", "2 sets of 45 s"], ["Plank 1×2 min", "1 set of 2 min"], ["Pull-up 2×AMRAP", "2 sets of as many as possible"],
])("describes %s", (line, text) => expect(describeSets(readPlan(`- ${line}`).exercises[0])).toBe(text));
