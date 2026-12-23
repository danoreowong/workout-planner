// The instructions people give their own AI assistant. This app never talks to one.
// A test reads EXAMPLE and every line in LINES with the real reader, so this can't promise a format it doesn't understand.

export const EXAMPLE = `Keep 2 reps in reserve on everything.

- Squat 100 kg 3×5, wu 40×10, 70×5, rest 3 min
- Romanian deadlift 80 kg 3×8–10
- Bulgarian split squat 12 kg 2×8 per leg
- Pull-ups 3×6
- Plank 3×45s`;

/** The same for people who lift in pounds. */
export const EXAMPLE_LB = `Keep 2 reps in reserve on everything.

- Squat 225 lb 3×5, wu 95×10, 155×5, rest 3 min
- Romanian deadlift 175 lb 3×8–10
- Bulgarian split squat 25 lb 2×8 per leg
- Pull-ups 3×6
- Plank 3×45s`;

export const LINES = {
  weight: "- Squat 100 kg 3×5",
  range: "- Lat pulldown 40 kg 3×8–10",
  bodyweight: "- Pull-ups 3×6",
  time: "- Plank 3×45s",
  mixed: "- Deadlift 100 kg 1×5; 110 kg 2×3",
  warmup: "- Squat 100 kg 3×5, wu 40×10, 70×5",
  rest: "- Overhead press 40 kg 3×6, rest 2 min",
  cue: "- Face pull 15 kg 3×15, slow on the way back",
  supersets: ["- A1 Bench press 60 kg 3×8", "- A2 Dumbbell row 24 kg 3×10"],
};

export const INSTRUCTIONS = `Help me plan my gym sessions around my endurance training. My plan lives in intervals.icu, and an app called Workout Planner turns each gym session into a routine in Hevy, so the format below matters.

Before you plan, ask me for anything you don't know: my key rides or runs this week, which days I can lift, how long I have, my recent weights, the equipment I have, and any injuries. Never make up a weight. If you don't know what I lift, ask.

Each session is a planned workout in intervals.icu:
- Type: Weight Training
- Name: short, such as Strength A
- Date and planned duration
- Description: written like the example below

How to write the description:
- One exercise per line, starting with a dash.
- Name, then weight with its unit, then sets × reps: ${LINES.weight.slice(2)}
- A rep range: ${LINES.range.slice(2)}
- No weight needed: ${LINES.bodyweight.slice(2)}
- Timed: ${LINES.time.slice(2)}
- Different weights: ${LINES.mixed.slice(2)}
- Warm-ups are weight × reps after "wu": ${LINES.warmup.slice(2)}
- Rest: ${LINES.rest.slice(2)}
- A short cue goes after a comma: ${LINES.cue.slice(2)}
- Supersets: start the lines with A1 and A2, such as ${LINES.supersets.map(line => line.slice(2)).join(" and ")}
- Always write kg or lb. Write actual weights, not percentages.
- Give the total weight on the bar. For dumbbells, give the weight of one.
- Use the same exercise names every time, as I match each name to Hevy once.
- Anything that isn't an exercise goes on its own line with no dash. It becomes a note.
- Everything in the description is copied to Hevy, so leave out health details unless I want them there.

Example description:

${EXAMPLE}

If you can edit my intervals.icu calendar, show me the sessions first and add them once I agree. If you can't, give me each description on its own so I can paste it in.`;
