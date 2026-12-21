import React, { useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import { createPortal, flushSync } from "react-dom";
import { X, Home, TrendingUp, Settings as Gear, Utensils, Plus, Info, ChevronLeft, ArrowUpRight } from "lucide-react";
import { HELP } from "../data/help.js";
import { vibrate } from "../lib/util.js";
import { reducedMotion, usePresence, EXIT_MS, EXIT_EASE, MS, EASE } from "../lib/motion.js";
import { focusOnOpen } from "../lib/keyboard.js";
import Coach from "./Coach.jsx";

/* Keeps a sheet inside the part of the screen the keyboard leaves visible, moving once, with the
   keyboard, on one curve.

   Two things used to move: iOS slid the whole page to bring the field into view (on its own animation)
   while the sheet jumped to make up for it, so the sheet dropped and climbed back on the way up, and
   jumped and fell on the way down (Nick's recording, 2026-11-28). Now iOS doesn't slide the page for a
   field in a sheet at all (lib/keyboard.js, installNoPan), so the sheet is the only thing that moves.

   iOS reports the keyboard only once its slide has finished, so waiting for that would make the sheet
   lag a beat behind and then catch up. Instead the keyboard's height is remembered (per orientation and
   width, across launches): the moment a field is tapped, the sheet heads to where the keyboard will end,
   in step with it, and the real resize only confirms it. Closing heads straight back to the full height.

   The keyboard's height is measured against the full viewport we've seen without one, not innerHeight:
   newer iOS shrinks innerHeight along with the keyboard, so that gap is always ~0 there. And with no
   field focused the sheet always takes the full height, which also rides out iOS 26 leaving the viewport
   short after the keyboard goes (WebKit bug 297779) and the stale resizes mid-slide. */
const KB_KEY = "ironlog-kb";
const shape = () => `${window.innerWidth > window.innerHeight ? "land" : "port"}-${window.innerWidth}`;
const readKb = () => { try { return JSON.parse(localStorage.getItem(KB_KEY) || "{}"); } catch { return {}; } };
function remember(k, v) {
  try { const m = readKb(); const key = `${k}:${shape()}`; if (Math.abs((m[key] || 0) - v) < 2) return; m[key] = Math.round(v); localStorage.setItem(KB_KEY, JSON.stringify(m)); } catch {}
}
const recall = (k) => readKb()[`${k}:${shape()}`] || 0;
const KB_MIN = 120; // anything shorter than this off the bottom isn't a keyboard (the URL bar, a bar of predictions)

function useVisibleViewport(wrap) {
  // Before the first paint, so the sheet opens at the right height instead of easing into it while it slides up.
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    const el = wrap.current;
    if (!vv || !el) return;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const isField = (n) => !!n && /^(INPUT|TEXTAREA)$/.test(n.tagName) && !/^(checkbox|radio|button|submit|range|file)$/.test(n.type);
    const typing = () => touch && el.contains(document.activeElement) && isField(document.activeElement);
    let width = window.innerWidth;
    // The viewport with no keyboard: the tallest seen in this shape, remembered across sheets and launches.
    let full = Math.max(vv.height, recall("full"));
    let predicted = 0; // until when a predicted keyboard height stands, waiting for iOS to report the real one
    // --kb-h: how tall the keyboard is (0 with none), for a sheet that lets it come up over its content
    // instead of shrinking above it (the coach chat, styles.css).
    const set = (top, h, kb) => {
      el.style.setProperty("--vv-top", `${top}px`);
      el.style.setProperty("--vv-h", `${Math.round(h)}px`);
      el.style.setProperty("--kb-h", `${kb ? Math.max(0, Math.round(full - h)) : 0}px`);
      el.toggleAttribute("data-kb", kb);
    };
    const fit = () => {
      if (window.innerWidth !== width) { width = window.innerWidth; full = Math.max(vv.height, recall("full")); predicted = 0; }
      const h = vv.height;
      if (!typing()) {
        // No field: full height, always. A short viewport now is the keyboard still leaving, or stuck.
        if (h > full) { full = h; remember("full", h); }
        if (!full) full = h;
        set(vv.offsetTop, full, false);
        return;
      }
      const kb = full - h;
      if (kb >= KB_MIN) { remember("kb", kb); predicted = 0; set(vv.offsetTop, h, true); return; }
      // Typing, but iOS hasn't reported the keyboard yet: keep the prediction while it slides.
      if (predicted && Date.now() < predicted) return;
      set(vv.offsetTop, h, false); // a field with no keyboard (a hardware keyboard, or focus from code)
    };
    // A field just got focus from a tap: go where the keyboard will end, now, instead of after it lands.
    // Only after a tap: iOS focuses a field from code without showing the keyboard at all.
    let tapped = 0;
    const tap = (e) => { if (isField(e.target)) tapped = Date.now(); };
    const focusin = (e) => {
      const kb = recall("kb");
      // The stand-in that opens the keyboard with the sheet (lib/keyboard.js, focusOnOpen) came from a tap too.
      const fromTap = Date.now() - tapped < 800 || e.target.classList.contains("kb-proxy");
      if (touch && isField(e.target) && kb && fromTap && full - vv.height < KB_MIN) {
        predicted = Date.now() + 900;
        set(0, full - kb, true);
      } else fit();
    };
    // Focus left the fields (not just moved between them): the keyboard is going down. Straight to full,
    // in the same moment as the blur. Where focus is going is on the event (relatedTarget), so there's no
    // need to wait a turn to see whether another field took it: a wait the sheet sat out on the keyboard,
    // and that a check right after the blur could land in. Moving to another field in this sheet (the
    // keyboard's arrows, a tap on the next field): the keyboard stays, and focusin takes it from there.
    const focusout = (e) => {
      if (touch && isField(e.relatedTarget) && el.contains(e.relatedTarget)) return;
      predicted = 0;
      set(0, full, false);
    };
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    el.addEventListener("touchend", tap, { passive: true, capture: true });
    el.addEventListener("focusin", focusin);
    el.addEventListener("focusout", focusout);
    return () => {
      vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit);
      el.removeEventListener("touchend", tap, { capture: true });
      el.removeEventListener("focusin", focusin); el.removeEventListener("focusout", focusout);
    };
  }, [wrap]);
}

/* Leaving: a sheet's parent closes it by not rendering it any more (from many places: Save, Cancel,
   a confirm, a route change), so the sheet can't hold itself open to animate. Instead, just before
   React removes it, it leaves a copy behind that slides down while the scrim fades, then goes. */
