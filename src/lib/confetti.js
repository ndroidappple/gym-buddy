/* A PR's celebration: Magic UI's confetti button (magicui.design/docs/components/confetti), a burst of
   canvas-confetti from the button that was tapped, in PR gold instead of its rainbow. canvas-confetti draws
   on its own full-screen canvas that ignores taps, so the next set and the rest timer stay usable, and it
   stays still with reduced motion. */
import confetti from "canvas-confetti";

// PR gold (--pr) with its lighter and deeper tones, and a little cream for sparkle.
const GOLDS = ["#FFE7A3", "#FFD979", "#FFC85A", "#FFB23E", "#F5A12C", "#FFF4D6"];
const COUNT = 260; // pieces in all (the component's default is 50)

// Where the last tap landed: the middle of the button it was on, as Magic UI's button fires from its own middle.
let tapped = null;
if (typeof window !== "undefined") {
  addEventListener("pointerdown", (e) => {
    const r = (e.target.closest?.("button") || e.target).getBoundingClientRect?.();
    tapped = { at: Date.now(), x: r ? r.left + r.width / 2 : e.clientX, y: r ? r.top + r.height / 2 : e.clientY };
  }, { passive: true, capture: true });
}

/** Throws the confetti from the button just tapped (or low in the middle of the screen without one). */
export function celebrate() {
  if (typeof window === "undefined") return;
  const fresh = tapped && Date.now() - tapped.at < 1500;
  const origin = fresh ? { x: tapped.x / innerWidth, y: tapped.y / innerHeight } : { x: 0.5, y: 0.7 };
  try {
    // Magic UI's ConfettiButton call with the PR golds, made dense: five bursts at once (canvas-confetti's
    // "realistic" mix), a tight fast core inside wider, slower clouds of smaller and bigger pieces.
    // Pieces a size up and lingering longer than the defaults, so they read on a phone; a second, smaller
    // burst a beat later keeps it going.
    const base = { zIndex: 9999, origin, colors: GOLDS, disableForReducedMotion: true, scalar: 1.3, ticks: 320 };
    const fire = (share, opts) => confetti({ ...base, ...opts, particleCount: Math.round(COUNT * share) });
    const burst = (k) => {
      fire(0.25 * k, { spread: 26, startVelocity: 55 });
      fire(0.2 * k, { spread: 60 });
      fire(0.35 * k, { spread: 100, decay: 0.91, scalar: 1 });
      fire(0.1 * k, { spread: 120, startVelocity: 25, decay: 0.92, scalar: 1.6 });
      fire(0.1 * k, { spread: 120, startVelocity: 45 });
    };
    burst(1);
    setTimeout(() => burst(0.5), 250);
  } catch (e) {
    console.error("Confetti error:", e);
  }
}
