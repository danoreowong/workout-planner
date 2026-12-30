import { env as settings } from "cloudflare:workers";
import { CSS_PATH, FONT_PATH, LOGO_PATH, SCRIPT_PATH } from "./assets";
import type { Demo } from "./demo";
import type { Editor, Refusal, Row } from "./editor";
import { INSTRUCTIONS } from "./guide";
import type { Kind, Match, Matches, Suggestion, Template } from "./match";
import { kindOf, matchFor } from "./match";
import { inUnit, type Fields, type Plan, type PlannedExercise, type PlannedSet } from "./plan";
import { isReady, type Provider } from "./providers";
import { day, DEFAULT_REST, sessionTitle, type HevyRoutine, type Session } from "./routine";
import type { HevyCopy } from "./send";
import type { Prepared } from "./session";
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

/** Floats over the page until it's dismissed, or for a few seconds if it's only good news. Without scripts it sits above the page instead. */
const banner = (words: string, brief: boolean) => `<div class="notice"${brief ? " data-brief" : ""}><p>${words}</p><button type="button" aria-label="Dismiss"><span aria-hidden="true">×</span></button></div>`;

/** By email if there's an address, which the privacy notice shows anyway. */
const feedbackLink = () => settings.CONTACT_EMAIL ? `mailto:${escape(settings.CONTACT_EMAIL)}?subject=Workout%20Planner%20feedback` : `${REPO}/issues`;