function copyForExit(node) {
  const copy = node.cloneNode(true);
  // What cloneNode doesn't carry: scroll positions, typed text, ticks, and the camera's frame.
  const from = node.querySelectorAll("*"), to = copy.querySelectorAll("*");
  const scrolls = [];
  from.forEach((el, i) => {
    if (el.scrollTop || el.scrollLeft) scrolls.push([to[i], el.scrollTop, el.scrollLeft]);
    if (el.matches("input:not([type=file]), textarea, select")) { to[i].value = el.value; to[i].checked = el.checked; }
    if (el.tagName === "VIDEO" && el.videoWidth) {
      const c = document.createElement("canvas");
      c.width = el.videoWidth; c.height = el.videoHeight; c.className = el.className;
      c.style.cssText = "width:100%;height:100%;object-fit:cover;display:block";
      try { c.getContext("2d").drawImage(el, 0, 0); to[i].replaceWith(c); } catch {}
    }
  });
  return { copy, scrolls };
}
function playExit({ copy, scrolls }) {
  copy.classList.add("sheet-leaving");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  // Under any sheet that's opening as this one goes, so the new one is on top.
  document.body.insertBefore(copy, document.body.querySelector(":scope > .sheet-wrap"));
  for (const [el, top, left] of scrolls) { el.scrollTop = top; el.scrollLeft = left; }
  const sheet = copy.querySelector(".sheet"), scrim = copy.querySelector(".sheet-scrim");
  const at = getComputedStyle(sheet).transform; // where a drag left it, or none
  const opts = { duration: EXIT_MS + 20, easing: EXIT_EASE, fill: "forwards" };
  sheet.animate([{ transform: at === "none" ? "translateY(0)" : at }, { transform: "translateY(100%)" }], opts)
    .finished.catch(() => {}).then(() => copy.remove());
  scrim?.animate([{ opacity: getComputedStyle(scrim).opacity }, { opacity: 0 }], opts);
  setTimeout(() => copy.remove(), EXIT_MS + 400); // in case the animation never reports back
}
function useExitCopy(wrap) {
  const pending = useRef(null);
  useLayoutEffect(() => {
    // StrictMode (dev) unmounts and remounts once on open: that's not a close, so drop its copy.
    if (pending.current) pending.current.cancelled = true;
    const node = wrap.current;
    return () => {
      // Layout cleanup runs while the sheet is still in the page, scrolled where it was.
      if (!node?.isConnected || reducedMotion() || !node.animate) return;
      const job = { cancelled: false, snap: copyForExit(node) };
      pending.current = job;
      queueMicrotask(() => { if (!job.cancelled) playExit(job.snap); });
    };
  }, [wrap]);
}

/* Drag down to close, from the grab bar and header, or from the content when it's scrolled to the
   top. Text fields, sliders and charts keep their own gestures. Far enough or fast enough closes;
   otherwise it springs back. Touch only: a mouse has the ✕, Escape and the scrim.
   `headOnly` (chats): only the grab bar and header drag. A swipe down through a conversation is
   reading back or putting the keyboard away, and closing it by accident loses your place. */
const DRAG_START = 8, DRAG_CLOSE = 140, FLICK = 0.5; // px, px, px/ms
function useDragToClose(sheetRef, wrapRef, close, headOnly, expand = { current: null }) {
  useEffect(() => {
    const sheet = sheetRef.current, wrap = wrapRef.current;
    const scrim = wrap?.querySelector(".sheet-scrim");
    if (!sheet || !wrap) return;
    let g = null;
    const settle = () => {
      const at = sheet.style.transform;
      sheet.style.transform = "";
      if (scrim) scrim.style.opacity = "";
      if (at && !reducedMotion()) sheet.animate([{ transform: at }, { transform: "translateY(0)" }], { duration: MS.sheet, easing: EASE.sheet });
    };
    const start = (e) => {
      g = null;
      if (e.touches.length !== 1) return;
      const t = e.target;
      if (t.closest("input, textarea, select, [contenteditable], .scrub, [data-no-drag]")) return;
      if (headOnly && !t.closest(".sheet-grab, .sheet-head")) return;
      for (let el = t; el && el !== sheet; el = el.parentElement) if (el.scrollTop > 0) return; // scroll back up first
      const p = e.touches[0];
      g = { x: p.clientX, y: p.clientY, dy: 0, on: null, trail: [] };
    };
    const move = (e) => {
      if (!g || g.on === false) return;
      const p = e.touches[0];
      if (g.on === null) {
        const dx = p.clientX - g.x, dy = p.clientY - g.y;
        if (Math.hypot(dx, dy) < DRAG_START) return;
        // Up, on a sheet open half way: it opens the rest of the way instead.
        if (dy < 0 && -dy > Math.abs(dx) && expand.current) { expand.current(); g.on = false; return; }
        g.on = dy > 0 && dy > Math.abs(dx);
        if (!g.on) return;
        g.y += DRAG_START; // the dead zone doesn't count, so the sheet doesn't jump when it starts following
        sheet.classList.add("dragging");
      }
      e.preventDefault(); // the page and the sheet's content stay put while the sheet moves
      g.dy = Math.max(0, p.clientY - g.y);
      sheet.style.transform = `translateY(${g.dy}px)`;
      if (scrim) scrim.style.opacity = String(1 - Math.min(1, g.dy / sheet.offsetHeight));
      g.trail.push([p.clientY, e.timeStamp]);
      if (g.trail.length > 5) g.trail.shift();
    };
    const end = (e) => {
      const d = g;
      g = null;
      if (!d?.on) return;
      e.stopPropagation(); // a drag isn't also a tap or a swipe for what's inside (the help cards)
      sheet.classList.remove("dragging");
      const [a, b] = [d.trail[0], d.trail[d.trail.length - 1]];
      const speed = a && b && b[1] > a[1] ? (b[0] - a[0]) / (b[1] - a[1]) : 0;
      if (e.type === "touchend" && (d.dy > Math.min(DRAG_CLOSE, sheet.offsetHeight * 0.35) || (speed > FLICK && d.dy > 24))) {
        flushSync(() => close.current()); // closed now, so the exit copy starts from where the finger let go
        if (sheet.isConnected) settle(); // the parent kept it open after all
      } else settle();
    };
    sheet.addEventListener("touchstart", start, { passive: true });
    sheet.addEventListener("touchmove", move, { passive: false });
    sheet.addEventListener("touchend", end);
    sheet.addEventListener("touchcancel", end);
    return () => {
      sheet.removeEventListener("touchstart", start);
      sheet.removeEventListener("touchmove", move);
      sheet.removeEventListener("touchend", end);
      sheet.removeEventListener("touchcancel", end);
    };
  }, [sheetRef, wrapRef, close, headOnly]);
}

/** Fired when a sheet opens, so a toast about what came before can step aside (App.jsx). */
export const SHEET_OPEN = "gymbuddy-sheet-open";

/** `lead`: something shown before the title in the header, e.g. a chat's coach; `actions`: buttons
    before the close button. `focusField`: false
    keeps the keyboard down on open (a chat you open to read), instead of focusing the first field.
    `dragFromHead`: closes by dragging the grab bar or header only, not the content (chats).
    `detent`: opens half way, over a screen that stays in view (a lift's history mid-workout); dragging
    it up, scrolling, tapping the grab bar or tabbing into it opens the rest of the way. */
