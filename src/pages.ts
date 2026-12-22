import { isReady } from "./providers";
import type { User } from "./store";

const REPO = "https://github.com/danoreowong/workout-planner";
const NOTICES = {
  signed_in: "You're signed in with Hevy.",
  signed_out: "You're signed out.",
  intervals_connected: "intervals.icu is connected.",
  intervals_disconnected: "intervals.icu is disconnected and its access has been deleted here.",
  deleted: "Your account and all its data here have been deleted. Your Hevy routines are untouched.",
  sign_in_first: "Sign in with Hevy first.",
  cancelled: "You cancelled, so nothing was connected.",
  expired: "That sign-in took too long or was opened in another browser. Please try again.",
  failed: "The sign-in didn't go through. Please try again.",
} as const;
export type Notice = keyof typeof NOTICES;

const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function page(title: string, main: string, status = 200): Response {
  return new Response(`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="Keeps your next planned gym session from intervals.icu ready to start in Hevy.">
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%2316181d'/%3E%3Crect x='7' y='6' width='6' height='20' rx='2' fill='%23d23b30'/%3E%3Crect x='15' y='9' width='5' height='14' rx='2' fill='%23efc12f'/%3E%3Crect x='22' y='14.5' width='5' height='3' rx='1' fill='%23c9ced6'/%3E%3C/svg%3E">
</head>
<body>
<header><a class="brand" href="/">Workout Planner</a></header>
<main>
${main}
</main>
<footer>
<p>Workout Planner is an independent companion app. It isn't made or endorsed by Hevy or intervals.icu.</p>
<p><a href="/privacy">Privacy</a> <a href="${REPO}">Source code</a></p>
</footer>
</body>
</html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

const button = (action: string, label: string, kind = "") => `<form method="post" action="${action}"><button class="${kind}">${label}</button></form>`;

export function homePage(env: Env, user: User | null, notice: string | null): Response {
  const message = notice && Object.hasOwn(NOTICES, notice) ? `<p class="notice" role="status">${NOTICES[notice as Notice]}</p>` : "";
  return page("Workout Planner", message + (user ? account(env, user) : welcome(env)));
}

function welcome(env: Env): string {
  return `<section class="hero">
<h1>Your next gym session, ready to start in Hevy</h1>
<p class="lead">Plan your gym sessions in intervals.icu, next to your rides and runs. Workout Planner turns the next one into a Hevy routine, and refills it when you're done.</p>
${isReady(env, "hevy")
    ? `<p><a class="button" href="/auth/hevy">Continue with Hevy</a></p>`
    : `<p class="soon">Still being built. Sign-in opens soon.</p>`}
</section>
${example()}
<section class="points">
<div><h2>You approve what's sent</h2><p>See each session before it goes to Hevy, or turn on auto-sync once you trust it.</p></div>
<div><h2>Your routines stay yours</h2><p>The app only changes routines it made or that you handed over.</p></div>
<div><h2>Plans change</h2><p>Move, edit or miss a session and the routine catches up with your calendar.</p></div>
</section>`;
}

// Plate colours follow the competition standard: 25 kg red, 15 kg yellow, 5 kg white.
function example(): string {
  const bar = (label: string, plates: string[]) => `<span class="bar" role="img" aria-label="${label}">${plates.map(p => `<i class="p${p}"></i>`).join("")}</span>`;
  return `<section class="example" aria-label="Example">
<div class="plan">
<p class="where">Your plan in intervals.icu</p>
<pre>Tue 5 Jan  Lower body

- Squat 100 kg 3×5
- Romanian deadlift 80 kg 3×8–10
- Plank 3×45s</pre>
</div>
<div class="routine">
<p class="where">Up next in Hevy</p>
<p class="session">Lower body <span>Tue 5 Jan</span></p>
<ul>
<li>${bar("25 and 15 kg plates each side", ["25", "15"])}<b>Squat (Barbell)</b><span>3 × 5 at 100 kg</span></li>
<li>${bar("25 and 5 kg plates each side", ["25", "5"])}<b>Romanian Deadlift (Barbell)</b><span>3 × 8–10 at 80 kg</span></li>
<li><span class="bar none"></span><b>Plank</b><span>3 × 45 s</span></li>
</ul>
</div>
</section>`;
}

function account(env: Env, user: User): string {
  const connected = user.connected.includes("intervals");
  const intervals = connected
    ? `<p>The app can read your planned sessions but never change your calendar.</p>${button("/disconnect/intervals", "Disconnect", "quiet")}`
    : isReady(env, "intervals")
      ? `<p>Connect it so the app can read your planned gym sessions. It can't change your calendar.</p><p><a class="button" href="/auth/intervals">Connect intervals.icu</a></p>`
      : `<p>Waiting for intervals.icu to approve this app. You'll be able to connect it here.</p>`;
  return `<h1 class="small">Your connections</h1>
<section class="connections">
<div><h2>Hevy <span class="on">Connected</span></h2><p>To end access from Hevy's side too, open your Hevy profile settings and find “Apps and AI plugins”.</p></div>
<div><h2>intervals.icu ${connected ? `<span class="on">Connected</span>` : `<span class="off">Not connected</span>`}</h2>${intervals}</div>
</section>
${connected ? `<p class="soon">Sending sessions to Hevy is the next part to be built. Nothing is changed in Hevy yet.</p>` : ""}
<section class="leave">
${button("/sign-out", "Sign out", "quiet")}
<details><summary>Delete my account</summary>
<p>This deletes your connections and everything stored about you here, straight away. Your Hevy routines and workouts stay as they are.</p>
${button("/account/delete", "Delete everything", "danger")}</details>
</section>`;
}

export const messagePage = (title: string, message: string, status: number) =>
  page(title, `<h1 class="small">${escape(title)}</h1><p>${escape(message)}</p><p><a href="/">Back to the home page</a></p>`, status);

export function privacyPage(env: Env): Response {
  const email = env.CONTACT_EMAIL && escape(env.CONTACT_EMAIL);
  const contact = email ? `<a href="mailto:${email}">${email}</a>` : `<a href="${REPO}/issues">open an issue on GitHub</a> (it's public, so leave out anything private)`;
  const rows = [
    ["Hevy user ID and unit preference (kg or lb)", "Hevy", "To identify your account and show weights in your units"],
    ["Hevy access and refresh tokens", "Hevy", "To create and update routines for you"],
    ["intervals.icu athlete ID and access token", "intervals.icu", "To read your planned gym sessions and get notified when they change"],
    ["Planned gym sessions for the next 14 days: name, date, duration, description", "intervals.icu", "To fill your “Up next” routines. The app stores each session's ID and date and a fingerprint (hash) of its description, not the text"],
    ["Workouts you have logged, and Hevy's exercise list", "Hevy", "To match exercise names in your plan, and to see when a planned session has been done. Workout history is read, not stored"],
    ["Exercise matches you confirm", "You", "So you only confirm each name once"],
    ["IDs of the “Up next” folder and the routines the app fills", "Hevy", "To update the right routine and never touch any others"],
    ["Sync settings, such as auto-sync, number of sessions and time zone", "You", "To sync the way you chose"],
  ];
  return page("Privacy notice – Workout Planner", `<article>
<h1 class="small">Privacy notice</h1>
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
