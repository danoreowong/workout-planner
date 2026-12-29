# Workout Planner

Keeps your next planned gym session from [intervals.icu](https://intervals.icu) ready to start in [Hevy](https://www.hevyapp.com).

Plan gym sessions on your intervals.icu calendar, next to your rides and runs. Workout Planner turns the next one into a Hevy routine and refills that routine once you've logged it. It writes plans into Hevy; it doesn't copy your Hevy training anywhere else.

An independent companion app, not made or endorsed by Hevy or intervals.icu. Being built for [Hevy Labs](https://www.hevyapp.com/labs/).

## Status

In beta. [Try the demo](https://workout-planner.danoreowong.workers.dev/demo), or [sign in with Hevy](https://workout-planner.danoreowong.workers.dev). To send feedback, use the link at the bottom of any page or [open an issue](https://github.com/danoreowong/workout-planner/issues).

- [x] Home page and privacy notice
- [x] Sign in with Hevy, connect and disconnect intervals.icu, delete your account
- [x] Turn a written session into exercises and sets
- [x] Read planned sessions from the calendar
- [x] Match exercise names to Hevy's
- [x] Preview, approve and send to an "Up next" routine
- [x] Check, fix and send a session on one screen, without touching the calendar
- [x] A demo that needs no account
- [x] Try it with an example session, without an intervals.icu account
- [x] Auto-sync: refill when a session is logged, missed or changed
- [x] Settle exercise names ahead of time, and learn from exercises swapped in Hevy

## How it's built

One Cloudflare Worker and a D1 database, on the free plan, with no runtime dependencies.

| File | What it does |
| --- | --- |
| `src/index.ts` | Routes, cookies, security headers, daily clean-up |
| `src/providers.ts` | Hevy and intervals.icu OAuth |
| `src/send.ts` | Writes a session to Hevy, and only to the one routine it may change |
| `src/editor.ts` | One session on one screen: what's in it, what the person changed, and which exercises to ask about |
| `src/session.ts` | Reads and matches one planned session, for the pages and for auto-sync |
| `src/sync.ts` | Auto-sync: who is due, which session is next, and when to wait for the person |
| `src/learn.ts` | With auto-sync on, settles exercise names by itself and learns from swaps made in Hevy |
| `src/webhooks.ts` | Checks messages from Hevy and intervals.icu and marks who is due |
| `src/store.ts` | Accounts, sessions, connections, matches and Hevy token renewal in D1 |
| `src/count.ts` | Counts what's used, never who by |
| `src/account.ts` | Everything stored for one person, read in one trip |
| `src/plan.ts` | Reads the text of a planned session into exercises and sets |
| `src/sources.ts` | Reads the calendar, Hevy's exercises and recent workouts |
| `src/match.ts` | Works out which Hevy exercise a name means, and when it's clear enough not to ask |
| `src/routine.ts` | Turns those into the routine Hevy takes |
| `src/guide.ts` | Instructions people can give their own AI assistant, so it writes sessions the reader understands |
| `src/crypto.ts` | Token encryption (AES-256-GCM) |
| `src/script.ts` | The one script: saves in place and searches exercises while someone types. Every page works without it |
| `src/pages.ts`, `src/style.ts`, `src/logo.ts`, `src/font.ts` | The pages |
| `src/assets.ts` | Serves the styles, logo and font at addresses that change with their content |
| `migrations/` | Database schema |

## Run it locally

Needs Node 22 or later.

```sh
npm install
cp .dev.vars.example .dev.vars
npm run dev        # http://localhost:8787
npm test           # runs the built Worker with fake Hevy and intervals.icu servers
```

To sign in for real, put your own OAuth app details in `.dev.vars`.

## Deploy

1. Add the Actions secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit, D1 Edit and Account Settings Read) and `CLOUDFLARE_ACCOUNT_ID`.
2. Merge to `main`. The Deploy workflow tests, updates the database, deploys and checks the live site. Changes to Markdown files alone don't trigger it. To deploy by hand: Actions → Deploy → Run workflow.
3. In Cloudflare, open the Worker's Variables and Secrets and add these as secrets. Sign-in stays closed until they're set.

| Secret | Value |
| --- | --- |
| `HEVY_CLIENT_ID`, `HEVY_CLIENT_SECRET` | From [developers.hevy.com/apps](https://developers.hevy.com/apps) |
| `INTERVALS_CLIENT_ID`, `INTERVALS_CLIENT_SECRET` | From intervals.icu, once approved |
| `INTERVALS_WEBHOOK_SECRET` | The webhook secret on your intervals.icu app page. Auto-sync isn't offered until it's set |
| `TOKEN_KEY` | 64 random hex characters, e.g. `openssl rand -hex 32`. Changing it breaks existing connections, so people would have to reconnect |

4. For auto-sync, set the webhook addresses to `/webhooks/hevy` in your Hevy app and `/webhooks/intervals` in your intervals.icu app, with the `CALENDAR_UPDATED` event.

Running your own copy? Change `APP_ORIGIN`, `CONTACT_EMAIL` and the `database_id` in `wrangler.jsonc`.

## See how it's used

What happened, by day, for the last three months. Run it against Cloudflare's [Analytics Engine SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/):

```sql
SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, blob1 AS what, SUM(_sample_interval) AS times
FROM workout_planner GROUP BY day, what ORDER BY day DESC, times DESC
```

`joined` less `left` is roughly how many people have an account. Don't work out totals from the database: it holds what people's Hevy accounts sent, and Hevy's [developer terms](https://developers.hevy.com/terms) (6d) rule out statistics made from that.

## Licence

MIT

The typeface, Familjen Grotesk, is under the SIL Open Font License: see `licenses/familjen-grotesk.txt`.
