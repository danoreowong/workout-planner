import type { Matches } from "./match";
import { AccessEnded, type Provider } from "./providers";
import { SLOT_COLUMNS, toSlot, type Slot, type SlotRow } from "./send";
import { currentToken, toEdits, toMatches, type EditRow, type Edits, type MatchRow, type TokenRow } from "./store";
import { toSync, type SyncRow, type SyncState } from "./sync";

/** What's stored for one person that a page or a sync needs. */
export type Account = { matches: Matches; slot: Slot | null; sync: SyncState; edits: Edits; done: Set<string>; checked: ReadonlyMap<string, string>; token(provider: Provider): Promise<string> };

/** Read in one trip: asking for each part separately made pages wait, and took a fifth of their processing time. */
export async function readAccount(env: Env, userId: string): Promise<Account> {
  const rows = await env.DB.batch([
    "SELECT provider, access_token, refresh_token, expires_at, refreshing_until FROM connections WHERE user_id = ?",
    "SELECT name_key, kind, template_id, title FROM matches WHERE user_id = ? ORDER BY name_key, kind",
    `SELECT ${SLOT_COLUMNS} FROM slots WHERE user_id = ? AND position = 1`,
    "SELECT auto, synced_at, held, due_at, time_zone FROM sync WHERE user_id = ?",
    "SELECT event_id, source_hash, text FROM edits WHERE user_id = ?",
    "SELECT event_id FROM done WHERE user_id = ?",
    "SELECT event_id, hash FROM checked WHERE user_id = ?",
  ].map(sql => env.DB.prepare(sql).bind(userId)));
  const [connections, matches, slots, sync, edits, done, checked] = rows.map(({ results }) => results);
  const slot = slots[0] as SlotRow | undefined;
  return {
    matches: toMatches(matches as MatchRow[]), slot: slot ? toSlot(slot) : null, sync: toSync(sync[0] as SyncRow | undefined),
    edits: toEdits(edits as EditRow[]), done: new Set((done as { event_id: string }[]).map(row => row.event_id)),
    checked: new Map((checked as { event_id: string; hash: string }[]).map(row => [row.event_id, row.hash])),
    async token(provider) {
      const row = (connections as (TokenRow & { provider: Provider })[]).find(row => row.provider === provider);
      if (!row) throw new AccessEnded(provider);
      return currentToken(env, userId, provider, row);
    },
  };
}
