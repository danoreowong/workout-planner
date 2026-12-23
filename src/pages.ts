import { CSS_PATH, FONT_PATH, LOGO_PATH } from "./assets";
import type { Demo } from "./demo";
import { INSTRUCTIONS } from "./guide";
import type { Kind, Match, Matches, Suggestion, Template } from "./match";
import { matchFor } from "./match";
import type { Plan, PlannedExercise, PlannedSet } from "./plan";
import { isReady, type Provider } from "./providers";
import { day, DEFAULT_REST, sessionTitle, type HevyRoutine, type Session } from "./routine";
import type { HevyCopy, Surprise } from "./send";
import type { Held, SyncState } from "./sync";
import type { User } from "./store";

const REPO = "https://github.com/danoreowong/workout-planner";
const NOTICES = {
  signed_in: "You're signed in with Hevy.",
  signed_out: "You're signed out.",
  intervals_disconnected: "intervals.icu is disconnected and its access has been deleted here.",
  deleted: "Your account and all its data here have been deleted. Your Hevy routines are untouched.",
  sign_in_first: "Sign in with Hevy first.",
  cancelled: "You cancelled, so nothing was connected.",
  expired: "That sign-in took too long or was opened in another browser. Please try again.",
  failed: "The sign-in didn't go through. Please try again.",
} as const;
export type Notice = keyof typeof NOTICES;

const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

type Nav = { href: string; label: string };
const SETTINGS: Nav = { href: "/settings", label: "Settings" }, SESSIONS: Nav = { href: "/sessions", label: "Your sessions" };

