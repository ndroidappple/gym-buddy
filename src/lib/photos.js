import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase-client.js";
import { PHOTO_BUCKET, MAX_PHOTO_EDGE, fitPhotoDimensions, byPhotoDesc } from "./photosMath.js";

export * from "./photosMath.js";

/* Private cloud progress photos store.
   - Photos are resized on the phone through <canvas> before upload, stripping EXIF GPS metadata.
   - Stored in the locked `progress-photos` Supabase Storage bucket under `<user_id>/<photo_id>.jpg`.
   - Loaded only via short-lived private signed URLs (kept in memory only, never persisted to localStorage).
   - Connected AI apps are refused at the database & storage RLS layer. */

const SIGNED_TTL_SEC = 3600; // 1 hour private signed URLs
const MAX_BLOB_BYTES = 1800000; // target well under the 5 MB server cap

const makeId = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
  ? crypto.randomUUID()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  }));

function loadBitmap(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that photo. Try another image.")); };
    img.src = url;
  });
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't process photo."))), "image/jpeg", quality);
  });
}

/** Resizes a progress photo on the phone and strips EXIF GPS location metadata. */
export async function prepareProgressPhoto(file, { maxEdge = MAX_PHOTO_EDGE, quality = 0.86 } = {}) {
  if (!file || (file.type && !file.type.startsWith("image/"))) {
    throw new Error("Pick a photo (JPEG, PNG, HEIC, or WebP).");
  }
  const source = typeof createImageBitmap === "function"
    ? await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => loadBitmap(file))
    : await loadBitmap(file);

  try {
    const rawW = source.width || source.naturalWidth;
    const rawH = source.height || source.naturalHeight;
    const { width, height } = fitPhotoDimensions(rawW, rawH, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Couldn't prepare that photo on this browser.");
    ctx.fillStyle = "#121117";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, quality);
    if (blob.size > MAX_BLOB_BYTES) blob = await canvasToBlob(canvas, 0.76);
    const previewUrl = URL.createObjectURL(blob);
    return { blob, previewUrl, width, height, bytes: blob.size };
  } finally {
    if (typeof source.close === "function") source.close();
  }
}

const isMissingSetup = (err) => {
  const msg = String(err?.message || err?.code || "");
  return /42P01|does not exist|bucket not found|not found/i.test(msg);
};

/**
 * Private cloud progress photos hook.
 * Returns { photos, loading, uploading, error, setupNeeded, reload, addPhoto, updatePhoto, deletePhoto }.
 */
export function useProgressPhotos() {
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [setupNeeded, setSetupNeeded] = useState(false);
  const localUrls = useRef(new Set());

  useEffect(() => () => {
    localUrls.current.forEach((u) => URL.revokeObjectURL(u));
    localUrls.current.clear();
  }, []);

  const signRows = async (rows) => {
    if (!rows.length) return [];
    const paths = rows.map((r) => r.storage_path).filter(Boolean);
    const urlByPath = new Map();
    if (paths.length) {
      const { data: signed, error: signErr } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, SIGNED_TTL_SEC);
      if (!signErr && Array.isArray(signed)) {
        for (const item of signed) {
          if (item?.path && item?.signedUrl) urlByPath.set(item.path, item.signedUrl);
        }
      }
    }
    return rows.map((r) => ({ ...r, url: urlByPath.get(r.storage_path) || null })).sort(byPhotoDesc);
  };

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data: sess } = await supabase.auth.getSession();
      if (!sess?.session?.user) { setPhotos([]); setLoading(false); return; }
      const { data, error: dbErr } = await supabase
        .from("progress_photos")
        .select("id, date, pose, storage_path, weight_lb, note, created_at")
        .order("date", { ascending: false })
        .order("created_at", { ascending: false });
      if (dbErr) {
        if (isMissingSetup(dbErr)) { setSetupNeeded(true); setPhotos([]); return; }
        throw dbErr;
      }
      setSetupNeeded(false);
      setPhotos(await signRows(data || []));
    } catch (e) {
      setError(navigator.onLine ? "Couldn't load your progress photos right now." : "Connect to the internet to load your cloud progress photos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const addPhoto = useCallback(async ({ file, prepared = null, date, pose = "front", weightLb = null, note = "" }) => {
    if (!navigator.onLine) throw new Error("You're offline. Connect to save a cloud progress photo.");
    setUploading(true);
    setError("");
    let storagePath = null;
    try {
      const { data: sess } = await supabase.auth.getSession();
      const userId = sess?.session?.user?.id;
      if (!userId) throw new Error("Sign in again to save a photo.");

      const prep = prepared || await prepareProgressPhoto(file);
      const id = makeId();
      storagePath = `${userId}/${id}.jpg`;

      const { error: upErr } = await supabase.storage
        .from(PHOTO_BUCKET)
        .upload(storagePath, prep.blob, { contentType: "image/jpeg", upsert: false });
      if (upErr) {
        if (isMissingSetup(upErr)) { setSetupNeeded(true); throw new Error("Cloud photo storage isn't set up in Supabase yet."); }
        throw new Error(upErr.message || "Couldn't upload photo.");
      }

      const cleanWeight = weightLb != null && weightLb !== "" && Number.isFinite(+weightLb) && +weightLb > 40 && +weightLb < 1000
        ? Math.round(+weightLb * 10) / 10
        : null;
      const cleanNote = note?.trim() ? note.trim().slice(0, 200) : null;
      const row = { id, user_id: userId, date, pose, storage_path: storagePath, weight_lb: cleanWeight, note: cleanNote };

      const { data: inserted, error: insErr } = await supabase
        .from("progress_photos")
        .insert(row)
        .select("id, date, pose, storage_path, weight_lb, note, created_at")
        .single();
      if (insErr) {
        // Avoid orphaned file if metadata insert failed.
        await supabase.storage.from(PHOTO_BUCKET).remove([storagePath]).catch(() => {});
        throw new Error(insErr.message || "Couldn't save photo details.");
      }

      localUrls.current.add(prep.previewUrl);
      const created = { ...(inserted || row), created_at: inserted?.created_at || new Date().toISOString(), url: prep.previewUrl };
      setPhotos((prev) => [created, ...prev].sort(byPhotoDesc));
      setSetupNeeded(false);
      return created;
    } finally {
      setUploading(false);
    }
  }, []);

  const updatePhoto = useCallback(async (id, patch) => {
    const clean = {};
    if (patch.date) clean.date = patch.date;
    if (patch.pose) clean.pose = patch.pose;
    if ("weight_lb" in patch) {
      const w = patch.weight_lb;
      clean.weight_lb = w != null && w !== "" && Number.isFinite(+w) && +w > 40 && +w < 1000 ? Math.round(+w * 10) / 10 : null;
    }
    if ("note" in patch) clean.note = patch.note?.trim() ? patch.note.trim().slice(0, 200) : null;
    const { error: updErr } = await supabase.from("progress_photos").update(clean).eq("id", id);
    if (updErr) throw new Error(updErr.message || "Couldn't update photo.");
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, ...clean } : p)).sort(byPhotoDesc));
  }, []);

  const deletePhoto = useCallback(async (photo) => {
    if (!photo?.id) return;
    const { error: delErr } = await supabase.from("progress_photos").delete().eq("id", photo.id);
    if (delErr) throw new Error(delErr.message || "Couldn't delete photo.");
    if (photo.storage_path) {
      await supabase.storage.from(PHOTO_BUCKET).remove([photo.storage_path]).catch(() => {});
    }
    setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
  }, []);

  return { photos, loading, uploading, error, setupNeeded, reload, addPhoto, updatePhoto, deletePhoto };
}
