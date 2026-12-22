# GymBuddy: builder handoff

What GymBuddy does, how it's built, and what to know before changing it. Written 2026-12-21 against
`main` at `f5a3c2d`, from the code and read-only checks of the live Supabase and Vercel projects.

| For | Read |
| --- | --- |
| Orientation (start here) | this file |
| How each feature works, in depth | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Standing up your own copy, every key and secret | [SETUP.md](SETUP.md) |
| Design intent, tokens, deliberate exceptions | [design/brief.md](design/brief.md) |

Where these disagree with the code, trust the code. Known disagreements are in
[section 11](#11-known-gaps-and-gotchas).

## 1. The product in one minute

GymBuddy is a training and nutrition log used as an iPhone home screen app. It answers "what do I do
next?" from the lifter's own numbers: the next set, the next meal, next week's focus. Six cartoon
coaches deliver the answers.

It's a **progressive web app (PWA)**, not a native app: a React site installed from the browser. There
is no App Store build.

Four rules explain most of the code:

1. **Phone first.** Every change is saved on the phone, then synced. Dead gym wifi must never lose a set.
2. **Code does the math, the model does the talking.** Set coaching, targets, trends, records and
   review facts are plain JavaScript. The model gets the results and writes words. The exception is
   meal logging, where it can estimate food that no label lookup finds (marked `~`).
3. **Nothing changes without a tap.** A coach's program or food-log change is a card with Apply and Undo.
4. **Own rows only.** Postgres row-level security (RLS) isolates each lifter, not app code.

## 2. System overview

```mermaid
flowchart TB
  subgraph Phone
    App["React app"]
    LS[("localStorage<br/>saved copy + outboxes")]
    SW["Service worker<br/>offline app shell, push"]
  end
  subgraph Vercel
    API["Vercel Functions<br/>/api/*"]
    GW["AI Gateway"]
  end
  subgraph Supabase
    Auth["Auth<br/>email code, OAuth server"]
    DB[("Postgres + RLS")]
    Cron["pg_cron + pg_net"]
  end
  Food["USDA<br/>Open Food Facts"]
  GH["Google Health"]
  AIApps["Claude, ChatGPT,<br/>other AI apps"]

  App <--> LS
  App <-->|"reads and writes directly"| DB
  App --> Auth
  App -->|"signed-in calls"| API
  API <--> DB
  API --> GW
  API --> Food
  API <--> GH
  Cron -->|"due alerts and reviews"| API
  API -.->|"web push"| SW
  AIApps -->|"read-only, MCP or REST"| API
```

The app talks to Supabase **directly** for ordinary data. The `/api` functions exist only for work that
needs a secret, a model or a third party. With no `/api` at all, logging workouts still works.

### Stack

| Layer | Choice |
| --- | --- |
| Front end | React 18, Vite 5, plain JavaScript (no TypeScript), one global stylesheet |
| State | React hooks in `App.jsx`, passed down as props. No Redux, no React Query |
| Routing | A small hash router, `src/lib/router.js` |
| Data and sign-in | Supabase: Postgres, Auth, `pg_cron`, `pg_net`, Vault |
| Server | Vercel Functions in `api/`, web-standard `Request`/`Response` handlers |
| AI | Vercel AI SDK 7 through Vercel AI Gateway |
| Other | Recharts, `web-push`, `barcode-detector` (WASM), `lucide-react` |
| Tests | Plain Node scripts, plus Playwright against a fake backend |

## 3. What it can do

### Training

| Capability | Behavior | Main files |
| --- | --- | --- |
| Program | Default 4-day split; up to 7 workouts; add, rename, reorder, set aside, delete | `data/program.js`, `views/ProgramEditor.jsx`, `views/ProgramList.jsx` |
| Rotation | Today leads with the workout done longest ago, not one tied to a weekday | `nextDayAfter` in `lib/util.js` |
| Import | Paste a program as text; the head coach can review it before it's saved | `lib/importProgram.js` |
| Set logging | Pre-filled from last time, one tap to log; optional reps in reserve (RIR); cardio logs minutes and miles | `views/Session.jsx` |
| Set coach | Says what the next set should be and why. Runs on the phone, no model | `lib/setCoach.js` |
| Progression | Reps first, then weight, once the first set reaches the top of the range and the rest hold up | `nextGoal`, `readyToIncrease` in `lib/util.js` |
| Fatigue adjustment | Compares a lift with its "fresh" equivalent when other work came before it | `lib/fatigue.js` |
| Machine busy | Reorders the workout or suggests a like-for-like swap | `lib/busy.js` |
| Rest timer | On-screen dock, chime, optional lock screen push | `lib/restAlerts.js`, `api/rest-alert.js` |
| Recap | Records, comparison with last time, step-by-step coach walkthrough | `views/Summary.jsx`, `lib/walkthrough.js` |
| Progress | Per-lift charts and records, calendar, bodyweight, bulk and cut phases | `views/Progress.jsx`, `views/Lift.jsx`, `lib/phase.js` |

### Nutrition (off until turned on)

| Capability | Behavior | Main files |
| --- | --- | --- |
| Targets | Mifflin-St Jeor resting burn × activity, adjusted for goal or phase | `computeTargets` in `lib/nutrition.js` |
| Add food | One box: your foods, USDA and Open Food Facts search, or a meal in plain English | `components/AddFood.jsx`, `lib/yourFoods.js`, `api/food.js` |
| Meal itemizing | Named products are looked up in label databases, then the web, then estimated | `api/coach.js` (`food`), `api/_webFood.js` |
| Barcode | Camera scan; checks foods on the phone first | `lib/barcode.js`, `components/ScanFood.jsx` |
| Coach edits | Proposed fixes to the food log, checked and applied by the app | `lib/foodEdit.js` |
| Trends | Intake against targets over time | `lib/nutritionTrends.js`, `views/NutritionTrends.jsx` |

### Coaches

Tank (chest, triceps), Wings (back, biceps), Boulder (shoulders), Piston (legs), Brick (core) and Dash
(cardio). `coachFor()` in `data/coaches.js` picks a lift's coach from its name.

- **Head coach:** whichever of the six the lifter picks. Holds the ongoing chat, sees 30 days in full
  plus summarized history, and keeps up to 20 memory notes.
- **Crew:** the other five, each coaching their own lifts during a workout.
- **Setup is scripted**, not a model (`lib/setup.js`, `components/SetupChat.jsx`).
- **What GymBuddy knows:** habits worked out from the log in code, such as usual training days
  (`lib/knows.js`).

### Week in review, health and integrations

| Capability | Behavior | Main files |
| --- | --- | --- |
| Week in review | Weekly story cards with a push when ready. On by default, Sundays at 10 AM local | `lib/weekReview.js`, `api/review.js` |
| Google Health, reading | Workout heart rate, sleep, resting heart rate, HRV, workouts recorded on a watch | `api/google-health.js`, `lib/heart.js`, `lib/recovery.js`, `lib/outside.js` |
| Google Health, writing | Bodyweight and food, from the day of connecting | `plan()` in `api/_googleHealth.js` |
| Substances | Optional alcohol, cannabis and up to 5 custom items | `lib/wellness.js` |
| AI assistants | Other AI apps read the lifter's log, read-only | `api/mcp.js`, `api/tools.js` |
| Export | CSV or JSON (see the limits in section 11) | `views/Export.jsx` |

**Not built:** native apps, social features, kilograms, in-app account deletion, payments, an admin screen.

## 4. Front end

`src/main.jsx` applies the saved theme, registers the service worker, then renders
`AuthGate → ErrorBoundary → App`. The path `/oauth/consent` renders the AI-app approval screen instead.

`src/App.jsx` is the hub (a new screen goes in `src/screens.js` and its `later` list, not a direct import). It owns the account state, saving, program operations, health syncing and the
route switch. Views get data and callbacks as props.

| Route | Screen |
| --- | --- |
| `#/today` | Today's workout, calories left, week strip |
| `#/preview/<day>`, `#/session/<day>[/<id>]` | Look through a workout; log or edit one |
| `#/summary/<id>[/view]` | Workout recap |
| `#/progress[/workouts]`, `#/lift/<name>` | Charts, workout history, one lift |
| `#/nutrition[/trends[/<tile>] \| /setup]` | Food day, trends, target setup |
| `#/coaches[/<coach>[/<mode>]]` | Setup or head coach chat |
| `#/review/<week end date>` | Week in review |
| `#/settings[/program[/<day>] \| /export \| /ai]` | Settings and its sub-screens |

```
src/views/        one file per screen
src/components/   sheets, chats, coach drawings, charts, shared UI (ui.jsx)
src/lib/          logic, much of it plain functions the server also imports
src/data/         default program, lift library, coaches, cues, help text
api/              Vercel Functions; files starting with _ are shared code, not endpoints
supabase/         SQL migrations
scripts/          tests, end-to-end harness, icon renderer
public/           service worker, manifests, icons, privacy policy and terms
```

`src/lib` and `src/data` are **shared with the server**: `api/review.js`, `api/_mcp.js` and
`api/_lifter.js` import from them. Don't add browser-only imports to a module they use, such as
`lib/weekReview.js`, `lib/util.js` or `data/program.js`.

## 5. Data model

There are two storage patterns, and new features have to pick one.

### Pattern A: the account record

One JSON document per lifter, in `storage_kv` under the key `ironlog-v2` (the app's original name). It's
always written whole.

```js
{
  sessions: [{
    id, day, date, startedAt, finishedAt, bw, note,
    sets: { "<lift name>": [{ w, r, rir?, t?, hr?, hrRest? }] }, // cardio sets: { min, mi?, t? }
    order?, swaps?, hr?, walk?, ext?, effort?                    // ext: done outside GymBuddy
  }],
  program:  { push: { name, detail, exercises: [{ n, sets, reps: [lo, hi], rest, cue? }], off? }, ... },
  drafts:   { "<day>": { /* workout in progress */ } },
  weighins: [{ date, bw }],
  prefs:    { theme, headCoach, profile, nutrition, phase, weekReview, googleHealth, wellness, knows, ... },
  recovery: { "<date>": { sleep, rhr, hrv } },  // last 120 days
  wellness: { "<date>": { cannabis?, drinks?, other?, none? } },
  cardio:   [{ id, date, start, end, type, name, mins, kcal?, hrAvg? }],
  savedAt
}
```

- **The lift name is the key.** History follows the string, so a rename needs an entry in `RENAMED`
  (`data/program.js`) or that lift's history splits.
- Program slots are fixed: `push`, `pull`, `legs`, `shoulders`, then `day5` to `day7`, plus `custom`.
  The slot is an id; its `name` is what people see.
- A new top-level field must be added in `App.jsx` to `fromData`, `load`, `onRemote` and `save`. Miss one
  and it's silently dropped.

Reviews use the same table, one row each: `week-review:<week end date>`.

### Pattern B: tables with an outbox

For anything that grows quickly. The app creates the row's id, so a retry never makes a duplicate.

| Table | Holds | Access |
| --- | --- | --- |
| `storage_kv` | Account record and reviews | own rows |
| `food_entries`, `foods` | Food log, saved foods | own rows |
| `coach_messages`, `coach_memory` | Head coach chat (deleted after 30 days), memory notes | own rows |
| `coach_events` | How each AI reply was made, never its text. Kept 90 days | lifter can insert, not read |
| `week_review_schedule` | Review day, hour, time zone | own row |
| `push_subscriptions`, `rest_alerts` | Phone push addresses, pending alerts | no policies, functions only |
| `google_health_links` | Encrypted Google refresh token | no policies, functions with a shared secret |
| `google_health_synced` | What was sent to Google | own rows |
| `api_keys` | SHA-256 of each key | own rows; the hash is unreadable |

### How a save travels

```mermaid
sequenceDiagram
  participant UI as App state
  participant LS as localStorage
  participant DB as storage_kv
  UI->>LS: save now, marked dirty
  UI->>DB: read the row's updated_at
  alt unchanged since this phone last synced
    UI->>DB: write the whole record
  else another device saved in between
    UI->>DB: download the newer copy
    UI->>UI: three-way merge (merge3)
    UI->>DB: write the merged record
  end
  UI->>LS: mark clean
```

`merge3` in `lib/merge.js` compares the common ancestor with both copies. Lists with a stable `id` or
`date` merge item by item; other lists are replaced whole. If both sides changed the same value, the
device saving now wins. Failed writes retry when the connection or app comes back, and every 30 seconds.

The timestamp check and the write are separate requests, so two devices saving at the same instant can
still overwrite each other. That's a small window for one person on two devices, but it's no basis for
shared or multi-user records.

## 6. API

| Endpoint | Purpose | Caller proves itself with |
| --- | --- | --- |
| `POST /api/coach` | All coach chat and meal itemizing | Supabase sign-in |
| `POST /api/review` | Write or fetch a week in review | sign-in, or shared secret from cron |
| `GET /api/food?q=` or `?barcode=` | Food database search | sign-in |
| `POST /api/google-health` | `connect`, `status`, `sync`, `heart`, `recovery`, `workouts`, `disconnect` | sign-in |
| `GET /api/google-health-callback` | Google's OAuth return | signed `state` |
| `GET /api/rest-alert` | Public push key | public |
| `POST /api/rest-alert` | Send due alerts | shared secret from cron |
| `POST /api/mcp` | MCP server | OAuth token or API key |
| `/api/tools`, `/api/tools/<tool>` | The same tools as REST, with an OpenAPI file | listing is public; tools need a token or key |

`/api/coach` streams **plain text**, then records: each is the character `U+001E` followed by one line of
JSON (`changes`, `meal`, `foodEdits`, `memory`, `walk`, `lifts`, `replies`, `rewrite`, `model`, `status`).
The parser is `askCoach` in `src/lib/coachChat.js`. Change both ends together.

### Scheduled jobs (`pg_cron`)

| Job | When | Does |
| --- | --- | --- |
| `rest-alerts` | every 2 seconds | Posts due alerts to `/api/rest-alert` |
| `week-reviews` | every 5 minutes | Posts due lifters to `/api/review` |
| `rest-alerts-log-cleanup` | hourly | Trims cron's own log |
| `coach-messages-30d`, `coach-events-cleanup` | nightly | Delete old rows |

The target URL and shared secret are in Supabase Vault (`rest_alert_url`, `rest_alert_secret`). **If the
production domain changes, update Vault too**, or alerts and scheduled reviews stop with no visible error.

## 7. AI

| Use | Mode | First model | Override |
| --- | --- | --- | --- |
| Head coach chat | `head` | Claude Sonnet 5.5 | `HEAD_MODEL` |
| Crew chat, meals, nutrition chat, program review, walkthrough, lift suggestions | none, `food`, `nutrition`, `review`, `walk`, `lift` | GPT-5.2 | `AI_GATEWAY_MODEL` (every mode) |
| Week in review | separate function | GPT-5.2 | `AI_REVIEW_MODEL` |

- `/api/coach` falls back to GPT-5.2, Gemini 2.5 Flash, then Flash-Lite. Week in review goes from GPT-5.2
  to the Gemini models, and if every model fails, code writes the review.
- **Fallback is silent.** Sonnet needs purchased gateway credits. In production, the logged head coach
  replies (only two, latest 2026-12-08) asked for Sonnet and were answered by GPT-5.2. Compare `asked`
  with `by_model` in `coach_events`.
- Tools the model calls to change something only *propose*. The app validates each proposal and shows a
  card; `remember` is the exception and saves notes directly.
- Costs estimated in the existing docs: about $0.02 a meal, $0.10 a review, 1 to 3 cents a Sonnet reply.
  A review is written at most 3 times per week covered.

## 8. Security

- **RLS is the boundary.** The browser and server both use the public Supabase key. No service-role key
  is used anywhere in the code.
- **Server-only data** is reached through `security definer` functions that check a shared secret or API
  key. Supabase's security advisor flags these as publicly callable. That's by design: the check is
  inside each function, so keep it there.
- **`REST_ALERT_SECRET` is more powerful than its name.** It also unlocks scheduled reviews and Google
  Health links.
- **Google refresh tokens** are encrypted with AES-GCM using a key derived from the Google client secret.
  Changing that secret forces everyone to reconnect.
- **AI apps are read-only.** Their OAuth tokens carry a `client_id` claim. Restrictive policies and
  `api/_appOnly.js` refuse them everywhere except the read paths. They never receive the substance log
  itself, though drinks logged as food and a review's text can reveal some of it (see section 11).

**Checklist for a new table or endpoint**

1. Enable RLS and add own-rows policies.
2. Add the restrictive `not ai apps` policy (copy it from `20261220000100_ai_apps_read_only.sql`).
3. In any function that writes, refuse tokens with a `client_id`.
4. In a signed-in endpoint, call `isAiAppToken` right after `getUser`.

## 9. Environments and deployment

| | |
| --- | --- |
| Production | https://gymbuddy-five-inky.vercel.app, Vercel project `gymbuddy`, Node 24 |
| Database | Supabase project `ironlog`, us-east-1, Postgres 17 |
| Repository | `ndroidappple/gym-buddy` (public) |

Merging to `main` creates a production deployment; other branches get preview deployments. On 2026-12-21,
production was on the same commit as `main`, and every migration in the repo was applied.

**Migrations are applied by hand**, separately from the deployment. Decide the order each time: additive
changes go in before the code that needs them, restrictive ones after.

Environment variables are listed in [SETUP.md](SETUP.md#2-vercel). The training log needs only the two
`VITE_SUPABASE_*` values. This review did not check which optional variables are set in Vercel.

**Access a new builder needs:** GitHub, Vercel (including AI Gateway billing), Supabase, and, for those
features, the Google Cloud project and USDA API key. Share access through each service, never by sending
secrets in a document.

## 10. Working on it

```bash
npm ci
```

```bash
npm run dev
```

Create `.env.local` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Use **your own** Supabase
project: pointing at production means editing real data. `npm run dev` doesn't serve `/api`; use
`vercel dev` or a preview deployment for coaches, food search and health. Camera and push need HTTPS.

| Command | Covers |
| --- | --- |
| `npm run test:coach` | Set coach, fatigue, trends, chat context, reply stream |
| `npm run test:food`, `test:barcode`, `test:nutrition` | Food search, edits, barcodes, trends |
| `npm run test:review`, `test:range`, `test:wellness` | Reviews, rep ranges, substances |
| `npm run test:health` | Google Health |
| `npm run test:mcp` | AI-app tools and sign-in |
| `npm run test:launch` | Opening the built app on a slow or missing connection, and moving to a new version (service worker) |
| `npm run test:type` | CSS font sizes stay on the type scale |
| `npm run test:e2e` | The real app in a phone-sized browser with a faked backend |

On 2026-12-21 the build and every suite above passed (65 of 65 end-to-end tests), **except `test:type`**: four
rules in `src/styles.css` use sizes off the scale (`.nav-title`, `.pop-menu-title`, `.menu-item .sub`,
`.menu-chip`). The end-to-end tests block the service worker: `npm run test:launch` covers launches
(slow, offline, a new version); test push on a real phone.

### Where to start for common changes

| To change | Start at |
| --- | --- |
| What the next set should be | `lib/setCoach.js`, then run `test:coach` |
| A coach's voice or prompt | `api/coach.js` (instruction functions) |
| What the coach knows about the lifter | `headContext` in `lib/coachChat.js` |
| Lifts or defaults | `data/program.js`, `data/cues.js` |
| A review card or number | `buildWeekFacts` in `lib/weekReview.js`, then `api/review.js`, then `components/WeekReview.jsx` |
| An AI-app tool | `TOOLS` in `api/_mcp.js` (serves both MCP and REST) |
| Colors, type, spacing | `src/styles.css` and the design brief |

## 11. Known gaps and gotchas

**Fix or decide first**

1. **AI apps can reach more than the consent screen lists.** Their token or key can read the whole account
   record through `ai_kv` / `api_kv`, including heart rate and sleep summaries, and a review's written text can
   mention substances. The privacy policy says so; the consent screen (`src/OAuthConsent.jsx`) doesn't. Better
   to strip those fields in `ai_safe_kv`.
2. **No per-user AI limit.** `/api/coach` has size caps but no request quota. A gateway budget is the
   only spending cap; confirm one is set before inviting more people.
3. **No continuous integration (CI).** Nothing runs the tests on a pull request, so they only run when
   someone remembers.
4. **Export is incomplete.** JSON has workouts, weigh-ins and the last 120 days of food. It leaves out the
   program, settings, recovery, cardio, substances, chat and older food.
5. **Account deletion is manual**, by emailing the developer.

**Will surprise you**

6. **Google Health's reference and guides disagree on sleep.** The reference lists `civilEndTime`; the
   sleep guide's sample answer has none. `nightOf()` takes either, falling back to the UTC offset. When
   no night is usable, `/api/google-health` logs counts, never readings.
7. **`supabase db push` isn't safe against production as is.** Most migration files have different version
   numbers from the ones production recorded, so the CLI would treat them as new. Reconcile the history
   first (`supabase migration repair`).
8. **The migrations don't build a database from zero.** `storage_kv` was created before the folder
   existed; its SQL is only in SETUP.md.
9. **Old names remain:** "ironlog" in storage keys and the database, "wellness" for Substances. Renaming
   `ironlog-v2` would orphan every account.
10. **iPhone limits:** push works only from the home screen app (iOS 16.4+), with no live countdown.
11. **Google Health is limited to 100 people** until Google reviews the app, according to SETUP.md.
12. **ARCHITECTURE.md is wrong about the review model** in one passage: it says Gemini 2.5 Flash; the
    code uses GPT-5.2.

**Technical debt**

- `App.jsx`, `Session.jsx`, `ui.jsx` and the 2,366-line `styles.css` carry a lot. There are no types or
  linter to catch mistakes in them.
- The main JavaScript bundle is about 1.16 MB (352 KB gzipped), with every screen loaded up front.
- The account record is rewritten whole on every change, so saves get heavier as workout history grows.
  Moving `sessions` to a table is the natural next step.
- Pinch-zoom is blocked and type is in fixed pixels, a known accessibility gap recorded in the design brief.

**Open pull requests on 2026-12-21:**
[#124](https://github.com/ndroidappple/gym-buddy/pull/124) (rep prediction experiment),
[#107](https://github.com/ndroidappple/gym-buddy/pull/107) (connector icon) and
[#23](https://github.com/ndroidappple/gym-buddy/pull/23) (fewer taps per workout; from September, so
expect conflicts).
