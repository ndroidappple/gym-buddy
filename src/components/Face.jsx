import React from "react";
import Coach from "./Coach.jsx";
import { COACHES } from "../data/coaches.js";
import { usePortrait } from "../lib/portrait.js";

/* The head coach where they're shown as a face (Today's corner, the chat header, Settings): their
   drawn portrait when the lifter has made one, else the animated coach. Everywhere else the crew stays
   the animated SVG characters. The portrait fills the round frame it sits in (see .portrait). */
export default function Face({ id, decorative, ...coach }) {
  const p = usePortrait(id);
  if (!p?.img) return <Coach id={id} decorative={decorative} {...coach} />;
  return <img className="portrait" src={p.img} alt={decorative ? "" : COACHES[id]?.name || ""} draggable={false} />;
}