function page(title: string, main: string, status = 200, nav?: Nav, notice = ""): Response {
  return new Response(`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="Keeps your next planned gym session from intervals.icu ready to start in Hevy.">
<link rel="preload" href="${FONT_PATH}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${CSS_PATH}">
<script src="${SCRIPT_PATH}" defer></script>
<link rel="icon" type="image/svg+xml" href="${LOGO_PATH}">
</head>
<body>
<div id="notices" role="status">${notice}</div>
<header><a class="brand" href="/"><img src="${LOGO_PATH}" alt="" width="40" height="40">Workout Planner <span>Beta</span></a>${nav ? `<a href="${nav.href}">${nav.label}</a>` : ""}</header>
<main>
${main}
</main>
<footer>
<p><a href="${feedbackLink()}">Send feedback</a> <a href="/privacy">Privacy notice</a> <a href="${REPO}">Source code on GitHub</a></p>
<p>An independent app. Hevy and intervals.icu didn't make it and don't endorse it.</p>
</footer>
</body>
</html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

/** `live` forms update the page in place when scripts are on, and work as ordinary forms when they aren't. */
const button = (action: string, label: string, kind = "") => `<form method="post" action="${action}"><button class="${kind}">${label}</button></form>`;

export function homePage(env: Env, user: User | null, notice: string | null): Response {
  const message = notice && Object.hasOwn(NOTICES, notice) ? banner(NOTICES[notice as Notice], ["signed_in", "signed_out", "intervals_disconnected", "cancelled"].includes(notice)) : "";
  return page("Workout Planner", user ? account(env, user) : welcome(env), 200, undefined, message);
}

// "redy" is deliberate: a play on Hevy.
function welcome(env: Env): string {
  return `<h1>Your next gym session, redy in Hevy</h1>
<p class="lead">For endurance athletes who lift. Plan your rides, runs and gym sessions together in intervals.icu, a free training calendar. Your next gym session is then waiting in Hevy as a routine.</p>
${isReady(env, "hevy") ? `<p class="row"><a class="button" href="/auth/hevy">Sign in with Hevy</a><a class="button quiet" href="/demo">See a demo</a></p>` : `<p><strong>Sign-in opens soon.</strong> <a href="/demo">See a demo</a></p>`}
<p class="steps">You'll sign in with your Hevy account, then connect intervals.icu. There's no new account or password to set up. The demo needs no account at all.</p>
<p class="steps">Signing in sets a cookie that lasts 30 days. <a href="/privacy">See how your data is used</a>.</p>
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
<li>You check each session before it's sent, and can fix anything on the same screen. Once you trust it, you can turn on auto-sync.</li>
<li>It only changes routines it made, or ones you hand over to it. The rest of your Hevy account is left alone.</li>
<li>If you move, edit or miss a session, the routine follows your calendar.</li>
<li>It's free, and works with free Hevy and intervals.icu accounts.</li>
<li>If you plan with ChatGPT, Claude or another assistant, <a href="/plan-with-ai">give it these instructions</a> and it will write sessions this app can read.</li>
</ul>
</section>`;
}

// On a wide screen each line runs as one barbell from the plan to the routine. On a phone it's two blocks, what you write and
// what you get, with only the loaded end of each bar. Plates are per side on a 20 kg bar, heaviest first,
// in competition colours: 25 kg red, 20 kg blue, 15 kg yellow, 10 kg green.
function example(): string {
  const lift = (typed: string, plates: number[], name: string, sets: string) => `<li>
<span class="typed">${typed}</span>
<span class="routine"><b>${name}</b> ${sets}</span>
<span class="bar" role="img" aria-label="${plates.join(", ")} kg each side"><i class="shaft"></i><i class="collar"></i>${plates.map(kg => `<i class="plate kg${kg}"></i>`).join("")}<i class="sleeve"></i></span>
</li>`;
  return `<section class="example" aria-label="Example session">
<div class="ends"><p>What you write in intervals.icu</p><p>What you start in Hevy</p></div>
<ul>
${lift("Squat 130 kg 3×5", [25, 20, 10], "Squat (Barbell)", "3 sets of 5 at 130 kg")}
${lift("Romanian deadlift 90 kg 3×8–10", [25, 10], "Romanian Deadlift (Barbell)", "3 sets of 8 to 10 at 90 kg")}
${lift("OHP 50 kg 4×6", [15], "Overhead Press (Barbell)", "4 sets of 6 at 50 kg")}
</ul>
</section>`;
}

const TRY_BUTTON = (kind = "") => `<p><a class="button ${kind}" href="/try">Try an example session</a></p>`;

export const settingsPage = (env: Env, user: User, matches: Matches, notice: string | null) => page("Settings – Workout Planner", account(env, user, matches), 200, user.connected.includes("intervals") ? SESSIONS : undefined, sessionNotice(notice));

function account(env: Env, user: User, matches: Matches = new Map()): string {
  const connected = user.connected.includes("intervals"), open = isReady(env, "intervals");
  const intervals = connected
    ? `<p><strong>Connected.</strong> The app can read your planned sessions but never change your calendar.</p>${button("/disconnect/intervals", "Disconnect", "quiet")}`
    : open
      ? `<p>Connect it so the app can read your planned gym sessions. It can't change your calendar.</p><p>What you write in a session is copied to Hevy, so leave out any health details you don't want there. <a href="/privacy">See how your data is used</a>.</p><p><a class="button" href="/auth/intervals">Connect intervals.icu</a></p>`
      : `<p><strong>Not open yet.</strong> Waiting for intervals.icu to approve this app. You'll be able to connect it here.</p>`;
  return `<h1>${connected ? "Settings" : open ? "Now connect intervals.icu" : "You're signed in"}</h1>
${connected ? "" : `${open ? `<section class="split"><h2>intervals.icu</h2><div>${intervals}</div></section>` : ""}
<section class="split"><h2>${open ? "Not on intervals.icu?" : "Try it now"}</h2><div><p>See how it works with a session you can edit. It goes to your Hevy account like a real one.</p>${TRY_BUTTON(open ? "quiet" : "")}</div></section>`}
${connected || !open ? `<section class="split"><h2>intervals.icu</h2><div>${intervals}</div></section>` : ""}
<section class="split"><h2>Hevy</h2><div><p><strong>Connected.</strong> To end access from Hevy's side too, open your Hevy profile settings and find “Apps and AI plugins”.</p></div></section>
${matches.size ? rememberedExercises(matches) : ""}
<section class="split"><h2>Your account</h2><div>
${button("/sign-out", "Sign out", "quiet")}
<details><summary>Delete my account</summary>
<p>This deletes your connections and everything stored about you here, straight away. Your Hevy routines and workouts stay as they are.</p>
${button("/account/delete", "Delete everything", "danger")}</details>
</div></section>`;
}

// Selecting the whole block with one tap is plain CSS, so it needs no script.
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

export type SessionState = "waiting" | "ready" | "sent" | "changed" | "done";
/** `toCheck` is how many things auto-sync would stop for. */
type Listed = Prepared & { state: SessionState; toCheck: number };
export type EditorView = Editor & {
  state: SessionState; seen: string | null; replaces: string | null; update: boolean; changedInHevy: boolean; handOver: HevyCopy[] | null;
};
export type SessionsView = { sessions: Listed[]; open: EditorView | null; matches: Matches; notice: string | null; sync: SyncState | null };

const SESSION_NOTICES: Record<string, string> = {
  connected: "intervals.icu is connected.",
  saved: "Change saved.",
  in_sync: "Change saved, and Hevy is up to date.",
  updated: "Here's the session with your change. Check it, then send it.",
  check: "One of these numbers is far from your last workout. Check it, then try again.",
  checked: "Thanks. Auto-sync will send this session when it's next.",
  choose: "One exercise needs an answer before this can go to Hevy.",
  some: "That couldn't be saved yet. See what's needed below.",
  unread: "One line still can't be read, so it isn't included yet.",
  too_long: "That's too much text for one session, so nothing was changed.",
  reset: "Back to the version on your calendar.",
  forgotten: "Forgotten. It'll be worked out again next time.",
  auto_on: "Auto-sync is on.",
  auto_off: "Auto-sync is off. Sessions only go to Hevy when you send them.",
  synced: "Synced.",
  retry: "Hevy or intervals.icu didn't answer. Auto-sync will try again in a few minutes.",
  send_first: "Send a session to Hevy first, then you can turn on auto-sync.",
  sent: "Sent to Hevy.",
  not_ready: "That session is no longer on your calendar, or it's done.",
  changed: "This session changed while you were looking at it, so nothing was sent. Here's the new version.",
  busy: "This is already being sent. Give it a minute, then check Hevy.",
  full: "Your free Hevy account already has 4 routines, so Hevy won't add another. Choose one below for this app to use instead.",
  refused: "Hevy didn't accept this routine, so nothing was changed. Please try again, or check the exercises.",
  unknown: "Hevy didn't confirm this in time. It may have worked, so check Hevy. If it isn't there, wait a minute and send again.",
};
/** Good news needs no more than a moment. Everything else stays until it's dismissed. */
const BRIEF = ["connected", "saved", "in_sync", "checked", "reset", "forgotten", "auto_on", "auto_off", "synced", "sent"];
/** With a link to the line it's about, which may be a long way down on a phone. */
function sessionNotice(notice: string | null, rows: Row[] = []): string {
  if (!notice || !Object.hasOwn(SESSION_NOTICES, notice)) return "";
  const about = ["choose", "some", "unread"].includes(notice) ? rows.find(row => row.open && row.at !== null) : notice === "check" ? rows.find(row => row.last) : undefined;
  return banner(`${SESSION_NOTICES[notice]}${about ? ` <a href="#line-${about.at}">Go to it</a>` : ""}`, BRIEF.includes(notice));
}

export function sessionsPage(view: SessionsView): Response {
  const { sessions, open, matches, sync } = view;
  // Whatever auto-sync is waiting for comes first, and isn't contradicted by a "Synced".
  const held = sync?.auto && sync.held, notice = view.notice === "synced" && sync?.due ? "retry" : view.notice === "synced" && held ? null : view.notice;
  // The session in Hevy, or due there, then the rest in the order auto-sync will take them.
  const undone = sessions.filter(({ state }) => state !== "done"), current = undone.find(({ state }) => state === "sent" || state === "changed") ?? undone[0];
  const queue = [current, ...undone.filter(item => item !== current)], auto = Boolean(sync?.auto && !held);
  const after = (item: Listed) => auto ? queue[queue.indexOf(item) - 1]?.session.name || (item === current ? "" : "the one before") : null;
  const isOpen = ({ session }: Listed) => session.id === open?.session.id, opened = sessions.find(isOpen), others = sessions.filter(item => !isOpen(item));
  // The offer comes right after a first real send. Before that, it would only be in the way.
  const syncFirst = sync && (sync.auto || current?.state === "sent");
  return page("Your next gym session – Workout Planner", `<h1>Your next gym session</h1>
${syncFirst && (held || !sync.auto) ? syncSection(sync) : ""}
${open && opened ? editorSection(open, "/sessions", `<input type="hidden" name="event" value="${escape(open.session.id)}">`, after(opened)) : ""}
${others.map(item => sessionLine(item, matches, after(item))).join("\n")}
${sessions.length ? "" : `<p>There are no gym sessions on your intervals.icu calendar for the next two weeks. Add one with the type Weight Training, with each exercise on its own line, such as “- Squat 60 kg 3×5”.</p>
<p><a class="button" href="https://intervals.icu">Open intervals.icu</a></p>${TRY_BUTTON("quiet")}`}
${sync && !(syncFirst && (held || !sync.auto)) && sessions.length ? syncSection(sync) : ""}
<p><a href="/plan-with-ai">Plan with an AI assistant</a></p>`, 200, SETTINGS, sessionNotice(notice, open?.rows));
}

const HELD: Record<Held, string> = {
  match: "Your next session has an exercise to check first. See below.",
  problem: "Your next session has a line that couldn't be read. Fix it below, or send it as it is.",
  surprise: "Your next session has a number far from your last workout. Check it below before it goes to Hevy.",
  edited: "You've changed the routine in Hevy, so auto-sync has left it alone until your next session.",
  deleted: "The routine is no longer in Hevy. Send a session to make a new one.",
  access: "One of your connections has ended. <a href=\"/settings\">Open settings</a> to connect it again.",
  failed: "Hevy or intervals.icu kept failing, so auto-sync stopped trying. Sync now to try again.",
};

function syncSection({ auto, syncedAt, held, due }: SyncState): string {
  const form = (action: string, label: string, on?: string, kind = "quiet") => `<form method="post" action="${action}" data-live>${on === undefined ? "" : `<input type="hidden" name="on" value="${on}">`}<button class="${kind}">${label}</button></form>`;
  if (!auto) return `<section class="split"><h2>Auto-sync</h2><div>
<p>Turn this on and your next gym session goes to Hevy by itself: when you change your calendar, log a workout, or a new day starts. It waits for you if it isn't sure what an exercise is, a line can't be read or a number looks wrong.</p>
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

/** Which Hevy exercise each name in the person's plans means. They change one from a session, where they can see what it does. */
function rememberedExercises(matches: Matches): string {
  const all = [...matches.values()], twice = (key: string) => all.filter(match => match.key === key).length > 1;
  return `<section class="split"><h2>Exercises it remembers</h2><div>
<p>The names in your plans, and the Hevy exercise each one uses. There's nothing to do here. To change one, tap “Change” next to it in a session, or swap the exercise in the routine in Hevy.</p>
<details><summary>Show ${all.length === 1 ? "1 exercise" : `${all.length} exercises`}</summary><ul class="saved">${all.map(({ key, kind, title }) => `<li><span>“${escape(key)}”${twice(key) ? ` ${KIND_HINT[kind]}` : ""} is <b>${escape(title)}</b></span>
<form method="post" action="/matches/forget" data-live><input type="hidden" name="key" value="${escape(key)}"><input type="hidden" name="kind" value="${kind}"><button class="quiet" aria-label="Forget ${escape(key)}">Forget</button></form></li>`).join("")}</ul>
<p>If you forget one, it's worked out again the next time it's in a session. You're only asked if it isn't clear.</p></details></div></section>`;
}

/** `after` is what auto-sync sends before this one: empty when this is next, null when auto-sync isn't going to send it. */
function whereItIs(state: SessionState, after: string | null): string {
  if (state === "sent") return `<strong>In Hevy, ready to start.</strong> Look for this name and date in Hevy's Workout tab.`;
  if (state === "changed") return "<strong>Changed since it went to Hevy.</strong>";
  return after === null ? "Not in Hevy yet." : after ? `Goes to Hevy after ${escape(after)}.` : "Goes to Hevy at the next sync.";
}

/** One of the other sessions, small enough to scan. */
function sessionLine({ session, plan, state, toCheck }: Listed, matches: Matches, after: string | null): string {
  const name = escape(session.name || "Gym session"), date = `<h2>${day(session.date, true)}</h2>`;
  if (state === "done") return `<section class="split session">${date}<p><strong>${name}</strong> is done</p></section>`;
  const link = `/sessions?event=${encodeURIComponent(session.id)}`;
  return `<section class="split session">${date}<div><h3><a href="${link}">${name}</a></h3>
<p>${plan.exercises.length ? plan.exercises.map(exercise => escape(matchFor(exercise, matches)?.title ?? exercise.name)).join(", ") : "No exercises found"}</p>
<p>${whereItIs(state, toCheck && after !== null ? null : after)}${toCheck ? ` ${toCheck === 1 ? "1 thing" : `${toCheck} things`} to check first.` : ""}</p>
${toCheck ? `<p><a class="button quiet" href="${link}" aria-label="Check ${name} now">Check it now</a></p>` : ""}</div></section>`;
}

/**
 * The session as it will be in Hevy. Every line can be changed where it stands, and one tap sends it.
 * All of it is one form: whatever is saved or sent, nothing typed elsewhere on the page is lost.
 */
function editorSection(view: EditorView, action: string, carried: string, after: string | null): string {
  const { session, plan, rows, assumed, adding, hash, routine, state, seen, replaces, update, changedInHevy, handOver, warned } = view, typed = Boolean(session.typed);
  const notes = plan.notes.filter(note => !plan.problems.some(({ line }) => line === note));
  const queued = after && state !== "sent" && state !== "changed", send = state !== "sent" && plan.exercises.length > 0;
  const where = queued ? "" : replaces === null ? handOver ? "" : "This makes a new routine in a Hevy folder called “Up next”."
    : update ? "" : `This replaces “${escape(replaces)}” in the routine this app fills. Workouts you've already logged aren't affected.`;
  const usual = usualRest(plan);
  return `<section class="split session"><h2>${typed ? "In Hevy" : day(session.date, true)}</h2><form method="post" action="${action}${typed ? "#result" : ""}" data-live>${carried}
${seen ? `<input type="hidden" name="seen" value="${seen}">` : ""}<input type="hidden" name="hash" value="${hash ?? ""}"><button name="do" value="save" hidden>Save</button>
<h3>${escape(typed ? sessionTitle(session) : session.name || "Gym session")}</h3>
${typed ? "" : `<p>${whereItIs(state, after)}</p>`}
${session.original === undefined || typed ? "" : `<p>You changed this here. Your calendar still has the original, and takes over again if you edit it there. <button class="link inline" name="do" value="reset">Use the calendar version</button></p>`}
${session.replaced ? `<p>Your calendar changed after you edited this session here, so this is now the calendar's version. <button class="link inline" name="do" value="seen">OK</button></p>` : ""}
${assumed.length ? "<p>Check that each name below is the exercise you meant. You only do this once per name.</p>" : ""}
<ul class="rows">${rows.map(row => rowItem(row, typed, usual)).join("\n")}
<li id="add">${addExercise(adding, plan.exercises[0]?.unit ?? "kg", !rows.length, typed)}</li></ul>
${restLine(plan)}
${notes.length ? `<div class="soft"><strong>Notes from your plan</strong><p>${notes.map(escape).join("<br>")}</p></div>` : ""}
${send ? `${changedInHevy ? "<p><strong>You've changed this routine in Hevy</strong> since it was last sent. Sending replaces your changes.</p>" : ""}
${handOver ? `<p>Everything in the routine you choose is <strong>replaced for good</strong>, now and each time you send a session. Pick one you don't need.</p>
<fieldset><label for="routine">Routine to replace</label><select id="routine" name="routine"><option value="">Choose one</option>${handOver.map(({ id, title }) => `<option value="${escape(id)}">${escape(title)}</option>`).join("")}</select></fieldset>` : ""}
${where ? `<p>${where}</p>` : ""}
<p class="row${changedInHevy || handOver || assumed.length || !routine ? "" : " stick"}">${queued && (assumed.length || !routine || warned) ? `<button name="do" value="confirm" data-busy="Saving…">These are right</button>` : ""}<button name="do" value="send" data-busy="Sending…"${queued ? ` class="quiet"` : ""}>${queued ? "Send this one now" : handOver ? "Replace it and send" : update ? "Update in Hevy" : "Send to Hevy"}</button></p>` : ""}
</form></section>`;
}

/** Said once under the list. An exercise only mentions its rest when it's different. */
function usualRest({ exercises }: Plan): number {
  const count = new Map<number, number>([[DEFAULT_REST, 0]]);
  for (const { restSeconds } of exercises) count.set(restSeconds ?? DEFAULT_REST, (count.get(restSeconds ?? DEFAULT_REST) ?? 0) + 1);
  return [...count].sort(([, a], [, b]) => b - a)[0]?.[0] ?? DEFAULT_REST;
}
const restLine = (plan: Plan) => plan.exercises.length ? `<p class="soft">${minutes(usualRest(plan))} rest between sets${plan.exercises.some(({ restSeconds }) => (restSeconds ?? DEFAULT_REST) !== usualRest(plan)) ? ", unless it says otherwise" : ""}.</p>` : "";

/** What's on the bar and how often, then everything that matters less. "Per leg" belongs with the reps. */
function lift(name: string, { sets, unit, notes, restSeconds }: PlannedExercise, usual: number): string {
  const side = /^(?:\/|per |each |a )?\s?(leg|side|arm|hand)\b(?:, |$)|^(?:each|e\/s)(?:, |$)/i.exec(notes), rest = notes.slice(side?.[0].length ?? 0);
  const groups: { count: number; reps: string; weight: string }[] = [];
  for (const set of sets.filter(({ type }) => type === "normal")) {
    const reps = amount(set), weight = set.weightKg === null ? "" : `${inUnit(set.weightKg, unit)} ${unit}`, last = groups.at(-1);
    if (last?.reps === reps && last.weight === weight) last.count++; else groups.push({ count: 1, reps, weight });
  }
  const warmup = sets.filter(({ type }) => type === "warmup").map((set, i) => `${inUnit(set.weightKg!, unit)}${i ? "" : ` ${unit}`} × ${set.reps}`).join(", ");
  return `${name && `<b>${escape(name)}</b>`}${groups.map(({ count, reps, weight }) => `<span class="work"><span>${count} × ${reps}${side ? ` <small>per ${side[1]?.toLowerCase() ?? "side"}</small>` : ""}</span> <span>${weight}</span></span>`).join("")}
${[warmup && `Warm-up ${warmup}`, (restSeconds ?? DEFAULT_REST) !== usual && `${minutes(restSeconds ?? DEFAULT_REST)} rest`, escape(rest)].filter(Boolean).map(line => `<span class="soft">${line}</span>`).join("")}`;
}

type Box = { id: string; label: string; value: string; refusal?: Refusal | null; more?: string; after?: string };
/** A label and a text box. A box that's wrong says so itself, and its reason follows it. */
function box({ id, label, value, refusal, more = "", after = "" }: Box): string {
  const wrong = refusal && id.startsWith(`${refusal.field}-`);
  return `<div><label for="${id}">${label}</label><input id="${id}" name="${id}" value="${escape(value)}" maxlength="400" autocomplete="off" autocapitalize="off" spellcheck="false" ${wrong ? `aria-invalid="true" aria-describedby="${id}-wrong" ` : ""}${more}>${after}</div>`;
}
/** The reason a box was refused, if it's one of these. */
const reason = (at: number | "new", refusal: Refusal | null, ...fields: Refusal["field"][]) => refusal && fields.includes(refusal.field) ? `<p class="wrong" id="${refusal.field}-${at}-wrong">${escape(refusal.reason)}</p>` : "";
/** Suggests from the person's Hevy list while they type. Without scripts, whatever is typed is looked up when they save. */
const search = (field: Box, kind: Kind | "", placeholder: string) => box({
  ...field, more: `placeholder="${placeholder}" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${field.id}-list" data-exercises="${kind}"`,
  after: `<ul id="${field.id}-list" role="listbox" aria-label="Hevy exercises" hidden></ul>`,
});

