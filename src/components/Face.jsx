import React, { useEffect, useRef, useState } from "react";
import Coach, { MOODS } from "./Coach.jsx";
import { COACHES } from "../data/coaches.js";
import { usePortrait } from "../lib/portrait.js";

/* The head coach where they're shown as a face (Today's corner, the chat header, Settings): their
   drawn portrait when the lifter has made one, else the animated coach. Everywhere else the crew stays
   the animated SVG characters. */
export default function Face({ id, decorative, mood = "idle", still = false, ...coach }) {
  const p = usePortrait(id);
  if (!p?.img) return <Coach id={id} decorative={decorative} mood={mood} still={still} {...coach} />;
  return <Portrait src={p.img} mood={mood} still={still} label={decorative ? null : `${COACHES[id]?.name || "Coach"}, ${(MOODS[mood] || MOODS.idle).title.toLowerCase()}`} />;
}

/* A drawing can't change its face, so the moods the SVG coaches act out become motion instead: the
   character breathes, hops when hyped, droops when sleepy, and squashes when tapped. It moves inside
   a round crop, over the portrait's own plain background, so it reads as the character moving rather
   than the picture sliding. Off with reduced motion, like every animation (styles.css).
   `label` null means decorative; otherwise it's what a screen reader hears, and a tap gets a reaction. */
const MOTION = new Set(["idle", "focused", "hyped", "resting", "pr", "encourage", "sleepy", "proud"]);
export function Portrait({ src, mood = "idle", still = false, label = null }) {
  const [poke, setPoke] = useState(false);
  const delay = useRef(`${(-Math.random() * 4).toFixed(2)}s`).current; // two portraits on screen don't breathe in step
  useEffect(() => {
    if (!poke) return;
    const t = setTimeout(() => setPoke(false), 650);
    return () => clearTimeout(t);
  }, [poke]);
  const move = still ? "still" : MOTION.has(mood) ? mood : "idle";
  return (
    <span className={`portrait pf-${move}${poke ? " pf-poked" : ""}`} style={{ "--d": delay }}
      onPointerDown={label ? () => setPoke(true) : undefined} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <img src={src} alt="" draggable={false} />
    </span>
  );
}
