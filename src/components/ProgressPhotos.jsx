import React, { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Columns2, SlidersHorizontal, Lock, Plus, Trash2, ArrowLeftRight, ChevronLeft, RefreshCw, X } from "lucide-react";
import { Sheet } from "./ui.jsx";
import {
  POSES, poseLabel, closestWeight, defaultComparePair, compareSummary, byPhotoAsc,
  prepareProgressPhoto, useProgressPhotos,
} from "../lib/photos.js";
import { shortDate, today, num, plural, vibrate } from "../lib/util.js";

/* Private cloud progress photos on Progress → Trends.
   Shows a compact preview card on Trends; tapping Add, Compare, or the thumbnails opens a full-height
   sheet with Gallery, a two-mode Compare view (Side by side + interactive reveal Slider), and an
   EXIF-stripping private uploader. */

export default function ProgressPhotos({ bwSeries = [], notify }) {
  const store = useProgressPhotos();
  const [sheet, setSheet] = useState(null); // null | { tab: "gallery" | "compare", autoPick?: boolean }

  const openSheet = (tab = "gallery", autoPick = false) => setSheet({ tab, autoPick });
  const recent = store.photos.slice(0, 3);
  const canCompare = store.photos.length >= 2;

  return (
    <section className="section" data-help="photos" aria-label="Progress photos">
      <div className="section-head">
        <h2 className="lbl">Progress photos</h2>
        <span className="photos-priv"><Lock size={12} strokeWidth={2.5} aria-hidden="true" /> Private</span>
      </div>

      {store.photos.length === 0 ? (
        <div className="card photos-empty">
          <span className="weigh-icon" aria-hidden="true"><Camera size={22} /></span>
          <div className="photos-empty-copy">
            <b>Track changes beyond the scale</b>
            <span className="sub">
              {store.setupNeeded
                ? "Apply the progress-photos Supabase migration to turn on private cloud storage."
                : "Stored privately in your account and synced across devices."}
            </span>
          </div>
          <button type="button" className="btn btn-ghost photos-empty-btn" onClick={() => openSheet("gallery", !store.setupNeeded)}>
            {store.setupNeeded ? "Details" : "Add photo"}
          </button>
        </div>
      ) : (
        <div className="card photos-card">
          <div className="photos-strip">
            {recent.map((p) => (
              <button key={p.id} type="button" className="photos-mini" onClick={() => openSheet("gallery")} aria-label={`Open ${poseLabel(p.pose)} photo from ${shortDate(p.date)}`}>
                {p.url ? <img src={p.url} alt={`${poseLabel(p.pose)} progress photo from ${shortDate(p.date)}`} /> : <span className="photos-mini-blank" />}
                <span className="photos-mini-cap">
                  <b>{shortDate(p.date)}</b>
                  {p.weight_lb != null && <small>{num(p.weight_lb)} lb</small>}
                </span>
              </button>
            ))}
          </div>
          <div className="photos-actions">
            <button type="button" className="btn btn-ghost" onClick={() => openSheet("gallery", true)}>
              <Plus size={16} strokeWidth={2.8} aria-hidden="true" /> Add photo
            </button>
            {canCompare ? (
              <button type="button" className="btn btn-ink" onClick={() => openSheet("compare")}>
                <Columns2 size={16} strokeWidth={2.4} aria-hidden="true" /> Compare
              </button>
            ) : (
              <button type="button" className="btn btn-ghost" onClick={() => openSheet("gallery")}>
                View ({store.photos.length})
              </button>
            )}
          </div>
        </div>
      )}

      {sheet && (
        <PhotosSheet
          store={store}
          bwSeries={bwSeries}
          initialTab={sheet.tab}
          autoPick={sheet.autoPick}
          notify={notify}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  );
}

function PhotosSheet({ store, bwSeries, initialTab = "gallery", autoPick = false, notify, onClose }) {
  const [tab, setTab] = useState(initialTab);
  const [poseFilter, setPoseFilter] = useState("all");
  const [detailId, setDetailId] = useState(null);
  const [confirmDel, setConfirmDel] = useState(false);

  // Upload draft state
  const [draft, setDraft] = useState(null); // { prepared, date, pose, weight, note }
  const [prepping, setPrepping] = useState(false);
  const [actionErr, setActionErr] = useState("");
  const fileRef = useRef(null);
  const didAuto = useRef(false);
  const keptUrl = useRef(null);

  // Compare state
  const [compareMode, setCompareMode] = useState("side"); // "side" | "slider"
  const [sliderPos, setSliderPos] = useState(50);
  const [beforeId, setBeforeId] = useState(null);
  const [afterId, setAfterId] = useState(null);

  useEffect(() => {
    if (autoPick && !didAuto.current && !store.setupNeeded) {
      didAuto.current = true;
      // Trigger file picker once the sheet mounts.
      const t = setTimeout(() => fileRef.current?.click(), 120);
      return () => clearTimeout(t);
    }
  }, [autoPick, store.setupNeeded]);

  // Cleanup draft preview URL only when replaced or discarded (never on field edits or after saving).
  const draftUrl = draft?.prepared?.previewUrl || null;
  useEffect(() => () => {
    if (draftUrl && draftUrl !== keptUrl.current) URL.revokeObjectURL(draftUrl);
  }, [draftUrl]);

  const filtered = useMemo(
    () => (poseFilter === "all" ? store.photos : store.photos.filter((p) => p.pose === poseFilter)),
    [store.photos, poseFilter],
  );
  const comparePool = useMemo(() => [...filtered].sort(byPhotoAsc), [filtered]);

  // Keep compare selection valid whenever filter or photo list changes.
  useEffect(() => {
    const ids = new Set(comparePool.map((p) => p.id));
    if (beforeId && afterId && ids.has(beforeId) && ids.has(afterId) && beforeId !== afterId) return;
    const pair = defaultComparePair(store.photos, poseFilter);
    if (pair) { setBeforeId(pair[0].id); setAfterId(pair[1].id); }
    else { setBeforeId(null); setAfterId(null); }
  }, [store.photos, poseFilter, comparePool, beforeId, afterId]);

  const beforePhoto = store.photos.find((p) => p.id === beforeId) || null;
  const afterPhoto = store.photos.find((p) => p.id === afterId) || null;
  const detailPhoto = detailId ? store.photos.find((p) => p.id === detailId) || null : null;
  const canCompare = store.photos.length >= 2;
  const hasOtherPose = store.photos.some((p) => p.pose === "other");

  const onSelectFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setActionErr("");
    setPrepping(true);
    try {
      const prepared = await prepareProgressPhoto(file);
      const d = today();
      const w = closestWeight(bwSeries, d);
      setDraft({ prepared, date: d, pose: poseFilter !== "all" ? poseFilter : "front", weight: w != null ? String(w) : "", note: "" });
      setTab("gallery");
      setDetailId(null);
    } catch (err) {
      setActionErr(err?.message || "Couldn't read that photo. Try another one.");
    } finally {
      setPrepping(false);
    }
  };

  const onSaveDraft = async (e) => {
    e.preventDefault();
    if (!draft || store.uploading) return;
    setActionErr("");
    try {
      const saved = await store.addPhoto({
        prepared: draft.prepared,
        date: draft.date || today(),
        pose: draft.pose,
        weightLb: draft.weight === "" ? null : parseFloat(draft.weight),
        note: draft.note,
      });
      // Don't revoke previewUrl — store now holds it for immediate rendering.
      keptUrl.current = draft.prepared.previewUrl;
      setDraft(null);
      vibrate(12);
      notify?.(`Saved ${poseLabel(saved.pose).toLowerCase()} photo (${shortDate(saved.date)})`);
    } catch (err) {
      setActionErr(err?.message || "Couldn't save that photo.");
    }
  };

  const onDateChange = (nextDate) => {
    setDraft((cur) => {
      if (!cur) return cur;
      const w = closestWeight(bwSeries, nextDate);
      return { ...cur, date: nextDate, weight: cur.weight || (w != null ? String(w) : "") };
    });
  };

  const onDeleteDetail = async () => {
    if (!detailPhoto) return;
    if (!confirmDel) { setConfirmDel(true); return; }
    setActionErr("");
    try {
      await store.deletePhoto(detailPhoto);
      setDetailId(null);
      setConfirmDel(false);
      notify?.("Progress photo deleted");
    } catch (err) {
      setActionErr(err?.message || "Couldn't delete photo.");
    }
  };

  const jumpToCompare = (photo) => {
    const others = [...store.photos].filter((p) => p.id !== photo.id).sort(byPhotoAsc);
    if (!others.length) return;
    const samePose = others.filter((p) => p.pose === photo.pose);
    const partner = samePose.length ? samePose[0] : others[0];
    const [first, second] = [photo, partner].sort(byPhotoAsc);
    setPoseFilter("all");
    setBeforeId(first.id);
    setAfterId(second.id);
    setDetailId(null);
    setTab("compare");
  };

  const title = detailPhoto ? `${poseLabel(detailPhoto.pose)} · ${shortDate(detailPhoto.date)}` : "Progress photos";

  return (
    <Sheet title={title} onClose={onClose} labelledBy="photos-sheet-title" className="sheet-tall photos-sheet">
      <input ref={fileRef} type="file" accept="image/*" onChange={onSelectFile} className="sr-only" aria-label="Choose progress photo" />

      {detailPhoto ? (
        <div className="photo-detail">
          <button type="button" className="btn-quiet photo-back" onClick={() => { setDetailId(null); setConfirmDel(false); }}>
            <ChevronLeft size={16} aria-hidden="true" /> Back to gallery
          </button>
          <div className="photo-detail-frame">
            {detailPhoto.url && <img src={detailPhoto.url} alt={`${poseLabel(detailPhoto.pose)} progress photo from ${shortDate(detailPhoto.date)}`} />}
          </div>
          <div className="photo-detail-meta">
            <span className="pill">{poseLabel(detailPhoto.pose)}</span>
            <span className="pill">{shortDate(detailPhoto.date)}</span>
            {detailPhoto.weight_lb != null && <span className="pill">{num(detailPhoto.weight_lb)} lb</span>}
          </div>
          {detailPhoto.note && <p className="photo-detail-note">{detailPhoto.note}</p>}
          <div className="photo-detail-actions">
            {canCompare && (
              <button type="button" className="btn btn-ink" onClick={() => jumpToCompare(detailPhoto)}>
                <Columns2 size={17} strokeWidth={2.4} aria-hidden="true" /> Compare with another
              </button>
            )}
            <button type="button" className={"btn " + (confirmDel ? "btn-danger" : "btn-ghost")} onClick={onDeleteDetail}>
              <Trash2 size={16} strokeWidth={2.4} aria-hidden="true" />
              {confirmDel ? "Tap again to delete permanently" : "Delete photo"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="photos-tabs" role="tablist" aria-label="Photos view">
            <button type="button" role="tab" aria-selected={tab === "gallery"} className={"photos-tab" + (tab === "gallery" ? " on" : "")}
              onClick={() => setTab("gallery")}>Gallery ({store.photos.length})</button>
            <button type="button" role="tab" aria-selected={tab === "compare"} className={"photos-tab" + (tab === "compare" ? " on" : "")}
              disabled={!canCompare} onClick={() => setTab("compare")}>Compare</button>
          </div>

          {store.setupNeeded && (
            <div className="photo-banner" role="status">
              <b>One-time Supabase setup needed</b>
              <p>Run the migration <code>20261222000000_progress_photos.sql</code> in Supabase to create your private photo vault, then tap Retry.</p>
              <button type="button" className="btn btn-ghost" onClick={store.reload}><RefreshCw size={15} aria-hidden="true" /> Retry</button>
            </div>
          )}

          {(actionErr || store.error) && (
            <p className="food-hint" role="alert">
              <span>{actionErr || store.error}</span>
              <button type="button" className="btn-quiet" onClick={() => setActionErr("")}>Dismiss</button>
            </p>
          )}

          {/* Pose filter pills */}
          {store.photos.length > 0 && !draft && (
            <div className="photos-poses" role="group" aria-label="Filter by pose">
              {[{ id: "all", label: "All" }, ...POSES.filter((p) => p.id !== "other" || hasOtherPose)].map((p) => (
                <button key={p.id} type="button" className={"chip" + (poseFilter === p.id ? " on" : "")}
                  aria-pressed={poseFilter === p.id} onClick={() => setPoseFilter(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
          )}

          {tab === "gallery" && (
            <>
              {/* Upload draft composer */}
              {(prepping || draft) && (
                <form className="photo-upload-card" onSubmit={onSaveDraft} aria-label="Save progress photo">
                  <div className="photo-draft-head">
                    <b>{prepping ? "Preparing photo…" : "New progress photo"}</b>
                    <button type="button" className="btn-quiet photo-cancel" onClick={() => { if (draft?.prepared?.previewUrl) URL.revokeObjectURL(draft.prepared.previewUrl); setDraft(null); }}>
                      <X size={16} aria-hidden="true" /> Cancel
                    </button>
                  </div>
                  {draft && (
                    <>
                      <div className="photo-upload-preview">
                        <img src={draft.prepared.previewUrl} alt="Preview of progress photo to save" />
                        <div className="photo-upload-fields">
                          <div className="photo-pose-pick" role="group" aria-label="Pose">
                            {POSES.map((p) => (
                              <button key={p.id} type="button" className={"chip" + (draft.pose === p.id ? " on" : "")}
                                aria-pressed={draft.pose === p.id} onClick={() => setDraft((c) => ({ ...c, pose: p.id }))}>
                                {p.label}
                              </button>
                            ))}
                          </div>
                          <div className="photo-meta-inputs">
                            <label className="photo-field">
                              <span>Date</span>
                              <input type="date" value={draft.date} max={today()} onChange={(e) => onDateChange(e.target.value)} />
                            </label>
                            <label className="photo-field">
                              <span>Weight (lb)</span>
                              <input type="number" inputMode="decimal" step="0.1" placeholder="optional" value={draft.weight}
                                onChange={(e) => setDraft((c) => ({ ...c, weight: e.target.value }))} />
                            </label>
                          </div>
                        </div>
                      </div>
                      <label className="photo-field">
                        <span>Note (optional)</span>
                        <input type="text" maxLength={200} placeholder="e.g. Morning, fasted, week 6 of cut" value={draft.note}
                          onChange={(e) => setDraft((c) => ({ ...c, note: e.target.value }))} />
                      </label>
                      <button type="submit" className="btn btn-ink photo-go" disabled={store.uploading}>
                        <Lock size={16} strokeWidth={2.5} aria-hidden="true" /> {store.uploading ? "Uploading privately…" : "Save privately"}
                      </button>
                    </>
                  )}
                </form>
              )}

              {!draft && !store.setupNeeded && (
                <button type="button" className="btn btn-ink photo-add-btn" onClick={() => fileRef.current?.click()} disabled={prepping || store.uploading}>
                  <Camera size={18} strokeWidth={2.4} aria-hidden="true" /> Add progress photo
                </button>
              )}

              {filtered.length > 0 ? (
                <div className="photos-grid">
                  {filtered.map((p) => (
                    <button key={p.id} type="button" className="photos-tile" onClick={() => { setDetailId(p.id); setConfirmDel(false); }}>
                      {p.url ? <img src={p.url} alt={`${poseLabel(p.pose)} progress photo from ${shortDate(p.date)}`} /> : <span className="photos-mini-blank" />}
                      <span className="photos-tile-pose">{poseLabel(p.pose)}</span>
                      <span className="photos-tile-cap">
                        <b>{shortDate(p.date)}</b>
                        {p.weight_lb != null && <small>{num(p.weight_lb)} lb</small>}
                      </span>
                    </button>
                  ))}
                </div>
              ) : !draft && !store.loading && !store.setupNeeded && (
                <p className="photos-none">
                  {store.photos.length > 0
                    ? `No ${poseLabel(poseFilter).toLowerCase()} photos yet.`
                    : "Take your first Front, Side, or Back photo to start tracking visual progress."}
                </p>
              )}
            </>
          )}

          {tab === "compare" && (
            <CompareView
              pool={comparePool}
              before={beforePhoto}
              after={afterPhoto}
              mode={compareMode}
              onMode={setCompareMode}
              sliderPos={sliderPos}
              onSlider={setSliderPos}
              onBefore={setBeforeId}
              onAfter={setAfterId}
              onSwap={() => { setBeforeId(afterId); setAfterId(beforeId); }}
            />
          )}

          <p className="photos-privacy-foot">
            <Lock size={13} strokeWidth={2.4} aria-hidden="true" />
            <span>GPS location is stripped before upload. Stored privately for your account only and blocked from connected AI apps.</span>
          </p>
        </>
      )}
    </Sheet>
  );
}

function CompareView({ pool, before, after, mode, onMode, sliderPos, onSlider, onBefore, onAfter, onSwap }) {
  if (!before || !after || pool.length < 2) {
    return <p className="photos-none">Add at least two photos in this view to compare them side by side.</p>;
  }
  const summary = compareSummary(before, after);

  return (
    <div className="compare-wrap">
      <div className="compare-bar">
        <span className="compare-delta">{summary.text}</span>
        <div className="compare-tools">
          <button type="button" className={"chip" + (mode === "side" ? " on" : "")} aria-pressed={mode === "side"} onClick={() => onMode("side")}>
            <Columns2 size={14} aria-hidden="true" /> Side
          </button>
          <button type="button" className={"chip" + (mode === "slider" ? " on" : "")} aria-pressed={mode === "slider"} onClick={() => onMode("slider")}>
            <SlidersHorizontal size={14} aria-hidden="true" /> Slider
          </button>
          <button type="button" className="icon-btn compare-swap" onClick={onSwap} aria-label="Swap before and after photos">
            <ArrowLeftRight size={16} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>
      </div>

      {mode === "side" ? (
        <div className="compare-side" aria-label="Side by side comparison">
          <figure className="compare-fig">
            <div className="compare-frame">{before.url && <img src={before.url} alt={`Before photo from ${shortDate(before.date)}`} />}</div>
            <figcaption>
              <b>{shortDate(before.date)}</b>
              <span>{[poseLabel(before.pose), before.weight_lb != null && `${num(before.weight_lb)} lb`].filter(Boolean).join(" · ")}</span>
            </figcaption>
          </figure>
          <figure className="compare-fig">
            <div className="compare-frame">{after.url && <img src={after.url} alt={`After photo from ${shortDate(after.date)}`} />}</div>
            <figcaption>
              <b>{shortDate(after.date)}</b>
              <span>{[poseLabel(after.pose), after.weight_lb != null && `${num(after.weight_lb)} lb`].filter(Boolean).join(" · ")}</span>
            </figcaption>
          </figure>
        </div>
      ) : (
        <div className="compare-slider-box" aria-label="Interactive comparison slider">
          <div className="compare-stage">
            {after.url && <img src={after.url} alt={`After photo from ${shortDate(after.date)}`} className="compare-img-base" />}
            {before.url && (
              <img
                src={before.url}
                alt={`Before photo from ${shortDate(before.date)}`}
                className="compare-img-top"
                style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
              />
            )}
            <div className="compare-divider" style={{ left: `${sliderPos}%` }} aria-hidden="true">
              <span className="compare-knob"><ArrowLeftRight size={14} strokeWidth={2.8} /></span>
            </div>
            <span className="compare-tag left">{shortDate(before.date)}{before.weight_lb != null ? ` · ${num(before.weight_lb)} lb` : ""}</span>
            <span className="compare-tag right">{shortDate(after.date)}{after.weight_lb != null ? ` · ${num(after.weight_lb)} lb` : ""}</span>
            <input
              type="range"
              min="0"
              max="100"
              value={sliderPos}
              onChange={(e) => onSlider(+e.target.value)}
              className="compare-range"
              aria-label="Slide between before and after photos"
            />
          </div>
        </div>
      )}

      {/* Pick any two dates */}
      <div className="compare-pickers">
        <div className="compare-pick">
          <span className="lbl">Before</span>
          <div className="compare-strip">
            {pool.map((p) => (
              <button key={p.id} type="button" className={"compare-thumb" + (p.id === before.id ? " on" : "")}
                disabled={p.id === after.id} onClick={() => onBefore(p.id)}
                aria-label={`Pick ${shortDate(p.date)} as before photo`}>
                {p.url && <img src={p.url} alt="" />}
                <span>{shortDate(p.date)}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="compare-pick">
          <span className="lbl">After</span>
          <div className="compare-strip">
            {pool.map((p) => (
              <button key={p.id} type="button" className={"compare-thumb" + (p.id === after.id ? " on" : "")}
                disabled={p.id === before.id} onClick={() => onAfter(p.id)}
                aria-label={`Pick ${shortDate(p.date)} as after photo`}>
                {p.url && <img src={p.url} alt="" />}
                <span>{shortDate(p.date)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
