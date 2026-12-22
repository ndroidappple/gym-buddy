import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  fitPhotoDimensions, closestWeight, defaultComparePair, compareSummary, MAX_PHOTO_EDGE,
} from "../src/lib/photosMath.js";

const test = (name, fn) => { fn(); console.log("ok  ", name); };

test("fitPhotoDimensions preserves small photos and scales portrait/landscape within MAX_PHOTO_EDGE", () => {
  assert.deepEqual(fitPhotoDimensions(1000, 1200), { width: 1000, height: 1200 });
  assert.deepEqual(fitPhotoDimensions(3024, 4032), { width: 1200, height: MAX_PHOTO_EDGE });
  assert.deepEqual(fitPhotoDimensions(4032, 3024), { width: MAX_PHOTO_EDGE, height: 1200 });
});

test("closestWeight matches exact date first, then nearest within 7 days preferring prior weigh-in on ties", () => {
  const series = [
    { date: "2026-11-01", bw: 185.0 },
    { date: "2026-11-10", bw: 183.4 },
    { date: "2026-11-14", bw: 182.8 },
  ];
  assert.equal(closestWeight(series, "2026-11-10"), 183.4);
  // 2026-11-12 is equidistant (2 days) from Nov 10 and Nov 14 -> prefers prior weigh-in (Nov 10)
  assert.equal(closestWeight(series, "2026-11-12"), 183.4);
  // 2026-11-15 is 1 day after Nov 14
  assert.equal(closestWeight(series, "2026-11-15"), 182.8);
  // More than 7 days away -> null
  assert.equal(closestWeight(series, "2026-12-01"), null);
});

test("defaultComparePair aligns matching poses first and orders oldest vs newest", () => {
  const photos = [
    { id: "p1", date: "2026-10-01", pose: "front", weight_lb: 190 },
    { id: "p2", date: "2026-10-15", pose: "side", weight_lb: 188 },
    { id: "p3", date: "2026-11-15", pose: "front", weight_lb: 184 },
    { id: "p4", date: "2026-12-01", pose: "front", weight_lb: 182 },
  ];
  const pair = defaultComparePair(photos, "all");
  assert.equal(pair[0].id, "p1");
  assert.equal(pair[1].id, "p4");

  // Single photo in side pose -> no compare pair for side filter
  assert.equal(defaultComparePair(photos, "side"), null);
});

test("defaultComparePair falls back to oldest vs newest overall when every photo has a different pose", () => {
  const photos = [
    { id: "a", date: "2026-10-01", pose: "front" },
    { id: "b", date: "2026-11-01", pose: "side" },
  ];
  const pair = defaultComparePair(photos, "all");
  assert.deepEqual(pair.map((p) => p.id), ["a", "b"]);
});

test("compareSummary formats weeks/days apart and signed weight delta cleanly", () => {
  const s1 = compareSummary(
    { date: "2026-10-01", weight_lb: 188.6 },
    { date: "2026-11-26", weight_lb: 182.4 },
  );
  assert.equal(s1.span, "8 weeks apart");
  assert.equal(s1.weightDelta, "−6.2 lb");
  assert.equal(s1.text, "8 weeks apart · −6.2 lb");

  const s2 = compareSummary(
    { date: "2026-12-10", weight_lb: 180 },
    { date: "2026-12-15", weight_lb: 180 },
  );
  assert.equal(s2.span, "5 days apart");
  assert.equal(s2.weightDelta, "Same weight");

  const s3 = compareSummary({ date: "2026-12-10" }, { date: "2026-12-10" });
  assert.equal(s3.text, "Same day");
});

test("Supabase migration enforces private bucket, RLS, own-folder path check, and AI-app block", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261222000000_progress_photos.sql", import.meta.url), "utf8");
  assert.ok(/public\s*=\s*false/i.test(sql) && /'progress-photos',\s*'progress-photos',\s*false/i.test(sql), "bucket must be private");
  assert.ok(/enable row level security/i.test(sql), "table must enable RLS");
  assert.ok(/create policy "not ai apps" on public\.progress_photos\s+as restrictive/i.test(sql), "table must block AI app tokens");
  assert.ok(/storage\.foldername\(name\)\)\[1\]\s*=\s*\(select auth\.uid\(\)\)::text/i.test(sql), "storage must scope to user folder");
  assert.ok((sql.match(/client_id/g) || []).length >= 5, "all storage & table policies must block client_id tokens");
});

console.log("\nprogress photos: all checks passed");