function boxes(at: number | "new", { weight, sets, reps, warmup, rest, notes }: Fields, unit: "kg" | "lb", refusal: Refusal | null): string {
  const one = (field: keyof Fields, label: string, value: string, more?: string) => box({ id: `${field}-${at}`, label, value, refusal, more });
  return `<div class="boxes">${one("weight", `Weight (${unit})`, weight, `inputmode="decimal"`)}${one("sets", "Sets", sets, `inputmode="numeric"`)}${one("reps", "Reps", reps)}</div>${reason(at, refusal, "weight", "sets", "reps")}
<details${reason(at, refusal, "warmup", "rest", "notes") && " open"}><summary>Warm-up, rest and notes</summary>
${one("warmup", `Warm-up (${unit} × reps)`, warmup, `placeholder="40x10, 70x5"`)}${reason(at, refusal, "warmup")}${one("rest", "Rest (minutes)", rest, `inputmode="decimal" placeholder="${DEFAULT_REST / 60}"`)}${reason(at, refusal, "rest")}${one("notes", "Notes", notes)}${reason(at, refusal, "notes")}</details>`;
}

const saveButton = (label = "Save") => `<button name="do" value="save" data-busy="Saving…">${label}</button>`;
const removeButton = (at: number, label: string) => `<button class="quiet" name="remove" value="${at}" data-busy="Removing…">${label}</button>`;

