# Study Tracker

A personal timer for study sessions. Name what you are studying, start the clock, and watch the hours add up.

- **Next.js** (App Router) front end, animated with Motion
- **Express** API under `/api`, which is the only code that talks to the database
- **PostgreSQL** for storage
- Deploys to **Vercel** as it is

## What it does

- **Dashboard**: total time studied, time studied today, and the number of sessions.
- **Sessions**: type a name, then Start, Pause, Resume and End. The name can be changed while the timer runs.
- **Pomodoro mode** (optional): focus rounds and breaks with lengths you choose, a chime when a phase ends, and a long break after a number of rounds. Only focus time counts as studied.
- **Backgrounds**: five animated presets, or your own picture or video, uploaded from the device or given as a link. A video has a mute button, a volume slider and a dimmer.
- **History**: every session by day, with delete.
- **Progress**:
  - **A day in detail**: pick any date and see when each session started and ended, every pause and break inside it, and the time between sessions, on a timeline and as a list.
  - **Time by session name**: how long you studied under each name over 7 days, 30 days, 12 months or all time, with a chart. Choose a name to see only that name in the chart. Names that differ only in capitals or spacing (`LOCK IN`, `lock in`) count as one.
  - **Streak and calendar**: the current and the longest streak of days studied, and a calendar of the last year with one square per day, brighter the more you studied. Choosing a square opens that day.
