// What this app did, as counts that don't say who for. Only a word from this list is ever passed on: never an ID, an address, or anything
// from a plan or from Hevy, whose developer terms (6d) rule out statistics made from users' data. They go to Cloudflare's Analytics Engine,
// not the database, so a flood of visits can't use up the writes that syncing needs.

export type Counted =
  | "home" | "demo" | "demo_sent" // Visits, and demos taken all the way.
  | "hevy_start" | "joined" | "returned" | "calendar_done" // Connecting. Many starts and few finishes would mean people are getting stuck.
  | "example_sent" | "sent" | "send_failed" // By hand.
  | "auto_on" | "auto_off" | "auto_sent" | "auto_failed"
  | "left";

/** Never holds up a reply or breaks one: a missed count doesn't matter. */
export function count(env: Env, what: Counted): void {
  try { env.COUNTS?.writeDataPoint({ indexes: [what], blobs: [what] }); } catch {}
}

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|node|http/i;

/** For links anyone can open. Search engines, link previews and pages a browser loads just in case aren't people visiting. */
export function countVisit(env: Env, request: Request, what: "home" | "demo" | "hevy_start"): void {
  const agent = request.headers.get("User-Agent");
  if (request.method === "GET" && agent && !BOT.test(agent) && !request.headers.has("Sec-Purpose")) count(env, what);
}
