import { daysBetween, num, plural } from "./util.js";

/* Pure helpers for progress photos: pose catalog, resizing math, closest weigh-in lookup,
   smart before/after pair selection, and human-readable comparison deltas. No browser or
   Supabase imports so plain-Node tests can import this directly. */

export const PHOTO_BUCKET = "progress-photos";
export const MAX_PHOTO_EDGE = 1600;

export const POSES = [
  { id: "front", label: "Front" },
  { id: "side", label: "Side" },
  { id: "back", label: "Back" },
  { id: "other", label: "Other" },
];

export const poseLabel = (id) => POSES.find((p) => p.id === id)?.label || "Front";

/** Fits (w, h) inside maxEdge while preserving aspect ratio (never upscales). */
export function fitPhotoDimensions(w, h, maxEdge = MAX_PHOTO_EDGE) {
  const nw = Math.max(1, Math.round(Number(w) || 0));
  const nh = Math.max(1, Math.round(Number(h) || 0));
  const longest = Math.max(nw, nh);
  if (longest <= maxEdge) return { width: nw, height: nh };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(nw * scale)),
    height: Math.max(1, Math.round(nh * scale)),
  };
}

/**
 * Closest weigh-in to `date` within `maxDays` (default ±7 days), preferring exact match,
 * then closest prior weigh-in on ties. `series` is [{ date, bw }] from bodyweightSeries().
 */
export function closestWeight(series = [], date, maxDays = 7) {
  if (!date || !Array.isArray(series) || !series.length) return null;
  let best = null;
  let bestDist = Infinity;
  for (const pt of series) {
    if (!pt?.date || !(pt.bw > 0)) continue;
    const diff = daysBetween(pt.date, date); // positive when weigh-in is before or on `date`
    const dist = Math.abs(diff);
    if (dist > maxDays) continue;
    if (dist < bestDist || (dist === bestDist && diff >= 0 && best && daysBetween(best.date, date) < 0)) {
      best = pt;
      bestDist = dist;
    }
  }
  return best ? Math.round(best.bw * 10) / 10 : null;
}

/** Sort photos oldest-first (stable on created_at / id). */
export const byPhotoAsc = (a, b) =>
  String(a.date || "").localeCompare(String(b.date || "")) ||
  String(a.created_at || "").localeCompare(String(b.created_at || "")) ||
  String(a.id || "").localeCompare(String(b.id || ""));

/** Sort photos newest-first. */
export const byPhotoDesc = (a, b) => -byPhotoAsc(a, b);

/**
 * Smart default [before, after] pair for side-by-side compare.
 * - With a pose filter: oldest vs newest photo in that pose.
 * - With "all": prefers the pose with the most photos (if >= 2 in one pose, e.g. Front vs Front)
 *   so comparisons align naturally; otherwise falls back to oldest vs newest overall.
 */
export function defaultComparePair(photos = [], poseFilter = "all") {
  const list = poseFilter && poseFilter !== "all"
    ? photos.filter((p) => p.pose === poseFilter)
    : photos;
  if (list.length < 2) return null;

  if (!poseFilter || poseFilter === "all") {
    const byPose = new Map();
    for (const p of list) {
      const k = p.pose || "front";
      if (!byPose.has(k)) byPose.set(k, []);
      byPose.get(k).push(p);
    }
    // Pick the pose with the most photos (>= 2), breaking ties by Front -> Side -> Back -> Other.
    const bestGroup = [...byPose.entries()]
      .filter(([, xs]) => xs.length >= 2)
      .sort(([pa, a], [pb, b]) => b.length - a.length || POSES.findIndex((x) => x.id === pa) - POSES.findIndex((x) => x.id === pb))[0]?.[1];
    if (bestGroup) {
      const sorted = [...bestGroup].sort(byPhotoAsc);
      return [sorted[0], sorted[sorted.length - 1]];
    }
  }

  const sorted = [...list].sort(byPhotoAsc);
  return [sorted[0], sorted[sorted.length - 1]];
}

/**
 * Human-readable summary of the span and weight change between two compared photos.
 * Example: { span: "8 weeks apart", weightDelta: "−6.2 lb", text: "8 weeks apart · −6.2 lb" }
 */
export function compareSummary(before, after) {
  if (!before || !after) return { span: "", weightDelta: "", text: "" };
  const days = Math.abs(daysBetween(before.date, after.date));
  let span = "Same day";
  if (days >= 14) {
    const weeks = Math.round((days / 7) * 10) / 10;
    const whole = Math.abs(weeks - Math.round(weeks)) < 0.15 ? Math.round(weeks) : weeks;
    span = `${whole} ${whole === 1 ? "week" : "weeks"} apart`;
  } else if (days > 0) {
    span = `${plural(days, "day")} apart`;
  }

  let weightDelta = "";
  if (before.weight_lb != null && after.weight_lb != null) {
    const d = Math.round((Number(after.weight_lb) - Number(before.weight_lb)) * 10) / 10;
    if (Math.abs(d) < 0.05) weightDelta = "Same weight";
    else weightDelta = `${d > 0 ? "+" : "−"}${num(Math.abs(d))} lb`;
  }

  return { span, weightDelta, text: [span, weightDelta].filter(Boolean).join(" · ") };
}