function rowItem({ at, line, exercise, problem, match, last, options, fields, refusal }: Row, typed: boolean, usual: number): string {
  const asText = `<div><label for="line-${at}-text">In your plan</label><input id="line-${at}-text" name="line-${at}" value="${escape(line)}" maxlength="400" autocomplete="off" spellcheck="false"></div>`;
  if (at === null) return `<li><p><strong>Not included:</strong> “${escape(line)}” ${escape(problem!)}</p></li>`;
  if (!exercise) return `<li id="line-${at}"><fieldset><legend>This line isn't included yet</legend><div class="panel"><p>${escape(problem!)}</p>${asText}<p class="row">${saveButton()}${removeButton(at, "Leave it out")}</p></div></fieldset></li>`;
  const pick = options.length ? `<div><label for="pick-${at}">Exercise in Hevy</label><select id="pick-${at}" name="pick-${at}"><option value="">Choose one</option>${options.map(({ id, title }) => `<option value="${escape(id)}">${escape(title)}</option>`).join("")}</select></div>` : "";
  const find = search({ id: `other-${at}`, label: options.length ? "Or search for it" : match ? "Use a different exercise" : "Find it in Hevy", value: refusal?.search && !options.length ? refusal.search : "", refusal }, kindOf(exercise), "Search your Hevy exercises") + reason(at, refusal, "other");
  if (!match) return `<li id="line-${at}"><fieldset><legend>What is “${escape(exercise.name)}” in Hevy?</legend><div class="panel"><p class="lift-what">${lift("", exercise, usual)}</p>${pick}${find}
<p class="row">${saveButton()}${removeButton(at, "Leave it out")}</p></div></fieldset></li>`;
  return `<li id="line-${at}"><details class="lift"${refusal ? " open" : ""}><summary>${lift(match.title, exercise, usual)}${last ? `<strong class="wrong">You did ${escape(last)} last time. Is this right?</strong>` : ""}<span class="toggle"><span>Change</span><span>Close</span></span></summary>
<div class="panel">${fields ? boxes(at, fields, exercise.unit, refusal) : reason(at, refusal, "name") + asText}
${pick}${find}<p class="hint">Used every time your plan says “${escape(exercise.name)}”.</p>
<p class="row">${saveButton()}${removeButton(at, "Remove")}</p>${typed ? "" : `<p class="hint">Only changes Hevy, not your calendar.</p>`}</div></details></li>`;
}

