import { describe, expect, it } from "vitest";
import { fits, nameKey, suggest, unmatched, type Kind, type Template } from "../src/match";
import { readPlan } from "../src/plan";

// Titles and types as they are in Hevy; the IDs are made up.
const TEMPLATES: Template[] = Object.entries({
  weight_reps: ["Squat (Barbell)", "Squat (Dumbbell)", "Squat (Band)", "Front Squat", "Goblet Squat", "Bulgarian Split Squat (Barbell)", "Bulgarian Split Squat (Dumbbell)", "Deadlift (Barbell)", "Deadlift (Trap bar)",
    "Romanian Deadlift (Barbell)", "Romanian Deadlift (Dumbbell)", "Single Leg Romanian Deadlift (Barbell)", "Lat Pulldown (Cable)", "Lat Pulldown (Machine)", "Overhead Press (Barbell)", "Overhead Press (Dumbbell)", "Face Pull",
    "Bench Press (Barbell)", "Bench Press (Dumbbell)", "Incline Bench Press (Dumbbell)", "Bicep Curl (Barbell)", "Leg Press (Machine)", "Kettlebell Swing", "Lunge (Dumbbell)", "Dumbbell Step Up",
    "Dumbbell Row", "Bent Over Row (Barbell)", "Bent Over Row (Dumbbell)", "Upright Row (Cable)", "Seated Cable Row - V Grip (Cable)", "Seated Row (Machine)", "Iso-Lateral Row (Machine)", "Paused Bulgarian Split Squat (Barbell)"],
  reps_only: ["Pull Up", "Push Up", "Single Leg Glute Bridge", "Nordic Hamstrings Curls", "Squat (Bodyweight)"],
  bodyweight_weighted: ["Pull Up (Weighted)", "Negative Pull Up"], bodyweight_assisted: ["Pull Up (Assisted)"], duration: ["Plank", "Side Plank"], short_distance_weight: ["Walking Lunge (Dumbbell)"],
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
    ["KB swings", "Kettlebell Swing"], ["DB row", "Dumbbell Row"], ["Barbell row", "Bent Over Row (Barbell)"], ["Step-ups", "Dumbbell Step Up"], ["Pull-ups", "Pull Up (Weighted)"], ["Assisted pull-up", "Pull Up (Assisted)"],
  ])("%s", (name, title) => expect(first(name)).toEqual([title, true]));
  it("goes by what the sets hold", () => {
    expect(first("Pull-ups", "reps")).toEqual(["Pull Up", true]);
    expect(first("Press-ups", "reps")).toEqual(["Push Up", true]);
    expect(first("Plank", "time")).toEqual(["Plank", true]);
    expect(first("Plank", "weight")).toEqual([undefined, false]);
  });
  it("offers the usual cable row, not another kind of row", () => expect(first("Cable row")).toEqual(["Seated Cable Row - V Grip (Cable)", false]));
  it("puts what the person already does first", () => {
    expect(first("Bench press", "weight", ["Incline Bench Press (Dumbbell)"])[0]).toBe("Bench Press (Barbell)"); // But not ahead of what the name says.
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

describe("going ahead without asking", () => {
  const clear = (name: string, used: string[] = [], kind: Kind = "weight") => { const [{ options, clear }] = suggest([{ name, kind }], TEMPLATES, new Set(used)); return clear ? options[0].title : null; };
  it.each([
    ["Dumbbell bench press", "Bench Press (Dumbbell)"], ["DB RDL", "Romanian Deadlift (Dumbbell)"], ["Incline dumbbell press", "Incline Bench Press (Dumbbell)"], ["Front squat", "Front Squat"], ["Face pulls", "Face Pull"], ["Dumbbell row", "Dumbbell Row"], ["Barbell row", "Bent Over Row (Barbell)"], // spelled out
    ["Pull-ups", "Pull Up (Weighted)"], ["Leg press", "Leg Press (Machine)"], ["Step-ups", "Dumbbell Step Up"], // the only one there is
    ["Squat", "Squat (Barbell)"], ["Bench", "Bench Press (Barbell)"], ["OHP", "Overhead Press (Barbell)"], // the barbell, unless they do another
  ])("uses the only thing %s could mean", (name, title) => expect(clear(name)).toBe(title));
  it("goes by the version the person does", () => {
    expect(clear("Bulgarian split squat")).toBeNull(); expect(clear("Pulldown")).toBeNull();
    expect(clear("Bulgarian split squat", ["Bulgarian Split Squat (Dumbbell)"])).toBe("Bulgarian Split Squat (Dumbbell)"); expect(clear("Pulldown", ["Lat Pulldown (Cable)"])).toBe("Lat Pulldown (Cable)");
    expect(clear("Squat", ["Squat (Dumbbell)", "Front Squat"])).toBe("Squat (Dumbbell)"); expect(clear("Squat", ["Front Squat"])).toBe("Squat (Barbell)");
  });
  it("still asks when they do both, or the name is vague, misspelt or new", () => {
    expect(clear("Bulgarian split squat", ["Bulgarian Split Squat (Dumbbell)", "Bulgarian Split Squat (Barbell)"])).toBeNull();
    for (const name of ["Press", "Row", "Cable row", "Machine row", "Seated row", "Sqaut", "Cossack squat", "Walking lunge", "Something else"]) expect(clear(name), name).toBeNull();
    expect(clear("Press", ["Overhead Press (Barbell)", "Incline Bench Press (Dumbbell)"])).toBeNull(); expect(clear("Row", ["Dumbbell Row"])).toBe("Dumbbell Row");
    expect(clear("Squat", [], "reps")).toBeNull(); expect(clear("Bulgarian split squat", ["Paused Bulgarian Split Squat (Barbell)"])).toBeNull(); expect(clear("Glute bridge", [], "reps")).toBeNull();
  });
  it("tells a different version of an exercise from a stand-in", () => {
    const one = (title: string) => TEMPLATES.find(template => template.title === title)!;
    expect(fits("Squat", "weight", one("Goblet Squat"))).toBe(true); expect(fits("RDL", "weight", one("Romanian Deadlift (Dumbbell)"))).toBe(true); expect(fits("Pull-ups", "reps", one("Pull Up (Assisted)"))).toBe(true);
    expect(fits("Squat", "weight", one("Leg Press (Machine)"))).toBe(false); expect(fits("Barbell bench", "weight", one("Bench Press (Dumbbell)"))).toBe(false);
    expect(fits("Pull-ups", "weight", one("Pull Up"))).toBe(false); expect(fits("Pull-ups", "weight", one("Pull Up (Assisted)"))).toBe(false); expect(fits("…", "weight", one("Front Squat"))).toBe(false);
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