- **YouTube player**: paste the link of a playlist or a video and listen while you study. The player floats above the page, can be dragged aside, has buttons for previous, play and pause, next and sound, and keeps playing when hidden. With a database, the playlist is the same on all your devices. See [YouTube player](#youtube-player).
- **It keeps counting**: the timer survives reloads, closed tabs and a sleeping laptop. If a stopwatch ran unobserved for more than 30 minutes, the app asks whether that time should count.
- **Works without a database**: sessions are then kept in the browser. Once a database is connected, they are uploaded and shared by all your devices. Sessions recorded while offline are uploaded when the connection returns.

Keyboard: `Space` starts, pauses and resumes. `Enter` in the name field starts the session. `Esc` closes a panel. In the calendar, the arrow keys move from day to day.

Days, streaks and the calendar follow the clock of the device you are looking at: a session belongs to the day on which it started there.

## Run it

Needs Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. The badge in the header says **On this device** until a database is connected.

## Connect a database

The app reads one setting, `DATABASE_URL`: a PostgreSQL connection string. Any PostgreSQL works (Neon, Supabase, a local server).

### On your computer

1. Copy `.env.example` to `.env.local`.
2. Put your connection string in it:

   ```bash
   DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
   ```

3. Restart `npm run dev`.

`.env.local` is ignored by Git. Keep the connection string out of every file that is committed: it contains the password.

### What happens next

- The tables `study_sessions` and `music_playlist` are created on the first request. There is nothing to migrate by hand. If a table is dropped later, it is created again.
- A table made by an earlier version of the app is brought up to date the same way: the column `breaks` is added the first time the new version talks to the database. Sessions recorded before that keep their times and totals; only where their pauses were is not known.
- The header badge changes to **Synced**. Sessions that were recorded before are uploaded.
- `GET /api/health` answers `{"ok":true,"database":"connected"}`. If the database cannot be reached, it answers `{"ok":false,"database":"unreachable","cause":"…"}`, and the app keeps your sessions on the device until it can.

### Notes on the connection string

- `POSTGRES_URL` is used when `DATABASE_URL` is not set.
- Use your provider's **pooled** endpoint when it offers one (on Neon, the host with `-pooler` in its name).
- `sslmode=require`: the server's certificate is verified first. Only if it cannot be verified (some providers sign with their own authority) does the app continue with an encrypted, unverified connection, and it says so in the server log. `sslmode=verify-full` never falls back.
- Extra parameters that the Node driver does not know, such as Neon's `channel_binding=require`, are accepted and have no effect.

### There is no login

Anyone who knows the address of your deployment can read and change the sessions in the database. For a personal tracker, keep the address to yourself or put the deployment behind your host's access protection.

## Deploy to Vercel

1. Merge this code into `main` on GitHub.
2. On Vercel choose **Add New → Project** and import the repository. Next.js is detected. No build setting needs changing.
3. Before deploying, open **Environment Variables** and add:

   | Name           | Value                             | Environments                           |
   | -------------- | --------------------------------- | -------------------------------------- |
   | `DATABASE_URL` | your PostgreSQL connection string | Production (and Preview, if you want) |

4. Deploy.
5. Open `https://YOUR-APP.vercel.app/api/health`. It should answer `{"ok":true,"database":"connected"}`, and the app's badge should say **Synced**.

If the project already exists, add the variable under **Settings → Environment Variables** and redeploy: a variable only reaches deployments made after it was saved.

Every request to the API goes to the database, so choose the function region closest to it (**Settings → Functions → Function Region**).

## YouTube player

Open it with the playlist button in the header and paste a link. These work:

- a playlist (`youtube.com/playlist?list=…`), or a video opened from a playlist (`watch?v=…&list=…`), which starts at that video
- a single video (`watch?v=…`, `youtu.be/…`, Shorts, live streams), from the second its link names (`t=90`)

The playlist has to be **Public** or **Unlisted**. Watch later and Liked videos belong to your YouTube account and cannot be played on other sites, and neither can a video whose owner has switched embedding off: the player then says so and links to the video on YouTube.

- **Previous**, **Play / Pause**, **Next** and the **sound** button sit beside the player and show what it is doing, also when you use YouTube's own controls inside it. Previous and Next are there for a playlist.
- **Hide** (the arrow) puts the player away and leaves it playing; a light on the header button shows that it is. **Close** (the cross) stops it.
- **The playlist is saved in the database**, one for the whole app, so every device shows the same one. Change it or remove it (the bin in the link field) on one device, and the others follow the next time they sync; a player that is still playing the old one stops then. Chosen while offline, it is saved when the connection is back. Without a database it is kept in the browser.
- **Where you were in it** is kept in the browser of each device, and the app offers to continue there.
- The player is loaded only when you press play. Until then the app shows at most a still picture of the video, fetched from YouTube's image server. Once it plays, the player is YouTube's own, with YouTube's cookies and advertising.
- On phones the browser may ask for one more tap on the player before sound starts, and it stops playing when the browser goes to the background.

## Scripts

| Command             | What it does                                  |
| ------------------- | --------------------------------------------- |
| `npm run dev`       | Development server                            |
| `npm run build`     | Production build                              |
| `npm start`         | Serve the production build                    |
| `npm test`          | All tests                                     |
| `npm run typecheck` | TypeScript                                    |
| `npm run lint`      | ESLint                                        |
| `npm run check`     | Type check, lint and tests, one after another |

## How it is built

```
app/                Next.js pages: layout, the one page, error and not-found screens
components/         The interface: timer, controls, totals, history, progress, settings, backgrounds, YouTube player
lib/timer/          The timer and Pomodoro rules, as pure functions
lib/insights.ts     The statistics, as pure functions: days, streaks, calendar, time by name, chart scales
lib/breaks.ts       The pauses and breaks inside a session
lib/youtube.ts      YouTube links: what a pasted link points to and how it is stored, for browser and server alike
lib/client/         Browser side: the store that keeps data on the device and syncs it, the API client, talking to the YouTube player
lib/types.ts        Types shared by browser and server
server/             The Express app, input validation and the database layer
pages/api/          Hands every /api request to the Express app (one function on Vercel)
tests/              Timer rules, statistics, the store against a live API, the API against PostgreSQL
```

The browser is the source of truth while a session runs. The timer is stored as timestamps, so no time is lost when the page is closed. A finished session is written to the browser's storage first and uploaded after that. Uploading the same session twice is harmless, because each session carries an id made in the browser.

A session records its pauses and breaks as `[from, to]` pairs, in seconds after its start. A session ends where studying stopped: a pause at the very end is not part of it.

The statistics are worked out in the browser. The server sends the whole history in a compact form (start, length and name of each session, `GET /api/activity`), and the browser groups it into days in its own time zone. The full sessions of a single day are fetched only when that day is opened and is not among the sessions already loaded.

### API

| Method and path            | Purpose                                                               |
| -------------------------- | --------------------------------------------------------------------- |
| `GET /api/health`          | Is the API up, and is a database connected?                           |
| `GET /api/stats`           | Total seconds and number of sessions. `?todayStart=` adds today.      |
| `GET /api/sessions`        | Finished sessions, newest first. `?limit=` and `?cursor=` page them. `?from=` and `?to=` (ISO instants) keep those that started in between. |
| `GET /api/activity`        | Start, length and name of every session (the newest 20,000), in compact form, for the statistics. |
| `POST /api/sessions`       | Save up to 200 finished sessions, each with up to 500 breaks. Reports a result for each session. The body may be up to 2 MB. |
| `DELETE /api/sessions/:id` | Delete a session.                                                     |
| `GET /api/playlist`        | What the YouTube player plays: `{"playlistId":"…"}`, or `null`. A single video is `video:` and its id. |
| `PUT /api/playlist`        | Choose it: `{"playlistUrl":"…"}`, the link of a playlist or a video, or a playlist id. There is one for the whole app. |
| `DELETE /api/playlist`     | Remove it. `404` when there is none.                                  |

Without a database, the data routes answer `503` with the code `database_not_configured`.

## Tests

```bash
npm test
```

The API tests run against a real PostgreSQL compiled to WebAssembly, in memory, so no database has to be installed. To run them against a PostgreSQL server as well, set `TEST_DATABASE_URL`.

**The tests empty the tables `study_sessions` and `music_playlist`.** Never point `TEST_DATABASE_URL` at a database that holds your sessions.

## Other settings

| Variable              | Purpose                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `ALLOWED_DEV_ORIGINS` | Only for `npm run dev` opened through a tunnel or a cloud IDE: extra host names, comma-separated (`*.example.dev`). |

## Fonts

Geist and Instrument Serif are served from the app itself, under the SIL Open Font License. The licences are in `app/fonts/`.