function page(title: string, main: string, status = 200, nav?: Nav): Response {
  return new Response(`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="Keeps your next planned gym session from intervals.icu ready to start in Hevy.">
<link rel="preload" href="${FONT_PATH}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${CSS_PATH}">
<link rel="icon" type="image/svg+xml" href="${LOGO_PATH}">
</head>
<body>
<header><a class="brand" href="/"><img src="${LOGO_PATH}" alt="" width="40" height="40">Workout Planner</a>${nav ? `<a href="${nav.href}">${nav.label}</a>` : ""}</header>
<main>
${main}
</main>
<footer>
<p><a href="/privacy">Privacy notice</a> <a href="${REPO}">Source code on GitHub</a></p>
<p>An independent app. Hevy and intervals.icu didn't make it and don't endorse it.</p>
</footer>
</body>
</html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

const button = (action: string, label: string, kind = "") => `<form method="post" action="${action}"><button class="${kind}">${label}</button></form>`;

export function homePage(env: Env, user: User | null, notice: string | null): Response {
  const message = notice && Object.hasOwn(NOTICES, notice) ? `<p class="notice" role="status">${NOTICES[notice as Notice]}</p>` : "";
  return page("Workout Planner", message + (user ? account(env, user) : welcome(env)));
}

// "redy" is deliberate: a play on Hevy.
function welcome(env: Env): string {
  return `<h1>Your next gym session, redy in Hevy</h1>
<p class="lead">For endurance athletes who lift. Plan your rides, runs and gym sessions together in intervals.icu, a free training calendar. Your next gym session is then waiting in Hevy as a routine.</p>
${isReady(env, "hevy") ? `<p class="row"><a class="button" href="/auth/hevy">Sign in with Hevy</a><a class="button quiet" href="/demo">See a demo</a></p>` : `<p><strong>Sign-in opens soon.</strong> <a href="/demo">See a demo</a></p>`}
<p class="steps">You'll sign in with your Hevy account, then connect intervals.icu. There's no new account or password to set up. The demo needs no account at all.</p>
${example()}
<section class="split">
<h2>Why it exists</h2>
<div>
<p>Lifting can help you <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC12881108/">ride</a> and <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC11052887/">run</a> more efficiently. It also keeps your muscles and bones strong, and <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC3554602/">cycling does little for bones</a>. The NHS recommends <a href="https://www.nhs.uk/live-well/exercise/physical-activity-guidelines-for-adults-aged-19-to-64/">strength work at least two days a week</a>.</p>
<p>Fitting that around your intervals, and keeping track of progress in both, is harder than it should be.</p>
<p>intervals.icu is great at planning your training. Hevy is great at logging sets and showing your lifts go up. This joins them, so you can use each for what it's best at.</p>
</div>
</section>
<section class="split">
<h2>How it fits together</h2>
<ol>
<li>Plan your whole week in intervals.icu.</li>
<li>Workout Planner sets up your next gym session in Hevy.</li>
<li>Do the session and log your sets in Hevy.</li>
<li>intervals.icu's own Hevy connection brings the finished workout back to your calendar.</li>
</ol>
</section>
<section class="split">
<h2>What to expect</h2>
<ul>
<li>You check each session before it's sent. Once you trust it, you can turn on auto-sync.</li>
<li>It only changes routines it made, or ones you hand over to it. The rest of your Hevy account is left alone.</li>
<li>If you move, edit or miss a session, the routine follows your calendar.</li>
<li>It's free, and works with free Hevy and intervals.icu accounts.</li>
<li>If you plan with ChatGPT, Claude or another assistant, <a href="/plan-with-ai">give it these instructions</a> and it will write sessions this app can read.</li>
</ul>
</section>`;
}

// Each line runs as one barbell from the plan to the routine. Plates are per side on a 20 kg bar, heaviest first,
// in competition colours: 25 kg red, 20 kg blue, 15 kg yellow, 10 kg green.
function example(): string {
  const lift = (typed: string, plates: number[], name: string, sets: string) => `<li>
<span class="typed">${typed}</span>
<span class="bar" role="img" aria-label="${plates.join(", ")} kg each side"><i class="shaft"></i><i class="collar"></i>${plates.map(kg => `<i class="plate kg${kg}"></i>`).join("")}<i class="sleeve"></i></span>
<span class="routine"><b>${name}</b> ${sets}</span>
</li>`;
  return `<section class="example" aria-label="Example session">
<p class="key">You write the line above each bar in intervals.icu. You start the one below it in Hevy.</p>
<div class="ends"><p>What you write in intervals.icu</p><p>What you start in Hevy</p></div>
<ul>
${lift("Squat 130 kg 3×5", [25, 20, 10], "Squat (Barbell)", "3 sets of 5 at 130 kg")}
${lift("Romanian deadlift 90 kg 3×8–10", [25, 10], "Romanian Deadlift (Barbell)", "3 sets of 8 to 10 at 90 kg")}
${lift("OHP 50 kg 4×6", [15], "Overhead Press (Barbell)", "4 sets of 6 at 50 kg")}
</ul>
</section>`;
}

const TRY_BUTTON = (kind = "") => `<p><a class="button ${kind}" href="/try">Try an example session</a></p>`;

export const settingsPage = (env: Env, user: User) => page("Settings – Workout Planner", account(env, user), 200, user.connected.includes("intervals") ? SESSIONS : undefined);

function account(env: Env, user: User): string {
  const connected = user.connected.includes("intervals"), open = isReady(env, "intervals");
  const intervals = connected
    ? `<p><strong>Connected.</strong> The app can read your planned sessions but never change your calendar.</p>${button("/disconnect/intervals", "Disconnect", "quiet")}`
    : open
      ? `<p>Connect it so the app can read your planned gym sessions. It can't change your calendar.</p><p><a class="button" href="/auth/intervals">Connect intervals.icu</a></p>`
      : `<p><strong>Not open yet.</strong> Waiting for intervals.icu to approve this app. You'll be able to connect it here.</p>`;
  return `<h1>${connected ? "Settings" : open ? "Now connect intervals.icu" : "You're signed in"}</h1>
${connected ? "" : `${open ? `<section class="split"><h2>intervals.icu</h2><div>${intervals}</div></section>` : ""}
<section class="split"><h2>${open ? "Not on intervals.icu?" : "Try it now"}</h2><div><p>See how it works with a session you can edit. It goes to your Hevy account like a real one.</p>${TRY_BUTTON(open ? "quiet" : "")}</div></section>`}
${connected || !open ? `<section class="split"><h2>intervals.icu</h2><div>${intervals}</div></section>` : ""}
<section class="split"><h2>Hevy</h2><div><p><strong>Connected.</strong> To end access from Hevy's side too, open your Hevy profile settings and find “Apps and AI plugins”.</p></div></section>
<section class="split"><h2>Your account</h2><div>
${button("/sign-out", "Sign out", "quiet")}
<details><summary>Delete my account</summary>
<p>This deletes your connections and everything stored about you here, straight away. Your Hevy routines and workouts stay as they are.</p>
${button("/account/delete", "Delete everything", "danger")}</details>
</div></section>`;
}

// Selecting the whole block with one tap is plain CSS, so the site still needs no scripts.
export const assistantPage = () => page("Plan with an AI assistant – Workout Planner", `<h1>Plan with an AI assistant</h1>
<p class="lead">If you plan your training with ChatGPT, Claude or another assistant, give it these instructions. It will write gym sessions this app can read.</p>
<section class="split"><h2>How to use it</h2><ol>
<li>Copy the instructions into your assistant.</li>
<li>Tell it about your week, and check the sessions it suggests.</li>
<li>If it can edit your intervals.icu calendar, ask it to add them. If not, add a Weight Training workout yourself and paste each session into its description.</li>
</ol></section>
<section class="split"><h2>Instructions to copy</h2><div>
<p id="copy">Tap or click the text to select all of it, then copy.</p>
<pre class="copy" tabindex="0" role="region" aria-labelledby="copy">${escape(INSTRUCTIONS)}</pre>
</div></section>
<section class="split"><h2>Your data</h2><div><p>This app never talks to your assistant, and nothing from your account is sent to it. The instructions are only text that you copy.</p></div></section>
<p><a href="/">Back to the home page</a></p>`);

export const messagePage = (title: string, message: string, status: number) =>
  page(title, `<h1>${escape(title)}</h1><p>${escape(message)}</p><p><a href="/">Back to the home page</a></p>`, status);

export function accessEndedPage(provider: Provider): Response {
  const name = provider === "hevy" ? "Hevy" : "intervals.icu";
  return page(`Connect ${name} again`, `<h1>Connect ${name} again</h1><p>${name} says this app no longer has access to your account. Connect it again to carry on. Your saved exercise matches are kept.</p><p><a class="button" href="/auth/${provider}">Connect ${name}</a></p>`, 200);
}

export type SessionsView = {
  sessions: { session: Session & { id: string }; plan: Plan; state: "waiting" | "ready" | "sent" | "changed" | "done" }[];
  matches: Matches;
  toMatch: { name: string; kind: Kind; suggestion: Suggestion }[];
  templates: Template[];
  notice: string | null;
  sync: SyncState | null;
};
const SESSION_NOTICES: Record<string, string> = {
  connected: "intervals.icu is connected.",
  saved: "Matches saved.",
  some: "Some matches weren't saved. Pick an exercise from Hevy's list that can hold the weight or time you planned.",
  forgotten: "Match removed.",
  auto_on: "Auto-sync is on.",
  auto_off: "Auto-sync is off. Sessions only go to Hevy when you send them.",
  synced: "Synced.",
  retry: "Hevy or intervals.icu didn't answer. Auto-sync will try again in a few minutes.",
  send_first: "Send a session to Hevy first, then you can turn on auto-sync.",
  sent: "Sent to Hevy.",
  not_ready: "That session can't be sent as it is. It may have moved, or an exercise may need a match.",
};

export function sessionsPage(view: SessionsView): Response {
  const { sessions, matches, toMatch, templates, sync } = view;
  // Whatever auto-sync is waiting for comes first, and isn't contradicted by a "Synced".
  const held = sync?.auto && sync.held, notice = view.notice === "synced" && sync?.due ? "retry" : view.notice === "synced" && held ? null : view.notice;
  const message = notice && Object.hasOwn(SESSION_NOTICES, notice) ? `<p class="notice" role="status">${SESSION_NOTICES[notice]}</p>` : "";
  const saved = [...matches.values()];
  // The session in Hevy, or due there, then the rest in the order auto-sync will take them.
  const undone = sessions.filter(({ state }) => state !== "done"), current = undone.find(({ state }) => state === "sent" || state === "changed") ?? undone[0];
  const queue = [current, ...undone.filter(item => item !== current)], auto = Boolean(sync?.auto && !held);
  // The offer comes right after a first real send. Before that, it would only be in the way.
  const syncFirst = sync && (sync.auto || current?.state === "sent");
  return page("Your next gym sessions – Workout Planner", `${message}<h1>Your next gym sessions</h1>
${syncFirst ? syncSection(sync) : ""}
${toMatch.length ? matchForm(toMatch, templates) : ""}
${sessions.length ? sessions.map(item => sessionSection(item, matches, auto ? queue[queue.indexOf(item) - 1]?.session.name || (item === current ? "" : "the one before") : null)).join("\n")
    : `<p>There are no gym sessions on your intervals.icu calendar for the next two weeks. Add one with the type Weight Training, with each exercise on its own line, such as “- Squat 60 kg 3×5”.</p>
<p><a class="button" href="https://intervals.icu">Open intervals.icu</a></p>${TRY_BUTTON("quiet")}`}
${sync && !syncFirst && sessions.length ? syncSection(sync) : ""}
${saved.length ? `<section class="split"><h2>Saved matches</h2><details><summary>Show ${saved.length === 1 ? "1 match" : `${saved.length} matches`}</summary><ul class="saved">${saved.map(savedMatch).join("")}</ul></details></section>` : ""}
<p><a href="/plan-with-ai">Plan with an AI assistant</a></p>`, 200, SETTINGS);
}

const HELD: Record<Held, string> = {
  match: "Your next session has an exercise that needs a match. Choose it below.",
  problem: "Your next session has a line that couldn't be read. Fix it in intervals.icu, or send it as it is.",
  surprise: "Your next session has a number far from your last workout. Review it before it goes to Hevy.",
  edited: "You've changed the routine in Hevy, so auto-sync has left it alone until your next session.",
  deleted: "The routine is no longer in Hevy. Send a session to make a new one.",
  access: "One of your connections has ended. <a href=\"/settings\">Open settings</a> to connect it again.",
  failed: "Hevy or intervals.icu kept failing, so auto-sync stopped trying. Sync now to try again.",
};

function syncSection({ auto, syncedAt, held, due }: SyncState): string {
  const form = (action: string, label: string, on?: string, kind = "quiet") => `<form method="post" action="${action}">${on === undefined ? "" : `<input type="hidden" name="on" value="${on}">`}<button class="${kind}">${label}</button></form>`;
  if (!auto) return `<section class="split"><h2>Auto-sync</h2><div>
<p>Turn this on and your next gym session goes to Hevy by itself: when you change your calendar, log a workout, or a new day starts. It waits for you if a line can't be read or a number looks wrong.</p>
${form("/auto-sync", "Turn on auto-sync", "1", "")}</div></section>`;
  const last = syncedAt === null ? "" : ` Last synced <time datetime="${new Date(syncedAt).toISOString()}">${ago(syncedAt)}</time>.`;
  return `<section class="split"><h2>Auto-sync</h2><div>
<p><strong>${held ? "On, but waiting for you." : "On."}</strong>${held ? ` ${HELD[held]}` : ""}${last}${due && !held ? " A sync is waiting to run." : ""}</p>
<div class="row">${form("/sync", "Sync now")}${form("/auto-sync", "Turn off", "0")}</div></div></section>`;
}

function ago(at: number): string {
  const minutes = Math.round((Date.now() - at) / 60_000), hours = Math.round(minutes / 60);
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : hours < 24 ? `${hours} ${hours === 1 ? "hour" : "hours"} ago` : `${Math.round(hours / 24)} days ago`;
}

const KIND_HINT: Record<Kind, string> = { weight: "with weight", reps: "no weight", time: "timed", weight_time: "timed, with weight" };

/** What Hevy says clearly is only checked; the rest is asked first. `carried` keeps text that isn't stored anywhere. */
function matchForm(toMatch: SessionsView["toMatch"], templates: Template[], action = "/matches", carried = ""): string {
  const field = ({ name, kind, suggestion: { options, sure } }: SessionsView["toMatch"][number], i: number) => `<input type="hidden" name="name" value="${escape(name)}"><input type="hidden" name="kind" value="${kind}">
<label for="pick${i}">Hevy exercise</label>
<select id="pick${i}" name="pick"><option value="">${options.length ? "Choose one" : "No close match, search below"}</option>${options.map((option, n) => `<option value="${escape(option.id)}"${n === 0 && sure ? " selected" : ""}>${escape(option.title)}</option>`).join("")}</select>
<details${options.length ? "" : " open"}><summary>Not in this list?</summary><label for="other${i}">Search all your Hevy exercises</label><input id="other${i}" name="other" list="exercises" maxlength="200" autocomplete="off"></details>`;
  const all = toMatch.map((item, i) => ({ item, html: field(item, i) })), sure = all.filter(({ item }) => item.suggestion.sure), ask = all.filter(({ item }) => !item.suggestion.sure);
  const intro = !ask.length ? "These are the Hevy exercises your plan seems to mean. Check them, and open any that's wrong to change it."
    : `Choose what ${ask.length === 1 ? "this name means" : "these names mean"} in Hevy.${sure.length ? ` ${sure.length === 1 ? "Another one is" : `Another ${sure.length} are`} matched for you below.` : ""}`;
  return `<section class="split"><h2>Match your exercises</h2><div>
<p>${intro} You only do this once per name.</p>
<form method="post" action="${action}">${carried}
${ask.map(({ item, html }) => `<fieldset><legend>${escape(item.name)} <span>${KIND_HINT[item.kind]}</span></legend>\n${html}</fieldset>`).join("\n")}
${sure.length ? `<div class="matched">${sure.map(({ item, html }) => `<details><summary><b>${escape(item.name)}</b> is ${escape(item.suggestion.options[0].title)}</summary><fieldset>${html}</fieldset></details>`).join("\n")}</div>` : ""}
<datalist id="exercises">${templates.map(({ title }) => `<option value="${escape(title)}">`).join("")}</datalist>
<button>${ask.length ? "Save matches" : "These are right"}</button>
</form></div></section>`;
}

const savedMatch = ({ key, kind, title }: Match) => `<li><span><b>${escape(title)}</b><br>for “${escape(key)}” ${KIND_HINT[kind]}</span>
<form method="post" action="/matches/forget"><input type="hidden" name="key" value="${escape(key)}"><input type="hidden" name="kind" value="${kind}"><button class="quiet" aria-label="Remove the match for ${escape(key)}">Remove</button></form></li>`;

/** `after` is what auto-sync sends before this one: empty when this is next, null when auto-sync isn't going to send it. */
function sessionSection({ session, plan, state }: SessionsView["sessions"][number], matches: Matches, after: string | null): string {
  const name = escape(session.name || "Gym session"), date = `<h2>${day(session.date, true)}</h2>`;
  if (state === "done") return `<section class="split session">${date}<p><strong>${name}</strong> is done</p></section>`;
  const waiting = plan.exercises.filter(exercise => !matchFor(exercise, matches)).length, problems = plan.problems.length;
  const status = [
    waiting && `${waiting} ${waiting === 1 ? "exercise needs" : "exercises need"} a match`,
    problems && `${problems} ${problems === 1 ? "line" : "lines"} couldn't be read`,
  ].filter(Boolean).join(", ") || (plan.exercises.length ? "" : "No exercises found");
  const queued = state === "ready" && after !== null;
  const inHevy = {
    waiting: "", ready: !queued ? "Not in Hevy yet" : after ? `Goes to Hevy after ${escape(after)}` : "Goes to Hevy at the next sync",
    sent: `In Hevy, ready to start. Open the Workout tab in Hevy and look for “${escape(sessionTitle(session))}”`, changed: "Changed since it went to Hevy",
  }[state];
  const action = { waiting: "", ready: queued ? "Send this one now" : "Review and send", sent: "", changed: "Review the change" }[state];
  return `<section class="split session">${date}<div>
<h3>${name}</h3>
<p>${[inHevy, status].filter(Boolean).join(". ")}</p>
${exerciseList(plan, matches)}
${problemList(plan, `<a href="https://intervals.icu">fix it in intervals.icu</a>`)}
${action ? `<p><a class="button${queued ? " quiet" : ""}" href="/sessions/send?event=${encodeURIComponent(session.id)}">${action}</a></p>` : ""}
</div></section>`;
}

const problemList = ({ problems }: Plan, fix: string) => problems.length ? `<p><strong>Not included until you ${fix}:</strong></p><ul>${problems.map(({ line, reason }) => `<li>“${escape(line)}” ${escape(reason)}</li>`).join("")}</ul>` : "";

const minutes = (seconds: number) => seconds % 60 === 0 ? `${seconds / 60} min` : seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

/** With `rest`, also what will be set as the rest timer. */
const exerciseList = (plan: Plan, matches: Matches, rest = false) => plan.exercises.length ? `<ul>${plan.exercises.map(exercise => {
  const match = matchFor(exercise, matches);
  return `<li><b>${escape(match?.title ?? exercise.name)}</b><br>${escape(describeSets(exercise))}${rest ? `, ${minutes(exercise.restSeconds ?? DEFAULT_REST)} rest` : ""}${exercise.notes ? `<br>${escape(exercise.notes)}` : ""}</li>`;
}).join("")}</ul>${rest && plan.exercises.some(({ restSeconds }) => restSeconds === null) ? `<p>Rest is ${minutes(DEFAULT_REST)} unless your plan says otherwise, such as “rest 3 min”.</p>` : ""}` : "";

export type SendView = {
  session: Session & { id: string }; plan: Plan; matches: Matches; routine: HevyRoutine; hash: string;
  replaces: string | null; edited: boolean; update: boolean; surprises: Surprise[]; handOver: HevyCopy[] | null;
};
const SEND_NOTICES: Record<string, string> = {
  changed: "This session changed while you were looking at it, so nothing was sent. Here's the new version.",
  busy: "This is already being sent. Give it a minute, then check Hevy.",
  full: "Your free Hevy account already has 4 routines, so Hevy won't add another. Choose one below for this app to use instead.",
  refused: "Hevy didn't accept this routine, so nothing was changed. Please try again, or check your exercise matches.",
  unknown: "Hevy didn't confirm this in time. It may have worked, so check Hevy. If it isn't there, wait a minute and send again.",
};

const sendNotice = (notice: string | null) => notice && Object.hasOwn(SEND_NOTICES, notice) ? `<p class="notice" role="status">${SEND_NOTICES[notice]}</p>` : "";

export const sendPage = (view: SendView & { notice: string | null }) => page(`${view.session.name || "Gym session"} – Workout Planner`, `${sendNotice(view.notice)}<h1>Send this to Hevy?</h1>
${sendSections(view, "/sessions/send", `<input type="hidden" name="event" value="${escape(view.session.id)}">`)}
<p><a href="/sessions">Back to your sessions</a></p>`, 200, SETTINGS);

function sendSections({ plan, matches, routine, hash, replaces, edited, update, surprises, handOver }: SendView, action: string, carried: string): string {
  const where = replaces === null ? handOver ? "" : `<p>This makes a new routine in a Hevy folder called “Up next”.</p>`
    : update ? `<p>This updates the routine “${escape(replaces)}”.</p>` : `<p>This replaces “${escape(replaces)}” in the routine this app fills. Workouts you've already logged aren't affected.</p>`;
  const checks = [
    ...surprises.map(({ title, planned, last }) => `<strong>${escape(title)}:</strong> you planned ${escape(planned)}, but did ${escape(last)} last time.`),
    ...plan.problems.map(({ line, reason }) => `<strong>Not included:</strong> “${escape(line)}” ${escape(reason)}`),
    ...(edited ? ["<strong>You've changed this routine in Hevy</strong> since it was last sent. Sending replaces your changes."] : []),
  ];
  return `${checks.length ? `<section class="split"><h2>Check first</h2><ul>${checks.map(check => `<li>${check}</li>`).join("")}</ul></section>` : ""}
<section class="split"><h2>In Hevy</h2><div>
<h3>${escape(routine.title)}</h3>
${exerciseList(plan, matches, true)}
<p class="routine-notes">${routine.notes.split("\n").map(escape).join("<br>")}</p>
</div></section>
<section class="split"><h2>${handOver ? "Choose a routine" : "Send"}</h2><div>
${where}
<form method="post" action="${action}">${carried}<input type="hidden" name="hash" value="${hash}">
${handOver ? `<p>Everything in the routine you choose is <strong>replaced for good</strong>, now and each time you send a session. Pick one you don't need.</p>
<fieldset><label for="routine">Routine to replace</label><select id="routine" name="routine" required><option value="">Choose one</option>${handOver.map(({ id, title }) => `<option value="${escape(id)}">${escape(title)}</option>`).join("")}</select></fieldset>` : ""}
<button>${handOver ? "Replace it and send" : update ? "Update in Hevy" : "Send to Hevy"}</button></form>
</div></section>`;
}

export function demoPage(env: Env, user: User | null, { days, text, session, plan, matches, toAsk, done }: Demo): Response {
  const when = (date: string) => day(date, true), next = days[2];
  const state = (i: number, gym: boolean) => !gym ? "" : i === 0 ? (done ? "Done" : "In Hevy now") : done ? "In Hevy now" : "Next";
  return page("Demo – Workout Planner", `<h1>See how it works</h1>
<p class="lead">A made-up week, with no account needed. Nothing you type is saved.</p>
<section class="split"><h2>1. You plan your week in intervals.icu</h2><div>
<ul class="week">${days.map(({ date, name, gym }, i) => `<li><span>${when(date)}</span> ${gym ? `<b>${name}</b>` : name}${gym ? ` <span>${state(i, gym)}</span>` : ""}</li>`).join("")}</ul>
${done ? "" : `<form method="post" action="/demo#result">
<label for="text">Strength A, as you'd write it on your calendar</label>
<textarea id="text" name="text" rows="8" maxlength="5000" spellcheck="false">${escape(text)}</textarea>
<p>Change a weight, add an exercise, or delete a “kg” to see what happens.</p>
<button class="quiet">Read my changes</button></form>`}</div></section>
<section class="split" id="result"><h2>2. It's ready in Hevy</h2><div>
<h3>${escape(sessionTitle(session))}</h3>
${plan.exercises.length ? exerciseList(plan, matches, true) : "<p>There are no exercises here yet. Try “- Squat 60 kg 3×5”.</p>"}
${plan.notes.length ? `<p class="routine-notes">${plan.notes.map(escape).join("<br>")}</p>` : ""}
${toAsk.length ? `<p>The first time, you'd choose what ${toAsk.map(name => `“${escape(name)}”`).join(" and ")} ${toAsk.length === 1 ? "means" : "mean"} in Hevy. It's remembered after that.</p>` : ""}
${problemList(plan, "fix it above")}</div></section>
<section class="split"><h2>3. You lift, and the next one takes its place</h2><div>
${done ? `<p>Strength A is logged in Hevy, so the same routine now holds Strength B. Your list never fills up with old sessions.</p><p><a class="button quiet" href="/demo">Start again</a></p>`
    : `<p>Start the routine in Hevy and log your sets as usual. With auto-sync on, ${next.name} then moves into the same routine by itself.</p>
<form method="post" action="/demo#result"><input type="hidden" name="done" value="1"><button class="quiet">Finish Strength A</button></form>`}</div></section>
<section class="split"><h2>Use it for real</h2><div>
${user ? `<p><a class="button" href="/">Go to your account</a></p>`
    : isReady(env, "hevy") ? `<p>Sign in with Hevy, then connect intervals.icu. You check every session before it's sent, until you choose auto-sync.</p><p><a class="button" href="/auth/hevy">Sign in with Hevy</a></p>` : `<p>Sign-in opens soon.</p>`}</div></section>`, 200, user ? SETTINGS : undefined);
}

export type TryView = Pick<SessionsView, "matches" | "toMatch" | "templates"> & { text: string; notice: string | null; plan: Plan; send: SendView | null };

export function tryPage({ text, notice, matches, toMatch, templates, plan, send }: TryView): Response {
  const carried = `<input type="hidden" name="text" value="${escape(text)}">`;
  const message = notice === "saved" || notice === "some" ? `<p class="notice" role="status">${SESSION_NOTICES[notice]}</p>` : sendNotice(notice);
  return page("Try an example session – Workout Planner", `<h1>Try an example session</h1>
<p class="lead">This is how a gym session looks on an intervals.icu calendar. Send it to Hevy as it is, or change it first.</p>
<section class="split"><h2>The plan</h2><form method="post" action="/try#result">
<label for="text">One exercise per line, starting with a dash</label>
<textarea id="text" name="text" rows="9" maxlength="5000" spellcheck="false">${escape(text)}</textarea>
<button class="quiet">Read my changes</button></form></section>
<div id="result">${message}${toMatch.length ? matchForm(toMatch, templates, "/try#result", carried) : ""}
${send ? sendSections(send, "/try#result", carried) : plan.exercises.length && !plan.problems.length ? "" : `<section class="split"><h2>What it means</h2><div>${plan.exercises.length ? "" : "<p>There are no exercises here yet. Try “- Squat 60 kg 3×5”.</p>"}
${problemList(plan, "fix it above")}</div></section>`}</div>`, 200, SETTINGS);
}

export const trySentPage = (env: Env, user: User, date: string) => page("Sent to Hevy – Workout Planner", `<h1>It's in Hevy</h1>
<p class="lead">Open the Workout tab in Hevy and look for “Example session – ${date}”.</p>
${user.connected.includes("intervals") ? `<p><a class="button" href="/sessions">See your gym sessions</a></p>`
    : isReady(env, "intervals") ? `<p>With intervals.icu connected, the sessions on your calendar arrive like this one. The next one takes this routine's place, so your list stays tidy.</p>
<p><a class="button" href="/auth/intervals">Connect intervals.icu</a></p>` : ""}
<p><a href="/try">Change the example and send it again</a></p>`, 200, SETTINGS);

/** "warm-up 10 at 40 kg, 2 sets of 3 at 112.5 kg" */
export function describeSets({ sets, unit }: PlannedExercise): string {
  const amount = (set: PlannedSet) => {
    const reps = set.seconds ? (set.seconds % 60 ? `${set.seconds} s` : `${set.seconds / 60} min`) : set.repRange ? `${set.repRange.start} to ${set.repRange.end}` : set.reps ?? "as many as possible";
    const weight = set.weightKg === null ? "" : ` at ${unit === "lb" ? `${Math.round(set.weightKg / 0.045359237) / 10} lb` : `${set.weightKg} kg`}`;
    return `${reps}${weight}`;
  };
  const groups: { warmup: boolean; text: string; count: number }[] = [];
  for (const set of sets) {
    const text = amount(set), warmup = set.type === "warmup", last = groups.at(-1);
    if (last && last.text === text && last.warmup === warmup) last.count++; else groups.push({ warmup, text, count: 1 });
  }
  return groups.map(({ warmup, text, count }) => warmup ? `warm-up ${text}` : `${count} ${count === 1 ? "set" : "sets"} of ${text}`).join(", ");
}

export function privacyPage(env: Env): Response {
  const email = env.CONTACT_EMAIL && escape(env.CONTACT_EMAIL);
  const contact = email ? `<a href="mailto:${email}">${email}</a>` : `<a href="${REPO}/issues">open an issue on GitHub</a> (it's public, so leave out anything private)`;
  const rows = [
    ["Hevy user ID and unit preference (kg or lb)", "Hevy", "To identify your account and show weights in your units"],
    ["Hevy access and refresh tokens", "Hevy", "To create and update routines for you"],
    ["intervals.icu athlete ID and access token", "intervals.icu", "To read your planned gym sessions and to be told when they change"],
    ["Planned gym sessions for the next 14 days: name, date, duration, description", "intervals.icu", "To fill your “Up next” routines. The app stores each session's ID and date and a fingerprint (hash) of its description, not the text"],
    ["Workouts you have logged, and Hevy's exercise list", "Hevy", "To match exercise names in your plan, and to see when a planned session has been done. Workout history is read, not stored"],
    ["A session you type or edit on the demo or example page", "You", "To turn it into a routine. Read, not stored"],
    ["Exercise matches you confirm", "You", "So you only confirm each name once"],
    ["ID of the routine the app fills, and a fingerprint (hash) of what it last wrote there", "Hevy", "To update the right routine, never touch any others, and notice if you've changed it"],
    ["ID and date of each planned session you've done", "Hevy and intervals.icu", "To move on to your next session. Deleted 30 days after the session"],
    ["Whether auto-sync is on, when it last ran and whether it's waiting for you", "You", "To sync the way you chose"],
    ["Your time zone, estimated from your internet connection when you turn auto-sync on or off", "Cloudflare", "To know when your day starts"],
  ];
  return page("Privacy notice – Workout Planner", `<article>
<h1>Privacy notice</h1>
<p>Last updated: 22 December 2026</p>
<p>Workout Planner copies planned gym sessions from your intervals.icu calendar into your Hevy account as routines. It is run by Dan Wong, an individual developer in the UK. To get in touch, ${contact}.</p>
<h2>What the app collects</h2>
<table><thead><tr><th scope="col">Data</th><th scope="col">From</th><th scope="col">Why</th></tr></thead><tbody>
${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("\n")}
</tbody></table>
<p>When you connect, Hevy also sends your username and profile picture, and intervals.icu sends your name. The app doesn't use or store them. It never receives your email address, passwords or payment details, and it doesn't collect your rides or your health and wellness data.</p>
<h2>How it is used</h2>
<p>Only to run the sync you asked for. The legal basis is that processing is necessary to provide the service you requested (UK GDPR Article 6(1)(b)).</p>
<ul><li>No advertising, profiling or selling of data.</li><li>Your data is not used to train AI models, and it is not sent to any AI service.</li><li>The app only changes routines it created or that you chose to hand over, and only after you approve a session or turn on auto-sync.</li></ul>
<h2>Who processes it</h2>
<ul><li><b>Cloudflare</b> hosts the app and its database. Data may be processed in Cloudflare data centres outside the UK.</li><li><b>Hevy</b> and <b>intervals.icu</b>, which you connect yourself, under their own privacy policies.</li></ul>
<p>No one else receives your data.</p>
<h2>Cookies</h2>
<p>One cookie keeps you signed in for up to 30 days. Another protects each sign-in and lasts up to 10 minutes. There are no tracking cookies.</p>
<h2>Security</h2>
<p>Tokens are encrypted at rest and used only on the server, never in your browser. All traffic uses HTTPS.</p>
<h2>How long it is kept</h2>
<ul><li>While your accounts are connected.</li><li>When you disconnect intervals.icu, its token is deleted straight away. When you delete your account here, everything stored about you is deleted straight away. Routines already in Hevy stay there.</li><li>Accounts with no activity for 12 months are deleted.</li><li>Cloudflare may keep database backups for up to 30 days and error logs for up to 7 days before they expire.</li></ul>
<h2>Your rights</h2>
<p>You can ask to see, correct or delete your data, object to its use, or take a copy. You can end access at any time by deleting your account here, or in your Hevy or intervals.icu settings. To make a request, ${contact}. You can also complain to the Information Commissioner's Office at <a href="https://ico.org.uk">ico.org.uk</a>.</p>
<h2>Children</h2>
<p>The app is not intended for anyone under 16.</p>
<h2>Changes</h2>
<p>If this notice changes, the date at the top will be updated.</p>
</article>`);
}