/* Open sheets, newest last. Sheets can stack (Add food over the alcohol sheet, renaming a saved food
   inside Add food): only the top one answers Escape, and the page behind stays locked until the last closes. */
const openSheets = [];

export function Sheet({ title, sub, lead, actions, head, onClose, children, labelledBy = "sheet-title", className = "", focusField = true, dragFromHead = false, detent = false }) {
  const ref = useRef(null);
  const wrap = useRef(null);
  useVisibleViewport(wrap);
  useExitCopy(wrap);
  const close = useRef(onClose);
  close.current = onClose;
  const [expanded, setExpanded] = useState(!detent);
  const expand = useRef(null);
  expand.current = expanded ? null : () => setExpanded(true);
  useDragToClose(ref, wrap, close, dragFromHead, expand);
  useEffect(() => {
    const prev = document.activeElement;
    const first = focusField ? ref.current?.querySelector("input, textarea") : null;
    // On an iPhone, a field focused while the sheet slides in made iOS slide the page too (lib/keyboard.js).
    if (first) focusOnOpen(first, wrap.current, ref.current); else ref.current?.focus();
    const me = {};
    openSheets.push(me);
    const onKey = (e) => {
      if (openSheets[openSheets.length - 1] !== me) return;
      if (e.key === "Escape") { close.current(); return; }
      // aria-modal says the page behind is out of reach; Tab keeps to that too, wrapping at either end.
      if (e.key === "Tab" && ref.current) {
        const all = [...ref.current.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')]
          .filter((el) => !el.disabled && el.offsetParent !== null);
        if (!all.length) { e.preventDefault(); ref.current.focus(); return; }
        const first = all[0], last = all[all.length - 1], at = document.activeElement;
        if (e.shiftKey && (at === first || !ref.current.contains(at))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (at === last || !ref.current.contains(at))) { e.preventDefault(); first.focus(); }
      }
    };
    addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    dispatchEvent(new Event(SHEET_OPEN));
    return () => {
      removeEventListener("keydown", onKey);
      openSheets.splice(openSheets.indexOf(me), 1);
      if (!openSheets.length) document.body.style.overflow = "";
      // Back to what opened it, where it is: the page was locked while the sheet was up, so there's
      // nothing to scroll to, and a plain focus() could jolt it (it did in dev, where React runs this
      // cleanup once right after the sheet opens, moving the page behind a sheet that hadn't closed).
      prev?.focus?.({ preventScroll: true });
    };
  }, []);
  // Portalled to <body>: a sheet opened from a sticky header would otherwise sit under the tab bar.
  return createPortal((
    <div className="sheet-wrap" ref={wrap} onClick={onClose}>
      <div className="sheet-scrim" aria-hidden="true" />
      <div className={"sheet " + className + (detent ? " sheet-detent" + (expanded ? " expanded" : "") : "")} role="dialog" aria-modal="true" aria-labelledby={labelledBy} ref={ref} tabIndex={-1}
        onClick={(e) => e.stopPropagation()} onWheel={expanded ? undefined : (e) => { if (e.deltaY > 0) setExpanded(true); }}
        onFocus={expanded ? undefined : (e) => { if (e.target.closest(".sheet-body")) setExpanded(true); }}>
        {expanded ? <div className="sheet-grab" aria-hidden="true" />
          : <button type="button" className="sheet-grab-btn" onClick={() => setExpanded(true)} aria-label="Show all"><span className="sheet-grab" aria-hidden="true" /></button>}
        {/* `head` replaces the standard header (it must hold the element `labelledBy` names). */}
        {head ? <div className="sheet-head">{head}</div> : <div className="sheet-head">
          {lead}
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 className="sheet-title" id={labelledBy}>{title}</h2>
            {sub && <p className="sheet-sub">{sub}</p>}
          </div>
          {actions}
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </div>}
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  ), document.body);
}

/**
 * The bar at the top of a screen, the iOS way: the screen's large title sits in the page under it and
 * scrolls away; as it slides up under the bar it fades out, and a small copy fades in at the bar's
 * center. Content passing under the bar is frosted out by a soft edge instead of meeting a hard line.
 *
 * `title` is the small copy (hidden from screen readers: the large title is the heading). `lead` is
 * what sits on the left (a back button), `trail` the right (Info, actions). The large title is whatever
 * on the screen carries `data-large-title` (LargeTitle, or a heading in the body); with none, the small
 * title just shows.
 */
export function NavBar({ title, lead, trail }) {
  const bar = useRef(null), small = useRef(null);
  useCollapsingTitle(bar, small);
  return (
    <header ref={bar} className="top nav">
      <div className="nav-lead">{lead}</div>
      <div ref={small} className="nav-title" aria-hidden="true">{title}</div>
      <div className="nav-trail">{trail}</div>
    </header>
  );
}

/**
 * The screen's large title, between the NavBar and the body. Tab screens: the big size, `inline`, in the
 * same row as the bar's buttons at rest (iOS 26's tab roots), so the screen starts as tight as it was.
 * Drill-ins: the detail size, on its own row under the back button.
 */
export function LargeTitle({ children, detail, inline, ...rest }) {
  return <h1 data-large-title className={"large-title " + (detail ? "detail-title" : "page-title") + (inline ? " inline" : "")} {...rest}>{children}</h1>;
}

const smooth = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
/* Ties the two titles to the scroll, frame by frame, so they move with the finger rather than on a timer.
   Progress is how far the page has scrolled past the large title's own height: 0 at rest, 1 once it's gone.
   The large title fades over that whole slide; the small one waits until the large one is mostly gone,
   then fades in while rising a few pixels into place, so the two never read as two titles at once.
   Styles go straight onto the two elements: a custom property on the screen would restyle all of it on
   every frame. */
function useCollapsingTitle(barRef, smallRef) {
  useLayoutEffect(() => {
    const bar = barRef.current, small = smallRef.current;
    if (!bar || !small) return;
    const screen = bar.closest(".screen") || document.body;
    let title = null, raf = 0, lastP = -1, lastEdge = null;
    const update = () => {
      raf = 0;
      // The edge only shows once something can be under it, so it never frosts the large title at rest.
      const edge = window.scrollY > 0.5;
      if (edge !== lastEdge) { bar.toggleAttribute("data-edge", edge); lastEdge = edge; }
      if (!title?.isConnected) title = screen.querySelector("[data-large-title]");
      // Counted from where the title starts going under the bar: at once for one that starts in the bar's
      // row (inline), only once it reaches the bar for one further down the page.
      let p = 1;
      if (title) {
        const r = title.getBoundingClientRect(), y = window.scrollY;
        const start = Math.max(0, r.top + y - bar.getBoundingClientRect().bottom);
        p = r.height ? clamp01((y - start) / r.height) : 1;
      }
      if (Math.abs(p - lastP) < 0.002) return;
      lastP = p;
      if (title) title.style.opacity = p ? String(1 - smooth(clamp01(p / 0.9))) : "";
      const q = smooth(clamp01((p - 0.55) / 0.45));
      small.style.opacity = String(q);
      small.style.transform = q < 1 ? `translateY(${((1 - q) * 6).toFixed(2)}px)` : "";
      small.style.visibility = q ? "visible" : "hidden";
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    // Content that loads in after the bar (a title that appears with data) moves the title without a scroll.
    const ro = new ResizeObserver(queue);
    ro.observe(screen);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
      ro.disconnect();
    };
  }, [barRef, smallRef]);
}

/**
 * A menu that grows out of the button that opened it, the way iOS 26's glass menus do: the button's
 * pill swells into the bubble (a quick spring with a little give) while the options sharpen from a
 * blur, and closing shrinks it straight back into the button. For a short list of one-tap choices,
 * where a sheet from the bottom would be a long trip for one tap.
 *
 * `anchor` is a ref to the button (hidden while the menu is open: the menu *is* the button, grown).
 * With `beside`, the anchor is a row that was held instead, iOS's context menu: the row stays in view,
 * lit, and the menu springs open from its edge just below it (above it, near the bottom of the screen).
 * The children are the options: buttons with role="menuitem" or "menuitemradio" (aria-checked) and
 * className="menu-item". `label` heads it (and names it); `caption` is a quiet line under that.
 * A tap outside, a scroll or Escape closes it; arrow keys move between options.
 */
const MENU_CLOSE_MS = 170;
export function PopMenu({ open, anchor, onClose, label, caption, beside = false, children }) {
  const [shown, leaving] = usePresence(open || null, MENU_CLOSE_MS);
  const bubble = useRef(null), inner = useRef(null), running = useRef([]);
  const close = useRef(onClose);
  close.current = onClose;
  const stop = () => { running.current.forEach((a) => a.cancel()); running.current = []; };
  const items = () => [...(inner.current?.querySelectorAll('[role^="menuitem"]:not(:disabled)') || [])];

  // Opening: place the bubble beside the button (over it, aligned to its nearer edges), then grow it
  // out of the button's own rectangle and corner radius.
  useLayoutEffect(() => {
    const b = bubble.current, el = inner.current, a = anchor.current;
    if (!shown || leaving || !b || !el || !a) return;
    stop();
    const r = a.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.visualViewport?.height || window.innerHeight, edge = 12;
    const w = Math.min(300, vw - edge * 2);
    el.style.width = `${w}px`;
    const h = el.offsetHeight;
    const right = !beside && r.left + r.width / 2 > vw / 2;
    const left = Math.min(Math.max(edge, right ? r.right - w : r.left), vw - edge - w);
    const gap = beside ? 8 : 0;
    // Below it if it fits; otherwise upward (over the button, or above the held row); else as near as fits.
    const below = beside ? r.bottom + gap : r.top;
    const up = below + h > vh - edge && (beside ? r.top - gap : r.bottom) - h >= edge;
    const top = up ? (beside ? r.top - gap : r.bottom) - h : Math.max(edge, Math.min(below, vh - edge - h));
    b.dataset.x = right ? "right" : "left";
    b.dataset.y = up ? "bottom" : "top";
    Object.assign(b.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` });
    if (beside) a.dataset.menuOpen = "";
    else { a.style.transition = "opacity 90ms ease-out"; a.style.opacity = "0"; }
    const focusFirst = () => (el.querySelector('[aria-checked="true"]') || items()[0])?.focus({ preventScroll: true });
    if (reducedMotion()) { focusFirst(); return; }
    if (beside) {
      // Springs out of the row's edge nearest it, the options sharpening as it lands.
      b.style.transformOrigin = `${Math.min(Math.max(r.left + 28 - left, 0), w)}px ${up ? "100%" : "0%"}`;
      running.current = [
        b.animate([{ transform: "scale(.4)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: MS.morph, easing: EASE.morph }),
        el.animate([{ opacity: 0, filter: "blur(3px)" }, { opacity: 1, filter: "blur(0px)" }], { duration: 200, delay: 20, easing: "cubic-bezier(.2, .8, .3, 1)", fill: "backwards" }),
      ];
      focusFirst();
      return;
    }
    // It starts as the button: its shape and its fill, which turns to glass as it grows.
    const btn = getComputedStyle(a), glass = getComputedStyle(b).backgroundColor;
    running.current = [
      b.animate([
        { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: btn.borderTopLeftRadius },
        { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px`, borderRadius: "24px" },
      ], { duration: MS.morph, easing: EASE.morph }),
      b.animate([{ backgroundColor: btn.backgroundColor }, { backgroundColor: glass }], { duration: 160, easing: "ease-out" }),
      // A light blur and scale: enough to read as sharpening, not so much the options are a smear
      // for the first frames (and a heavy filter over the glass costs frames on iPhone).
      el.animate([{ opacity: 0, filter: "blur(3px)", transform: "scale(.97)" }, { opacity: 1, filter: "blur(0px)", transform: "none" }],
        { duration: 220, delay: 30, easing: "cubic-bezier(.2, .8, .3, 1)", fill: "backwards" }),
    ];
    focusFirst();
  }, [shown, leaving, anchor, beside]);

  // Closing: back into the button, quicker than it came, and the button fades back in as it lands.
  useLayoutEffect(() => {
    const b = bubble.current, el = inner.current, a = anchor.current;
    if (!leaving || !b || !el) return;
    stop();
    if (a && b.contains(document.activeElement)) a.focus({ preventScroll: true });
    if (!a || !a.isConnected) { running.current = [b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" })]; return; }
    if (beside) {
      delete a.dataset.menuOpen;
      running.current = [b.animate([{ transform: "none", opacity: 1 }, { transform: "scale(.6)", opacity: 0 }], { duration: 150, easing: "cubic-bezier(.4, 0, .6, 1)", fill: "forwards" })];
      return;
    }
    const r = a.getBoundingClientRect(), now = b.getBoundingClientRect();
    running.current = [
      b.animate([
        { left: `${now.left}px`, top: `${now.top}px`, width: `${now.width}px`, height: `${now.height}px`, borderRadius: "24px", opacity: 1 },
        { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: getComputedStyle(a).borderTopLeftRadius, opacity: 0.6 },
      ], { duration: MENU_CLOSE_MS, easing: "cubic-bezier(.4, 0, .3, 1)", fill: "forwards" }),
      el.animate([{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(3px)" }], { duration: 110, easing: "ease-in", fill: "forwards" }),
    ];
    const t = setTimeout(() => { a.style.transition = "opacity 120ms ease-out"; a.style.opacity = ""; }, MENU_CLOSE_MS - 90);
    return () => clearTimeout(t);
  }, [leaving, anchor, beside]);

  // Gone (or the screen changed under it): the button is back however it ended.
  useEffect(() => {
    if (shown) return;
    const a = anchor.current;
    if (a) { a.style.opacity = ""; delete a.dataset.menuOpen; }
  }, [shown, anchor]);
  useEffect(() => () => { const a = anchor.current; if (a) { a.style.opacity = ""; delete a.dataset.menuOpen; } }, [anchor]);

  // Scrolling the page moves the button out from under it: close, as iOS does. Only once it has really
  // moved, so a scroll still coasting when Change was tapped, or a nudge to show an option, doesn't.
  useEffect(() => {
    if (!shown || leaving) return;
    const from = window.scrollY;
    const shut = () => close.current();
    const moved = () => { if (Math.abs(window.scrollY - from) > 12) shut(); };
    window.addEventListener("scroll", moved, { passive: true });
    window.addEventListener("resize", shut);
    return () => { window.removeEventListener("scroll", moved); window.removeEventListener("resize", shut); };
  }, [shown, leaving]);

  if (!shown) return null;
  const onKeyDown = (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    const go = (n) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus(); };
    if (e.key === "Escape") { e.preventDefault(); close.current(); }
    else if (e.key === "Tab") close.current();
    else if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i < 0 ? -1 : i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
  };
  return createPortal(
    <>
      {/* A tap anywhere else closes it and goes no further, so a stray tap can't also press what's under it. */}
      <div className={"pop-catch" + (leaving ? " leaving" : "")} onPointerDown={(e) => { e.preventDefault(); close.current(); }} aria-hidden="true" />
      <div ref={bubble} className={"pop-menu" + (leaving ? " leaving" : "")} onKeyDown={onKeyDown}>
        <div ref={inner} className="pop-menu-in" role="menu" aria-label={label}>
          {(label || caption) && (
            <div className="pop-menu-head" role="presentation">
              {label && <span className="pop-menu-title">{label}</span>}
              {caption && <span className="pop-menu-cap detail">{caption}</span>}
            </div>
          )}
          {children}
        </div>
      </div>
    </>,
    document.body,
  );
}

/**
 * A tab's title that is also its view switch: "Day  Trends" in display type, the current view in ink with
 * a bar under it, the other in grey. The tab's name stays the page heading for screen readers (`title`),
 * since the tab bar already shows it on screen. `options`: [{ key, text, count? }].
 */
export function TitleSwitch({ title, label, options, value, onPick }) {
  return (
    <>
      <h1 className="sr-only">{title}</h1>
      <div className="title-switch" data-help="views" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.key} type="button" aria-pressed={value === o.key} onClick={() => onPick(o.key)}>
            {o.text}{o.count != null && <span className="title-count"> · {o.count}</span>}
          </button>
        ))}
      </div>
    </>
  );
}

