# GymBuddy Product Backlog

Prioritized roadmap of features to close the gaps against newer fitness apps (Nodge, MacroFactor Workouts, Symmetry, SensAI, ForgeFit, Cal AI, Liftoff) and legacy workout trackers (Hevy, Strong, Fitbod, RP Hypertrophy, Boostcamp, JEFIT).

Priority order reflects what adds the most daily value first. Native Apple / App Store work is intentionally placed **last**.

Items marked *(Liftoff)* came from a hands-on look at Liftoff 2.19.1 on 2026-12-23, plus its site and App Store page.

---

## Up Next — Priority 1: Smarter & Faster Nutrition (Gap 3)

- [x] **Photo & voice meal logging**
  - Snap a photo of a meal (or speak it out loud) right inside Add Food.
  - The head coach identifies the items, checks real nutrition labels where possible, and shows the same itemized editable card before anything is saved (with estimates clearly marked `~`).
- [ ] **Adaptive calorie targets (weekly check-ins)**
  - During a Bulk or Cut phase (or when nutrition + weigh-ins are logged consistently), calculate real daily calorie burn from actual food logged vs. trend bodyweight change.
  - Propose a concrete weekly calorie/macro update on an Apply / Undo card instead of relying only on the starting formula.
- [ ] **Reusable multi-ingredient recipes**
  - Build a meal once (e.g., batch chili or overnight oats split into servings) and log a single serving in one tap.
- [ ] **Optional fiber & hydration tracking**
  - Off by default (like Substances) so the Nutrition screen stays clean for lifters who only want calories and protein.

---

## Up Next — Priority 2: Body Progress Beyond the Scale & Weekly Volume (Gap 4)

