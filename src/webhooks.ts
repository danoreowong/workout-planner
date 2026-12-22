import { sameSecret } from "./crypto";
import { list, type Page } from "./sources";
import { markDue, syncIfDue } from "./sync";

// Both services want a quick answer, so these only check the message, mark who is due and reply. The work happens after.
// Messages are never trusted for content: the calendar and workouts are read again from the service itself.

const MAX_BODY = 1024 * 1024, encoder = new TextEncoder();
const answer = (status: number) => new Response(null, { status });

export async function webhook(request: Request, env: Env, ctx: ExecutionContext, from: "hevy" | "intervals"): Promise<Response> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY) return answer(413);
  const body = await request.text();
  if (body.length > MAX_BODY) return answer(413);
  const due = from === "hevy" ? await fromHevy(env, request, body) : await fromIntervals(env, body);
  if (!due) return answer(401);
  for (const userId of due.slice(0, 2)) ctx.waitUntil(syncIfDue(env, userId)); // Anyone beyond that is picked up within minutes.
  return answer(200);
}

/** Hevy signs the raw body with the app's client secret. */
async function fromHevy(env: Env, request: Request, body: string): Promise<string[] | null> {
  const signature = request.headers.get("Hevy-Signature")?.match(/^sha256=([0-9a-f]{64})$/i)?.[1];
  if (!signature || !env.HEVY_CLIENT_SECRET) return null;
  const key = await crypto.subtle.importKey("raw", encoder.encode(env.HEVY_CLIENT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify("HMAC", key, Uint8Array.from(signature.match(/../g)!, h => parseInt(h, 16)), encoder.encode(body))) return null;
  const { type, userId } = parse(body);
  return type === "workout.created" && typeof userId === "string" ? markDue(env, "users.hevy_user_id", [userId]) : [];
}

/** intervals.icu puts the app's webhook secret in the body. */
async function fromIntervals(env: Env, body: string): Promise<string[] | null> {
  const { secret, events } = parse(body);
  if (typeof secret !== "string" || !env.INTERVALS_WEBHOOK_SECRET || !await sameSecret(secret, env.INTERVALS_WEBHOOK_SECRET)) return null;
  const athletes = list(events).filter(event => event.type === "CALENDAR_UPDATED" && aboutGym(event)).map(event => String(event.athlete_id));
  return markDue(env, "connections.external_id", [...new Set(athletes)].slice(0, 100));
}

// Rides change far more often than gym sessions, so those are skipped. Anything without a type counts, as it could be either.
const aboutGym = (event: Page) => {
  const changed = [...list(event.events), ...list(event.deleted_events)];
  return !changed.length || changed.some(({ type }) => typeof type !== "string" || type === "WeightTraining");
};

function parse(body: string): Page {
  try { const data: unknown = JSON.parse(body); if (data && typeof data === "object") return data as Page; } catch {}
  return {};
}