/** Text with [Name] marked as an inline chip, so anything you can see or tap in the app stands out. */
function HelpText({ text }) {
  return text.split(/(\[[^\]]+\])/).map((part, i) =>
    part.startsWith("[") ? <span key={i} className="help-chip inline">{part.slice(1, -1)}</span> : part);
}

/* Points at a part of the screen: scrolls it into view and pulses a ring around it. */
function spotlight(el) {
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("help-spot");
  void el.offsetWidth; // restart the pulse if it's already running
  el.classList.add("help-spot");
  setTimeout(() => el.classList.remove("help-spot"), 2400);
}

/** The (i) in a screen's header: a short tap-through, one feature per card. A feature that's on
    screen gets a "Show me" chip that closes the sheet and points at it. */
export function InfoButton({ screen }) {
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const swipe = useRef(null);
  const h = HELP[screen];
  if (!h) return null;
  const steps = h.steps;
  const step = steps[i];
  const last = i === steps.length - 1;
  const target = open && step.spot ? document.querySelector(`[data-help="${step.spot}"]`) : null;
  const close = () => { setOpen(false); setI(0); };
  const show = (e) => { e.stopPropagation(); close(); requestAnimationFrame(() => spotlight(target)); };
  const next = () => (last ? close() : setI(i + 1));
  const back = () => i > 0 && setI(i - 1);
  // The whole card is the tap target, like stories (and the week in review): the left 30% goes back,
  // the rest goes on, and a swipe works either way. On the first card, with nothing behind it, any tap goes on.
  const onTouchStart = (e) => { swipe.current = { x: e.touches[0].clientX, moved: false }; };
  const onTouchEnd = (e) => {
    const dx = e.changedTouches[0].clientX - (swipe.current?.x ?? 0);
    if (Math.abs(dx) < 40) return;
    swipe.current.moved = true; // the click that follows a swipe isn't a tap
    dx < 0 ? next() : back();
  };
  const onTap = (e) => {
    if (swipe.current?.moved) { swipe.current.moved = false; return; }
    const r = e.currentTarget.getBoundingClientRect();
    if (i > 0 && e.clientX - r.left < r.width * 0.3) back(); else next();
  };
  const { Icon } = step;
  return (
    <>
      <button className="icon-btn info-btn" onClick={() => setOpen(true)} aria-label={`About ${h.title}`}><Info size={20} strokeWidth={2.4} /></button>
      {open && (
        <Sheet title={h.title} sub={`${i + 1} of ${steps.length}`} onClose={close} labelledBy="info-title" className="help-sheet">
          <div className="help-tap" onClick={onTap} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="help-card" key={i} aria-live="polite">
            {target ? (
              <button type="button" className="help-chip" onClick={show} aria-label={`${step.name}: show me`}>
                <Icon size={18} strokeWidth={2.6} aria-hidden="true" />{step.name}
                <span className="help-show">Show me<ArrowUpRight size={14} strokeWidth={3} aria-hidden="true" /></span>
              </button>
            ) : (
              <span className="help-chip"><Icon size={18} strokeWidth={2.6} aria-hidden="true" />{step.name}</span>
            )}
            <p className="help-text"><HelpText text={step.text} /></p>
          </div>
          <div className="help-dots" aria-hidden="true">
            {steps.map((_, j) => <span key={j} className={j === i ? "on" : ""} />)}
          </div>
          <p className="help-hint" aria-hidden="true">{i === 0 ? "Tap anywhere for next" : last ? "Tap to finish, or left to go back" : "Tap for next, or left to go back"}</p>
          </div>
          <div className="btn-row help-nav">
            {i > 0 && <button type="button" className="btn btn-ghost help-back" onClick={back} aria-label="Back"><ChevronLeft size={20} strokeWidth={2.8} /></button>}
            <button type="button" className="btn btn-ink" onClick={next}>{last ? "Got it" : "Next"}</button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/** `danger` (the default) is for deletes and resets; pass false for a confirm that loses nothing. */
export function ConfirmSheet({ title, body, confirm, onConfirm, onClose, danger = true }) {
  return (
    <Sheet title={title} sub={body} onClose={onClose} labelledBy="confirm-title" className="keep-sub">
      <div className="btn-row">
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className={"btn " + (danger ? "btn-danger" : "btn-ink")} onClick={() => { onConfirm(); onClose(); }}>{confirm}</button>
      </div>
    </Sheet>
  );
}

const TOAST_SLOP = 6, TOAST_FLING = 44;
export function Toast({ toast, onDismiss, raised }) {
  // Slides down and fades when it times out or Undo is tapped; a new message rises in its place.
  // A tap anywhere but Undo puts it away, and so does a swipe down or to either side, which it follows.
  const [t, leaving] = usePresence(toast);
  const g = useRef(null);
  const down = (e) => {
    if (e.target.closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    g.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, on: false };
  };
  const move = (e) => {
    const d = g.current;
    if (!d || d.id !== e.pointerId) return;
    d.dx = e.clientX - d.x;
    d.dy = Math.max(0, e.clientY - d.y); // down only: up has nowhere to go
    if (!d.on && Math.max(Math.abs(d.dx), d.dy) < TOAST_SLOP) return;
    const el = e.currentTarget;
    if (!d.on) { d.on = true; el.style.animation = "none"; el.style.transition = "none"; }
    el.style.transform = `translate(${d.dx}px, ${d.dy}px)`;
    el.style.opacity = String(1 - Math.min(0.6, Math.max(Math.abs(d.dx), d.dy) / 200));
  };
  const up = (e) => {
    const d = g.current;
    if (!d || d.id !== e.pointerId) return;
    g.current = null;
    const el = e.currentTarget;
    if (!d.on) { if (e.type === "pointerup") onDismiss(); return; } // a tap
    const side = Math.abs(d.dx) > d.dy;
    if (e.type === "pointerup" && Math.max(Math.abs(d.dx), d.dy) > TOAST_FLING) {
      // Off the way it was thrown, over the same time usePresence keeps it around.
      el.style.transition = reducedMotion() ? "none" : `transform ${EXIT_MS}ms ${EXIT_EASE}, opacity ${EXIT_MS}ms ${EXIT_EASE}`;
      el.style.transform = side ? `translateX(${Math.sign(d.dx) * (el.offsetWidth + 40)}px)` : `translateY(${d.dy + 60}px)`;
      el.style.opacity = "0";
      onDismiss();
    } else {
      el.style.transition = `transform ${MS.slide}ms ${EASE.slide}, opacity ${MS.slide}ms ${EASE.slide}`;
      el.style.transform = el.style.opacity = "";
    }
  };
  return (
    <div aria-live="polite" className="sr-live">
      {t && (
        <div key={t.at} className={"toast" + (raised ? " raised" : "") + (leaving ? " leaving" : "")} role="status" inert={leaving ? "" : undefined}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <span className="msg">{t.msg}</span>
          {t.undo && <button onClick={() => { t.undo(); onDismiss(); }}>Undo</button>}
        </div>
      )}
    </div>
  );
}

const ALL_TABS = [
  { key: "today", label: "Today", Icon: Home },
  { key: "nutrition", label: "Nutrition", Icon: Utensils }, // unless hidden in Settings (prefs.nutritionTab)
  { key: "progress", label: "Progress", Icon: TrendingUp },
  { key: "settings", label: "Settings", Icon: Gear },
];

/* Tab bar. Switches on finger-down, not on release: a tap snaps the pill to the nearest tab. Hold
   (or clearly slide) and the pill follows the finger, opening each tab you cross. Tab switches replace the
   history entry, so the back gesture never replays a string of tab taps.
   The active tab gets a wider column so its label has room inside the pill. The columns switch at
   once and each tab glides from where it was with a transform, so nothing re-lays out mid-move.
   Tab geometry is computed from the bar's width, not measured, so the pill always knows where to land. */
const TAB_PAD = 7, TAB_GAP = 4, ACTIVE_FR = 2; // keep in sync with .tabbar padding and gap
const HOLD_MS = 120, DRAG_SLOP = 8, HELD_SLOP = 3; // hold time / finger travel (px, without and with a hold) before the pill follows the finger
function tabGeometry(TABS, navW, idx) {
  const unit = (navW - 2 * TAB_PAD - TAB_GAP * (TABS.length - 1)) / (TABS.length - 1 + ACTIVE_FR);
  let left = TAB_PAD;
  return TABS.map((_, i) => {
    const width = i === idx ? unit * ACTIVE_FR : unit;
    const g = { left, width };
    left += width + TAB_GAP;
    return g;
  });
}

export function TabBar({ active, onSelect, nutrition = false }) {
  const TABS = ALL_TABS.filter((t) => t.key !== "nutrition" || nutrition);
  const nav = useRef(null);
  const [navW, setNavW] = useState(0);
  const [drag, setDrag] = useState(null); // pill centre x while a finger is down
  // The tab just picked, shown at once: the route (and the new screen) catch up a frame or more later.
  // Dragging across tabs picks each one on the way, so the route may land on those first.
  const [picked, setPicked] = useState(null); // { key, from: active tab before picking, via: tabs picked since }
  const live = !!picked && (picked.from === active || picked.via.includes(active));
  const shown = live ? picked.key : active;
  useEffect(() => { if (picked && (!live || active === picked.key)) setPicked(null); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const idx = Math.max(0, TABS.findIndex((t) => t.key === shown));
  const geo = navW ? tabGeometry(TABS, navW, idx) : null;

  useLayoutEffect(() => {
    const measure = () => setNavW(nav.current.clientWidth);
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);

  const keyAt = (x) => {
    const px = x - nav.current.getBoundingClientRect().left;
    const i = geo ? geo.findIndex((t) => px < t.left + t.width + TAB_GAP / 2) : 0;
    return TABS[i < 0 ? TABS.length - 1 : i].key;
  };
  // The pill commits on its own first, so it moves even while the new screen is still rendering.
  const pick = (key) => {
    if (key === shown) return;
    flushSync(() => setPicked({ key, from: live ? picked.from : active, via: live ? [...picked.via, key] : [key] }));
    onSelect(key);
    vibrate(6);
  };

  // A tap snaps the pill to the tab under the finger. Free dragging starts once the finger clearly
  // travels, or travels at all after a short hold, so a slightly wobbly tap never drags the pill.
  // A hold alone changes nothing on screen: a long tap on the current tab leaves it be.
  const press = useRef(null); // { startX, x, timer, held, dragging } while a finger is down
  const relX = (clientX) => clientX - nav.current.getBoundingClientRect().left;
  const startDrag = () => { const p = press.current; if (!p) return; clearTimeout(p.timer); p.dragging = true; setDrag(relX(p.x)); vibrate(4); };
  const down = (e) => {
    if (e.button > 0) return;
    nav.current.setPointerCapture(e.pointerId);
    if (press.current) clearTimeout(press.current.timer);
    const p = { id: e.pointerId, startX: e.clientX, x: e.clientX, held: false, dragging: false };
    p.timer = setTimeout(() => { p.held = true; }, HOLD_MS);
    press.current = p;
    pick(keyAt(e.clientX));
  };
  const move = (e) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return; // ignore other fingers and a hovering mouse
    p.x = e.clientX;
    if (!p.dragging) { if (Math.abs(e.clientX - p.startX) < (p.held ? HELD_SLOP : DRAG_SLOP)) return; startDrag(); }
    setDrag(relX(e.clientX));
    pick(keyAt(e.clientX));
  };
  const up = (e) => {
    if (!press.current || e.pointerId !== press.current.id) return;
    clearTimeout(press.current.timer);
    press.current = null;
    setDrag(null);
  };
  useEffect(() => () => { if (press.current) clearTimeout(press.current.timer); }, []);

  // Each tab glides from where it was showing (mid-glide too) to its new column. While a finger
  // drags the pill, the columns just snap, so the tabs keep still under it.
  const tabEls = useRef([]);
  const tabX = useRef(null); // tab centres and active tab in the last layout
  useLayoutEffect(() => {
    const els = tabEls.current.slice(0, TABS.length);
    const xs = els.map((el) => el.offsetLeft + el.offsetWidth / 2);
    const before = tabX.current;
    tabX.current = { xs, idx };
    // Only a change of tab glides: a resize or the Nutrition tab coming and going just lays out.
    if (!before || before.idx === idx || before.xs.length !== xs.length || drag != null || reducedMotion()) return;
    els.forEach((el, i) => {
      const moving = el.getAnimations().find((a) => a.id === "tab-glide");
      const now = moving ? new DOMMatrix(getComputedStyle(el).transform).m41 : 0;
      moving?.cancel();
      const dx = before.xs[i] + now - xs[i];
      if (Math.abs(dx) < 0.5) return;
      el.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { id: "tab-glide", duration: MS.snap, easing: EASE.snap });
    });
  }, [idx, navW, TABS.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const g = geo?.[idx];
  const w = g?.width || 0;
  const maxX = geo ? geo[geo.length - 1].left : 0;
  const x = drag != null && geo ? Math.min(maxX, Math.max(geo[0].left, drag - w / 2)) : g?.left || 0;
  return (
    <nav className={"tabbar" + (drag != null ? " dragging" : "")} aria-label="Main" ref={nav}
      style={{ gridTemplateColumns: TABS.map((_, i) => (i === idx ? `${ACTIVE_FR}fr` : "1fr")).join(" ") }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
      {g && <span className="tab-pill" aria-hidden="true" style={{ width: w, transform: `translateX(${x}px)` }} />}
      {TABS.map(({ key, label, Icon }, i) => (
        <a key={key} ref={(el) => { tabEls.current[i] = el; }} className="tab" href={`#/${key}`} aria-current={shown === key ? "page" : undefined}
          // Pointer input already switched on press; this handles keyboard activation only.
          onClick={(e) => { e.preventDefault(); if (e.detail === 0) pick(key); }}>
          <Icon size={21} strokeWidth={2.4} aria-hidden="true" />
          <span className="tab-label">{label}</span>
        </a>
      ))}
    </nav>
  );
}

export function Boot() {
  return (
    <div className="boot" role="status" aria-label="Loading GymBuddy">
      <div className="plates" aria-hidden="true"><i /><i /><i /><i /></div>
      <div className="wordmark">GymBuddy</div>
    </div>
  );
}

export function Trend({ pct, help }) {
  if (pct == null) return <span className="trend flat" data-help={help}>baseline</span>;
  if (Math.abs(pct) < 1) return <span className="trend flat" data-help={help}>— {Math.abs(pct).toFixed(1)}%</span>;
  return <span className={"trend" + (pct < 0 ? " flat" : "")} data-help={help}>{pct > 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}%</span>;
}

export function Sparkline({ values }) {
  if (values.length < 2) return <svg className="spark" aria-hidden="true" />;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 72, 26 - ((v - min) / span) * 24]);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg className="spark" viewBox="0 0 72 28" aria-hidden="true">
      <polyline points={pts.map((p) => p.join(",")).join(" ")} style={{ fill: "none", stroke: "var(--day, var(--ink))", strokeWidth: 3.5, strokeLinejoin: "round", strokeLinecap: "round" }} />
      <circle cx={lx} cy={ly} r="3.5" style={{ fill: "var(--day, var(--ink))" }} />
    </svg>
  );
}

function niceTicks(min, max, count = 4) {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const t = [];
  for (let v = lo; v <= hi + step / 2; v += step) t.push(Math.round(v * 100) / 100);
  return t;
}

/* Press and hold a chart to read it: after a short hold the nearest point is picked, and sliding
   the finger scrubs along the line. A quick swipe still scrolls the page. A mouse just hovers.
   xs are the points' x positions in the SVG's viewBox, W its width. */
const SCRUB_HOLD_MS = 250, SCRUB_SLOP = 10;
export function useScrub(xs, W, onRelease) {
  const [idx, setIdx] = useState(null);
  const ref = useRef(null);
  const [el, setEl] = useState(null); // the chart can mount after the hook (e.g. once a second weigh-in lands)
  const press = useRef(null); // { id, x0, y0, active, timer } while a finger is down
  const last = useRef(null);
  const swallowClick = useRef(false);
  const nearest = (clientX) => {
    const r = ref.current.getBoundingClientRect();
    const vx = ((clientX - r.left) / r.width) * W;
    return xs.reduce((b, x, i) => (Math.abs(x - vx) < Math.abs(xs[b] - vx) ? i : b), 0);
  };
  const show = (i) => { if (last.current !== i) vibrate(4); last.current = i; setIdx(i); };
  const end = () => {
    const p = press.current;
    if (!p) return;
    clearTimeout(p.timer);
    press.current = null;
    if (p.active) { swallowClick.current = true; setTimeout(() => { swallowClick.current = false; }, 400); onRelease?.(last.current); }
    last.current = null;
    setIdx(null);
  };
  // Once the hold has picked up, the finger belongs to the chart: stop the page from scrolling.
  // React's touch listeners are passive, so this one is added by hand.
  useEffect(() => {
    if (!el) return;
    const stop = (e) => { if (press.current?.active) e.preventDefault(); };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => { el.removeEventListener("touchmove", stop); if (press.current) clearTimeout(press.current.timer); };
  }, [el]);
  const attach = useRef((n) => { ref.current = n; setEl(n); }).current;
  const bind = {
    ref: attach,
    onPointerDown: (e) => {
      if (e.pointerType === "mouse" || !xs.length) return;
      if (press.current) clearTimeout(press.current.timer);
      const p = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, active: false };
      p.timer = setTimeout(() => { p.active = true; show(nearest(p.x)); }, SCRUB_HOLD_MS);
      press.current = p;
    },
    onPointerMove: (e) => {
      if (!xs.length) return;
      if (e.pointerType === "mouse") { show(nearest(e.clientX)); return; }
      const p = press.current;
      if (!p || e.pointerId !== p.id) return;
      p.x = e.clientX;
      if (p.active) show(nearest(e.clientX));
      else if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > SCRUB_SLOP) { clearTimeout(p.timer); press.current = null; }
    },
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: (e) => { if (e.pointerType === "mouse") { last.current = null; setIdx(null); } },
    onContextMenu: (e) => e.preventDefault(),
    onClickCapture: (e) => { if (swallowClick.current) { e.stopPropagation(); e.preventDefault(); } },
  };
  return [idx, bind];
}

/** Floating readout over a point at (x, y) in a W×H viewBox. It slides along its own width as x
    moves across, so it never hangs off either edge. */
export function ChartTip({ x, y, W, H, children }) {
  const px = (x / W) * 100;
  return (
    <div className="chart-tip" role="status" style={{ left: `${px}%`, top: `${(y / H) * 100}%`, transform: `translate(-${px}%, calc(-100% - 14px))` }}>
      {children}
    </div>
  );
}

/** Line chart drawn to scale. Points: {label, value, pr?}. Tap a dot, or hold and slide, to read it. */
export function LineChart({ points, format = (v) => v, height = 150, ariaLabel }) {
  const [sel, setSel] = useState(null);
  const W = 300, H = height, L = 34, R = 8, T = 10, B = 22;
  const vals = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals));
  const lo = ticks[0], hi = ticks[ticks.length - 1], span = hi - lo || 1;
  const x = (i) => L + (points.length === 1 ? (W - L - R) / 2 : (i / (points.length - 1)) * (W - L - R));
  const y = (v) => T + (1 - (v - lo) / span) * (H - T - B);
  const [scrub, bind] = useScrub(points.map((_, i) => x(i)), W, (i) => setSel(i));
  const line = points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
  const area = `M${x(0)},${H - B} L${line.replace(/ /g, " L")} L${x(points.length - 1)},${H - B} Z`;
  const on = scrub ?? sel;
  const s = on != null ? points[on] : null;
  return (
    <div className="chart">
      <div className="scrub" {...bind}>
        {s && <ChartTip x={x(on)} y={y(s.value)} W={W} H={H}><b>{format(s.value)}{s.pr ? " · PR" : ""}</b><span>{s.label}</span></ChartTip>}
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} style={{ stroke: "var(--rule)", strokeWidth: 1 }} />
              <text x={L - 6} y={y(t) + 3.5} textAnchor="end" style={{ fill: "var(--mute)", fontSize: 10, fontWeight: 600 }}>{format(t)}</text>
            </g>
          ))}
          <path d={area} style={{ fill: "var(--day, var(--ink))", opacity: 0.12 }} />
          {s && <line x1={x(on)} x2={x(on)} y1={T} y2={H - B} style={{ stroke: "var(--mute)", strokeWidth: 1.5, strokeDasharray: "3 4" }} />}
          <polyline points={line} style={{ fill: "none", stroke: "var(--day, var(--ink))", strokeWidth: 3.5, strokeLinejoin: "round", strokeLinecap: "round" }} />
          {points.map((p, i) => (
            <g key={i} onClick={() => setSel(sel === i ? null : i)} style={{ cursor: "pointer" }}>
              <circle cx={x(i)} cy={y(p.value)} r="14" style={{ fill: "transparent" }} />
              <circle cx={x(i)} cy={y(p.value)} r={on === i ? 6 : p.pr ? 4.5 : 3.5}
                style={{ fill: p.pr ? "var(--day, var(--ink))" : "var(--surface)", stroke: "var(--day, var(--ink))", strokeWidth: 2 }} />
            </g>
          ))}
          <text x={x(0)} y={H - 5} textAnchor={points.length === 1 ? "middle" : "start"} style={{ fill: "var(--mute)", fontSize: 10, fontWeight: 600 }}>{points[0].label}</text>
          {points.length > 1 && <text x={x(points.length - 1)} y={H - 5} textAnchor="end" style={{ fill: "var(--mute)", fontSize: 10, fontWeight: 600 }}>{points[points.length - 1].label}</text>}
        </svg>
      </div>
    </div>
  );
}