- [x] **Live "Sets per muscle this week" dashboard**
  - Show hard working sets per muscle group right on Progress (mid-week, not only in Sunday's Week in Review), alongside recent balance/recovery context.
- [ ] **Private strength score & muscle strength map** *(Liftoff)*
  - Score each lift for bodyweight and sex, and shade a body map by how strong each muscle is. Private to the lifter: no leaderboards.
  - Needs a trustworthy strength-standards dataset first. Liftoff's reviewers complain that some odd lifts rank far too easily.
- [ ] **Per-lift strength goals** *(Liftoff)*
  - Set a target like *"bench 225 × 5"*, show progress toward it, and let the coaches refer to it. Today there are overall training goals and bulk / cut phases, but nothing per lift.
- [ ] **Muscle recovery map** *(Liftoff)*
  - Show which muscles are fresh and which were trained recently, worked out from logged sets.
- [ ] **Finer muscle groups & secondary muscles** *(Liftoff)*
  - Go beyond today's 10 groups (upper vs. lower chest, front / side / rear delts, lats vs. traps) and give each lift named secondary muscles (today `lib/busy.js` has one main muscle per lift and how much groups overlap). The two maps above get better with this.
- [ ] **Body measurements**
  - Log waist, chest, arms, thighs, etc. with trend charts next to bodyweight—especially useful when scale weight stalls during a cut or recomposition.
- [x] **Side-by-side progress photos**
  - Take or attach dated progress photos and compare any two dates side by side to see visual changes over time.
- [ ] **Shareable milestone cards & Year in Review**
  - Clean, tap-to-share summary cards for PRs, finished phases, and monthly/yearly training recaps.

---

## Backlog — Priority 3: Mid-Workout Floor Tools & Reliability Polish (Gap 2 & Gap 6)

- [ ] **Fix Week in Review Sleep card**
  - Pass saved sleep/recovery data into the weekly review generator so the already-built Sleep card actually appears when Google Health sleep is connected.
- [ ] **Complete data export & self-serve account deletion**
  - Include program, recovery, cardio, substances, and full food history in JSON export, and add a self-serve "Delete account" flow in Settings.
- [ ] **Miss rule across workouts** *(Liftoff)*
  - Miss a lift's target once: same target. Twice in a row: offer a lower weight. Three times: suggest about 10% less. Always on an Apply / Undo card.
  - Today weight comes down between sets in a workout, or after 6+ weeks away, but not for repeated misses. This is the single-lift version of *Smart deload proposals* below.
- [ ] **Starting weight for a new lift** *(Liftoff)*
  - Suggest a first weight from related lifts and bodyweight, marked as a guess. Today a lift has no target until it's been logged once.
- [ ] **"PR within reach" callout on the rest screen**
  - While resting between sets, surface the exact reps/weight needed on the next set to beat an all-time record.
- [ ] **Barbell plate calculator**
  - One-tap breakdown of which plates to load on each side of the bar for the target weight.
  - Open it from the weight field, draw the loaded bar, and let the lifter pick the bar type *(Liftoff)*.
- [ ] **Quick pinned machine/setup notes on the lift card**
  - Pin practical gym setup notes (e.g., *"seat on 4, pin on 3"*) right from the active workout screen, separate from form cues.
- [ ] **Tappable warm-up set rows (`W`)**
  - Log warm-up sets cleanly without counting them toward working volume or throwing off progression math.
- [ ] **Supersets & drop-set tagging**
  - Link two lifts into a superset (rest timer starts after the pair) and mark drop sets or failure sets cleanly.
- [ ] **Kilograms (`kg`) / pounds (`lb`) support**
  - Account-wide unit toggle, plus optional per-lift overrides for metric machines or dumbbells.
- [ ] **Smart deload proposals**
  - Detect when multiple lifts stall for 2–3 consecutive weeks (especially with rising fatigue or poor recovery) and offer a 1-week deload on an Apply / Undo card.

---

## Backlog — Priority 4: Onboarding, Exercise Depth & Switching From Other Apps (Gap 5)

- [ ] **Workout history CSV importer**
  - Import past workouts and PRs from Strong, Hevy, or generic CSV exports so new lifters keep their history on day one.
- [ ] **Gym equipment profiles**
  - Save setups like *Main Gym*, *Home Dumbbells*, and *Hotel Gym* so "Machine busy?" swaps and workouts automatically fit the equipment available.
  - Include which dumbbell weights the gym has, so targets land on real ones *(Liftoff)*.
- [ ] **Expanded exercise library + lightweight visual demos**
  - Grow from ~65 built-in lifts to 200+ with clean, fast-loading movement illustrations or short visual clips and highlighted target muscles.
  - Add short written steps to each lift's page *(Liftoff)*.
- [ ] **Curated starter programs & goal blocks**
  - Offer proven starting templates (PPL, Upper/Lower, 3-day Full Body) and optional time-boxed blocks (e.g., 8–12 week focus blocks without guilt streaks).
  - Let setup also ask about sore joints to go easy on, muscles to focus on, and workout length *(Liftoff)*.
- [ ] **Optional weekly schedule** *(Liftoff)*
  - Pin workouts to days and drag them around the week. The rotation stays the default, and a moved or skipped day is never marked as missed.
- [ ] **Share a program by link** *(Liftoff)*
  - Send a program to one person, who can preview it and save a copy. No profiles or feed.
- [ ] **Post finished workouts to Strava** *(Liftoff)*
  - Optional, one-way, and off until connected.

---

## Backlog — Priority 5 (Lowest / Last): Native iOS & Apple Ecosystem (Gap 1)

*Note: iOS Safari blocks web apps from accessing Apple Health, Apple Watch, Live Activities, and Home Screen widgets. Closing these items requires packaging GymBuddy as an App Store iOS app (e.g., wrapping the existing web app with native iOS bridges).*

- [ ] **Packaged iOS App Store build**
  - Wrap GymBuddy for the App Store while preserving offline-first speed and instant sync.
- [ ] **Apple Health two-way sync**
  - Read sleep, heart rate, HRV, steps, and watch workouts (including Garmin/Oura/Withings via Apple Health); write bodyweight and meals back.
- [ ] **Lock Screen Live Activities**
  - Live ticking rest timer and next-set target right on the Lock Screen and Dynamic Island, working even without gym cell signal.
- [ ] **Home Screen & Lock Screen widgets**
  - Glance at today's workout, calories/protein left, or jump into meal logging in one tap.
- [ ] **Apple Watch companion app**
  - Log sets, check rest timers, and stream live heart rate straight from the wrist.

---

## Explicitly Out of Scope (Protect GymBuddy's Identity)

- **No social feed or follower network** — keep GymBuddy focused on personal coaching, not social noise.
- **No guilt streaks or red "missed day" shaming** — stay tough and encouraging, never punishing.
- **No random AI-scrambled daily workouts** — keep structured splits so progressive overload stays measurable.
- **No AI inventing numbers** — code does the math, the coaches do the talking, and nothing changes without an Apply tap.