function addExercise(refusal: Refusal | null, unit: "kg" | "lb", open: boolean, typed: boolean): string {
  const fields = refusal?.fields ?? { name: "", weight: "", sets: "", reps: "", warmup: "", rest: "", notes: "" };
  return `<details class="lift add"${refusal || open ? " open" : ""}><summary>Add an exercise</summary><div class="panel">
${search({ id: "name-new", label: "Exercise", value: fields.name, refusal }, "", "Face pull")}${reason("new", refusal, "name")}${boxes("new", fields, unit, refusal)}
<p class="hint">Reps can be 8–10, max or 45 s.</p><p class="row">${saveButton("Add")}</p>${typed ? "" : `<p class="hint">Only added in Hevy, not to your calendar.</p>`}</div></details>`;
}

const problemList = ({ problems }: Plan, fix: string) => problems.length ? `<p><strong>Not included until you ${fix}:</strong></p><ul>${problems.map(({ line, reason }) => `<li>“${escape(line)}” ${escape(reason)}</li>`).join("")}</ul>` : "";

const minutes = (seconds: number) => seconds % 60 === 0 ? `${seconds / 60} min` : seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;

const exerciseList = (plan: Plan, matches: Matches) => plan.exercises.length ? `<ul class="rows">${plan.exercises.map(exercise => `<li class="lift-what">${lift(matchFor(exercise, matches)?.title ?? exercise.name, exercise, usualRest(plan))}</li>`).join("")}</ul>${restLine(plan)}` : "";

