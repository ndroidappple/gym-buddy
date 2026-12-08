/* A PR's celebration: gold paper confetti and a few curled streamers over the whole screen, like the
   iMessage effect but all in the PR gold. Pieces burst in from the top, flip as they fall (catching the
   light on one face, darker on the other) and fade out together in about three seconds.
   Drawn on one canvas that ignores taps, so logging the next set is never in the way. */
import { reducedMotion } from "./motion.js";

// PR gold (--pr) with its lighter and deeper tones, and a little cream for sparkle.
const GOLDS = ["#FFE7A3", "#FFD979", "#FFC85A", "#FFB23E", "#FFB23E", "#F5A12C", "#FFF4D6"];
const RGB = GOLDS.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
const PIECES = 130, STREAMERS = 10;
const LIFE = 3400, FADE = 800; // ms

let running = null;

const rand = (a, b) => a + Math.random() * (b - a);
const shadeOf = ([r, g, b], k) => `rgb(${Math.min(255, r * k) | 0},${Math.min(255, g * k) | 0},${Math.min(255, b * k) | 0})`;

function piece(w, streamer) {
  return {
    streamer,
    x: rand(-0.05, 1.05) * w,
    y: rand(-60, -10),
    vx: rand(-90, 90),
    vy: rand(380, 900),
    delay: rand(0, 380), // they don't all leave at once
    rot: rand(0, Math.PI * 2),
    spin: rand(-5, 5),
    flip: rand(0, Math.PI * 2),
    flipSpeed: rand(6, 13) * (streamer ? 0.4 : 1),
    sway: rand(0, Math.PI * 2),
    swaySpeed: rand(1.5, 3),
    w: streamer ? rand(1.8, 2.4) : rand(6, 9.5),
    h: streamer ? rand(36, 56) : rand(10, 15),
    curl: rand(1.6, 2.6),
    color: RGB[(Math.random() * RGB.length) | 0],
  };
}

/** Throws the confetti. Calling again while it's falling starts it over. */
export function celebrate() {
  if (typeof document === "undefined" || reducedMotion()) return;
  running?.stop();
  const canvas = document.createElement("canvas");
  canvas.className = "confetti";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  let W = 0, H = 0;
  const size = () => {
    W = innerWidth; H = innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  size();
  addEventListener("resize", size);

  const bits = [...Array.from({ length: PIECES }, () => piece(W, false)), ...Array.from({ length: STREAMERS }, () => piece(W, true))];
  const start = performance.now();
  let last = start, frame = 0;

  const draw = (now) => {
    const t = now - start;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = t > LIFE - FADE ? Math.max(0, (LIFE - t) / FADE) : 1;
    for (const b of bits) {
      if (t < b.delay) continue;
      // Air drag pulls every piece toward a gentle flutter speed; streamers fall slowest.
      const terminal = b.streamer ? 210 : 270;
      b.vy += (terminal - b.vy) * Math.min(1, dt * 2.2);
      b.vx *= 1 - Math.min(1, dt * 1.4);
      b.sway += b.swaySpeed * dt;
      b.x += (b.vx + Math.sin(b.sway) * 38) * dt;
      b.y += b.vy * dt;
      b.rot += b.spin * dt;
      b.flip += b.flipSpeed * dt;
      if (b.y > H + 80) continue;
      const face = Math.cos(b.flip); // -1..1: which side faces us, and how squarely
      // The lit face glints toward cream, the back falls into shade.
      const color = shadeOf(b.color, face > 0 ? 0.97 + 0.12 * face : 0.9 + 0.05 * face);
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      if (b.streamer) {
        // A ribbon curling as it falls: a wave along its length that travels with time.
        ctx.strokeStyle = color;
        ctx.lineWidth = b.w;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let i = 0; i <= 10; i++) {
          const s = i / 10;
          const px = Math.sin(s * Math.PI * b.curl + b.flip) * 5;
          const py = s * b.h - b.h / 2;
          i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.stroke();
      } else {
        ctx.scale(1, Math.max(0.08, Math.abs(face)));
        ctx.fillStyle = color;
        ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      }
      ctx.restore();
    }
    if (t < LIFE) frame = requestAnimationFrame(draw);
    else stop();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    removeEventListener("resize", size);
    canvas.remove();
    if (running?.canvas === canvas) running = null;
  };
  running = { canvas, stop };
  frame = requestAnimationFrame(draw);
}