/** Shown when the account can't be reached on launch and this phone has no copy yet. */
export function LoadError({ onRetry }) {
  return (
    <main className="boot" role="alert">
      <div className="wordmark">GymBuddy</div>
      <p className="muted" style={{ maxWidth: 280, textAlign: "center" }}>Couldn't load your log. Check your connection and try again. Nothing has been changed.</p>
      <button className="btn btn-ink" style={{ width: "auto" }} onClick={onRetry}>Try again</button>
    </main>
  );
}

/** Persistent note while changes are saved on this phone but not yet in the account. */
/* Offline, or a save that's slow to reach the account: either way it's already on the phone. The last
   state is kept while the note leaves, so it doesn't change its words on the way out. */
const SYNC_NOTE = { offline: "Offline · saved on this phone, will sync when you're back online", slow: "Saved on this phone · syncing…" };
export function SyncNote({ state, raised }) {
  const [on, leaving] = usePresence(!!state);
  const shown = useRef(state);
  if (state) shown.current = state;
  if (!on) return null;
  return (
    <div className={"sync-note" + (raised ? " raised" : "") + (leaving ? " leaving" : "")} role="status">
      {SYNC_NOTE[shown.current]}
    </div>
  );
}

/** A screen with nothing to show yet: a coach, what will appear here, and the way to get it. */
/* A number's verdict against the lifter's own usual or target: good (better) or watch (worse), with a
   mark that says it without the color. Normal gets no pill: a pill always means something. */
const READ_MARK = { good: "✓", watch: "!" };
export function Read({ tone, children }) {
  return <span className={`trend read ${tone}`}><span aria-hidden="true">{READ_MARK[tone]}</span>{children}</span>;
}

/** `onAction` makes the action a button instead of a link; `foot` is a quiet line under it. */
export function EmptyState({ coach = "tank", title, children, action, href, onAction, foot }) {
  return (
    <section className="card empty">
      <Coach id={coach} mood="idle" size={64} decorative />
      <h2 className="empty-title">{title}</h2>
      <p className="empty-text">{children}</p>
      {action && (onAction
        ? <button type="button" className="btn btn-ink empty-btn" onClick={onAction}>{action}</button>
        : <a className="btn btn-ink empty-btn" href={href}>{action}</a>)}
      {foot && <p className="empty-foot">{foot}</p>}
    </section>
  );
}
