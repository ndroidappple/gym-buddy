# Liquid Glass fit review, 2026-12-10

> **Decision (2026-12-10): dropped.** #1 shipped to the branch (the coach chat's header controls and Jump
> to latest, as real kit glass) and Nick tried it: not a fan. Both glass commits were reverted; the
> React 19 upgrade they needed stays. Don't propose the Liquid Glass kit, or WebGL/refracting glass,
> again unless Nick asks.

- **Kit:** [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) (Liquid Glass UI): WebGL2 glass controls, copy-in, never edited.
- **Method:** every tab, Preview, Session (mid-rest), Summary, Lift, Add food and the head coach chat captured at 390px dark
  against the e2e fake backend, read against `docs/design/brief.md` and the kit's own rules (`skills/liquid-glass/SKILL.md`).
- **Brief:** "Do not let it feel forced."

![Where glass goes](img/2026-12-10-liquid-glass-map.png)

## The rule that keeps it from feeling forced

Glass goes on the **floating layer only**: controls that hover over content that moves under them. Content stays solid.
That's Apple's own rule for Liquid Glass, and it's also the kit's ("glass on the controls, plain panels"; "clear glass over
one flat colour reads as a grey pill").

It matters more here than in most apps because GymBuddy's signature is the opposite material: the **lip** (a hard, flat
offset shadow) on chunky plate-coloured cards. Glass on the content would fight the brief's "bold, not loud" and "glanceable"
directly. Glass on the few things that float keeps the lip as the identity and adds depth only where things really are
stacked.

GymBuddy has only five floating things: the coach chat's header controls, the tab bar, the rest dock, the Finish dock and the
toast. Everything below is ranked from that list.

## Recommendations

| # | Where | Kit piece | Call | Why |
|---|---|---|---|---|
| 1 | Coach chat header: Past chats, New chat + Close, Jump to latest (`CoachChat.jsx`, `.glass-btn` / `.glass-group` / `.sheet-convo .chat-jump`) | `GlassButton` (icon only, `size="lg"`), `GlassButtonGroup` | **Do it first** | Already hand-made glass (`backdrop-filter` blur + saturate) modelled on Messages, floating over coloured bubbles that scroll under it. The real thing replaces an imitation, so it can't read as forced. One file, and it only loads when the chat opens. Use `lg` (48px): `md` is 40px, under the 44pt tap minimum. Give the group an `aria-label`. |
| 2 | Finish workout → recap (`FinishDock` in `Session.jsx`) | `GlassActionButton`, `material="tinted"`, `sweep={{ change, colors }}` | **Do it, after #1** | The brief's emotional target after a workout is *"That counted."* The kit allows one screen-changing sweep per app; this is the moment for it. Pass the day's plate shades as `colors` (lip → plate → lighter → pale) so the band is the day's own colour, not a generic rainbow. It plays once per workout, so there's no GPU cost while logging sets. `onAction` returns the real save, never a timer. Keep it a tap: no slide-to-confirm, Finish isn't destructive. |
| 3 | Tab bar (`TabBar` in `ui.jsx`) | `GlassTabs` | **Prototype on a branch, phone-test before deciding** | The most "iOS 26" place, and content does scroll under it. But it's the most bespoke control in the app (switches on finger-down, drag-the-pill, active tab widens), `GlassTabs` doesn't do any of that, and `GlassLens` only drives Radix Tabs or a radio group, so it's a rewrite that loses behaviour. It also carries the lip (a signature element). Clear glass with `live` re-snapshots the page while you scroll: check frame rate on an older iPhone before shipping. |
| 4 | Toast (`Toast` in `ui.jsx`) | `GlassToaster` + `toast()` | **Later, maybe** | Floating and carries Undo, so it fits the rule. But the current toast has swipe-to-dismiss, auto-clear on route change and sheet open, and a grace period (App.jsx). Swapping means re-proving all that and adding the beta UI SDK. Low payoff for the risk. |

## Deliberately not glass

| Where | Why not |
|---|---|
| Today hero card, kcal card, every content card | Content, not chrome. Plate colour + lip is the brand. Clear glass over a flat colour is a grey pill. |
| Set card (weight/reps, ±, Log set, Barbell/Smith) | Gym floor: one sweaty hand, arm's length. Numbers must be max contrast. Dozens of WebGL controls on the busiest screen costs battery. |
| Rest dock | Already has the animated BorderBeam plus the lip. Glass on top is two effects fighting, and it's on screen the whole workout (constant GPU). |
| Week in review chip | Already has the rainbow glow. Second effect would be loud. |
| Settings switches and Detailed/Focused segment | Flat list, nothing behind to bend. `Switch` here would be the grey-pill failure. |
| Title switches (Trends / Workouts, Day / Trends) | Display-type headlines are part of the identity; a glass segmented pill makes it generic. |
| Add food search | Functionally it's exactly `GlassSearch` (several sources, different speeds), but it would replace a tuned, e2e-tested ranked list plus describe-a-meal and barcode. Big rewrite, small visual gain inside an opaque sheet. |
| Sheets and ConfirmSheet → `GlassDialog` | Every overlay in the app is a drag-to-close bottom sheet. A centred alert for one or two confirms breaks that consistency. |

## Prerequisite (the expensive part)

The kit requires **React 19, Tailwind CSS v4 and an `@/` import alias**, ships as TypeScript (~20k lines including the engine),
and everything except `GlassActionButton`, `GlassBadge`, `GlassSlideToConfirm` and `GlassCard` needs the beta
`@ui-sdk/core` / `@ui-sdk/react`. GymBuddy is React 18, plain CSS and JSX. Before #1:

1. **React 18 → 19** as its own PR (bump `recharts` to a React 19-compatible 2.x; run `test:e2e`).
2. **Tailwind v4 without Preflight:** import only `tailwindcss/theme` and `tailwindcss/utilities`, so Preflight's reset
   never touches `styles.css`.
3. **`@/` → `src/`** alias in `vite.config.js`. Vite compiles the `.tsx` files as they are; no app-wide TypeScript needed.
4. Copy the kit files byte for byte into `src/components/liquid-glass/` (or `npx shadcn@4.24.1 add …`). Never edit them:
   customise through props, `className` and `--glass-tint`.
5. **Lazy-load** anything glass (`React.lazy`), so Today's first paint and the in-gym screens don't pay for the WebGL engine.

#2 alone (the Finish sweep) needs no UI SDK, so if the React/Tailwind upgrade is too much right now, #2 is the cheapest
way to try the kit. It still needs React 19 + Tailwind.
