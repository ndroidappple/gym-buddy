/* A PR's celebration: Magic UI's confetti button (magicui.design/docs/components/confetti), a burst of
   canvas-confetti from the button that was tapped, in PR gold instead of its rainbow. canvas-confetti draws
   on its own full-screen canvas that ignores taps, so the next set and the rest timer stay usable, and it
   stays still with reduced motion. */
import confetti from "canvas-confetti";

// PR gold (--pr) with its lighter and deeper tones, and a little cream for sparkle.
const GOLDS = ["#FFE7A3", "#FFD979", "#FFC85A", "#FFB23E", "#F5A12C", "#FFF4D6"];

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
    // Magic UI's ConfettiButton call (canvas-confetti's defaults), with the PR golds.
    confetti({ zIndex: 9999, origin, colors: GOLDS, disableForReducedMotion: true });
  } catch (e) {
    console.error("Confetti error:", e);
  }
}