export function demoPage(env: Env, user: User | null, { days, text, session, plan, matches, toAsk, done, unit }: Demo): Response {
  const when = (date: string) => day(date, true), next = days[2];
  const state = (i: number, gym: boolean) => !gym ? "" : i === 0 ? (done ? "Done" : "In Hevy now") : done ? "In Hevy now" : "Next";
  return page("Demo – Workout Planner", `<h1>See how it works</h1>
<p class="lead">A made-up week, with no account needed. Nothing you type is saved.</p>
<section class="split"><h2>1. You plan your week in intervals.icu</h2><div>
<ul class="week">${days.map(({ date, name, gym }, i) => `<li><span>${when(date)}</span> ${gym ? `<b>${name}</b>` : name}${gym ? ` <span>${state(i, gym)}</span>` : ""}</li>`).join("")}</ul>
${done ? "" : `<form method="post" action="/demo#result">
<label for="text">Strength A, as you'd write it on your calendar</label>
<textarea id="text" name="text" rows="8" maxlength="5000" spellcheck="false">${escape(text)}</textarea>
<p>Change a weight, add an exercise, or delete a “${unit}” to see what happens.</p>
<button class="quiet">Read my changes</button></form>`}</div></section>
<section class="split" id="result"><h2>2. It's ready in Hevy</h2><div>
<h3>${escape(sessionTitle(session))}</h3>
${plan.exercises.length ? exerciseList(plan, matches) : "<p>There are no exercises here yet. Try “- Squat 60 kg 3×5”.</p>"}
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

export function tryPage(notice: string | null, view: EditorView): Response {
  const text = escape(view.session.description);
  return page("Try an example session – Workout Planner", `<h1>Try an example session</h1>
<p class="lead">This is how a gym session looks on an intervals.icu calendar. Send it to Hevy as it is, or change it first.</p>
<section class="split"><h2>The plan</h2><form method="post" action="/try#result" data-live>
<label for="text">One exercise per line, starting with a dash</label>
<textarea id="text" name="text" rows="9" maxlength="5000" spellcheck="false">${text}</textarea>
<button class="quiet">Read my changes</button></form></section>
<div id="result">${editorSection(view, "/try", `<input type="hidden" name="text" value="${text}">`, null)}</div>`, 200, SETTINGS, sessionNotice(notice, view.rows));
}

export const trySentPage = (env: Env, user: User, date: string) => page("Sent to Hevy – Workout Planner", `<h1>It's in Hevy</h1>
<p class="lead">Open the Workout tab in Hevy and look for “Example session – ${date}”.</p>
${user.connected.includes("intervals") ? `<p><a class="button" href="/sessions">See your gym sessions</a></p>`
    : isReady(env, "intervals") ? `<p>With intervals.icu connected, the sessions on your calendar arrive like this one. The next one takes this routine's place, so your list stays tidy.</p>
<p><a class="button" href="/auth/intervals">Connect intervals.icu</a></p>` : ""}
<p><a href="/try">Change the example and send it again</a></p>`, 200, SETTINGS);

/** "3", "8–10", "45 s", "2 min" or "max" */
const amount = (set: PlannedSet) => set.seconds ? (set.seconds % 60 ? `${set.seconds} s` : `${set.seconds / 60} min`) : set.repRange ? `${set.repRange.start}–${set.repRange.end}` : String(set.reps ?? "max");

/** The short version comes first. What's stored is kept apart from what's only read, and each row says when it's deleted. */
export function privacyPage(env: Env): Response {
  const email = env.CONTACT_EMAIL && escape(env.CONTACT_EMAIL);
  const contact = email ? `email <a href="mailto:${email}">${email}</a>` : `<a href="${REPO}/issues">open an issue on GitHub</a> (it's public, so leave out anything private)`;
  const stored = [
    ["Your Hevy and intervals.icu IDs, and the access keys (tokens) they give the app", "To read your plan and fill your routine", "until you disconnect or delete your account"],
    ["The exercise names in your plans, and the Hevy exercise each one means", "So each name only has to be settled once", "until you forget one or delete your account"],
    ["Which routine the app fills, which session is in it, and a short code (hash) for spotting changes", "To update the right routine, and to notice if you've changed it", "until you delete your account"],
    ["The text of a session you change here", "To send your version to Hevy", "for 30 days after the session"],
    ["The ID and date of each planned session you've done, or whose numbers you've said are right, with a short code (hash) for those numbers", "To move on to the next one, and not to ask twice", "for 30 days after the session"],
    ["Whether auto-sync is on, when it last ran, if it's waiting for you, and your time zone", "To sync the way you chose, when your day starts", "until you delete your account"],
    ["A record that you're signed in", "So you don't have to sign in each time", "for up to 30 days, or until you sign out"],
    ["When you joined and when you last used the app", "To delete accounts no one uses", "until you delete your account"],
  ];
  const section = (title: string, content: string) => `<section class="split"><h2>${title}</h2><div>${content}</div></section>`;
  const points = (items: string[]) => `<ul>${items.map(item => `<li>${item}</li>`).join("")}</ul>`;
  return page("Privacy notice – Workout Planner", `<h1>Privacy notice</h1>
<p>Workout Planner is run by Dan Wong, an individual developer in the UK. To get in touch, ${contact}.</p>
<p class="soft">Last updated 29 December 2026</p>
${section("In short", points([
    "The app uses your data to put your next planned gym session in Hevy. It also counts how often each part of the app is used, without saying who by.",
    "It can't change your calendar. In Hevy it only changes the routine it made or you gave it, and only when you send a session or have auto-sync on.",
    "Your workout history is read, never stored.",
    "Nothing the app holds is sold, used for advertising or profiling, used to train AI, or sent to an AI service.",
    "You can delete your account in <a href=\"/settings\">Settings</a>. Everything stored here goes straight away.",
  ]))}
${section("What's stored", `<table><thead><tr><th scope="col">What</th><th scope="col">Why</th><th scope="col">Kept</th></tr></thead><tbody>
${stored.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join("")}</tr>`).join("\n")}
</tbody></table>
<p>This comes from you, and from Hevy and intervals.icu once you connect them. Your time zone is Cloudflare's estimate from your internet connection.</p>
<p>Access keys are encrypted and never reach your browser. All traffic uses HTTPS.</p>`)}
${section("Read, but not stored", points([
    "Your intervals.icu calendar for the next two weeks. The app uses the name, date, duration and description of gym sessions, and ignores the rest. If a session mentions an injury or your health, that's copied to Hevy with the rest of the text.",
    "Your last 10 workouts, your exercise list and the routine the app fills, all in Hevy. They're used to match names, to notice what you've changed and to see which sessions you've done.",
    "Anything you type into the demo or the example session.",
    "The country you're visiting from, to choose kg or lb.",
    "The kind of browser you're using, to leave search engines and other bots out of the counts.",
    "Your internet (IP) address. Cloudflare counts requests from it for a minute, to slow down anyone sending far too many.",
    "Your name, and your Hevy username and picture, which arrive when you connect. The app doesn't use them.",
  ]))}
${section("Counting use", "<p>The app counts things like visits to the home page, sessions sent and sends that failed, to see what's working. Each count holds only what happened and when. It has no name, ID or internet address, and nothing from your plan or from Hevy, so it stays if you delete your account. There's no tracking script or cookie. Cloudflare keeps the counts for three months.</p>")}
${section("Never collected", "<p>Your passwords, payment details and completed rides, or wellness data such as weight, sleep and heart rate.</p>")}
${section("If you send feedback", "<p>Your email address and what you write are used to reply and to fix what's wrong. They're kept in a Google inbox, not in the app, and deleted when they're no longer needed or when you ask.</p>")}
${section("When you leave", points([
    "<b>In Settings here</b>, disconnecting intervals.icu deletes its ID and access key straight away. Deleting your account deletes everything stored about you. Routines already in Hevy stay there.",
    "<b>In Hevy's own settings</b>, ending access means the Hevy access keys are deleted as soon as Hevy turns the app away. The rest goes 30 days after your last visit, unless you connect again.",
    "<b>After 12 months</b> without use, your account is deleted.",
    "Cloudflare may keep database backups for up to 30 days and error logs for up to 7 days before they expire.",
  ]))}
${section("Who else is involved", points([
    "<b>Cloudflare</b> hosts the app and its database, and may process data outside the UK. Its <a href=\"https://www.cloudflare.com/cloudflare-customer-dpa/\">data processing terms</a> protect data sent abroad with the UK's own transfer terms and the UK-US data bridge.",
    "<b>Google</b> hosts the feedback inbox, and may also keep emails outside the UK.",
    "<b>Hevy</b> and <b>intervals.icu</b>, which you connect yourself, have their own privacy policies.",
    "No one else receives your data.",
  ]))}
${section("Cookies", "<p>One keeps you signed in for up to 30 days. Another protects each sign-in and lasts up to 10 minutes. There are no tracking cookies.</p>")}
${section("Legal basis", `${points([
    "<b>Once you've signed in,</b> it uses your data because that's needed to provide the service you've asked for (UK GDPR Article 6(1)(b), contract).",
    "<b>For the demo, for feedback, to count use and to slow down floods of requests,</b> it relies on legitimate interests: letting people try the app, replying to them, seeing what's working and keeping it running (Article 6(1)(f)).",
  ])}<p>You don't have to share any of this, but the app can't fill your routine without it.</p>`)}
${section("Your rights", `<p>You can ask to see, correct or delete your data, to limit how it's used, or to have a copy to take elsewhere. To make a request, ${contact}.</p>
<p><b>You have the right to object</b> to anything done for legitimate interests, at any time and in the same way.</p>`)}
${section("Complaints", `<p>If you're unhappy with how your data has been handled, ${contact}. You'll hear within 30 days that it's been received, and get an answer as soon as possible after that.</p>
<p>You can also complain to the Information Commissioner's Office, at <a href="https://ico.org.uk">ico.org.uk</a> or on 0303 123 1113.</p>`)}
${section("Age and changes", "<p>The app isn't meant for anyone under 16. If this notice changes, so does the date at the top.</p>")}`);
}
