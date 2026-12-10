import React, { Suspense, lazy } from "react";

/* Liquid Glass controls for the coach chat's header and Jump to latest: real glass that bends the
   conversation scrolling under it. The kit (./index.js) loads when a chat first opens; until it's in
   they're the frosted CSS buttons they replace (styles.css: .glass-btn, .glass-group, .chat-jump),
   which work the same. A phone without WebGL2 gets the kit's own plain look.
   Tailwind only reads this folder and the kit, so the glass's classes are written here. */
const kit = () => import("./index.js");
const GlassButton = lazy(() => kit().then((m) => ({ default: m.GlassButton })));
const GlassButtonGroup = lazy(() => kit().then((m) => ({ default: m.GlassButtonGroup })));
const GlassButtonGroupItem = lazy(() => kit().then((m) => ({ default: m.GlassButtonGroupItem })));

/** A round glass button holding one icon (48px). `className`: the CSS stand-in's class. */
export function RoundGlass({ className = "glass-btn", children, ...props }) {
  return (
    <Suspense fallback={<button type="button" className={className} {...props}>{children}</button>}>
      <GlassButton size="lg" className="w-12 !px-0" {...props}>{children}</GlassButton>
    </Suspense>
  );
}

/** Related icon buttons in one body of glass (48px), a toolbar named `label`.
    `items`: [{ label, onClick, disabled, icon }]. */
export function GlassControls({ label, items }) {
  const plain = (
    <div className="glass-group" role="toolbar" aria-label={label}>
      {items.map((it) => <button key={it.label} type="button" onClick={it.onClick} disabled={it.disabled} aria-label={it.label}>{it.icon}</button>)}
    </div>
  );
  return (
    <Suspense fallback={plain}>
      <GlassButtonGroup size="lg" material="clear" aria-label={label}>
        {items.map((it) => <GlassButtonGroupItem key={it.label} className="px-0" onClick={it.onClick} disabled={it.disabled} aria-label={it.label}>{it.icon}</GlassButtonGroupItem>)}
      </GlassButtonGroup>
    </Suspense>
  );
}
