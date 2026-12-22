/* Phone-side meal photo preparation: resizes gently to high detail (up to 1568px on the long
   edge) so vision models can read nutrition labels, brand logos, oil sheen and plate scale,
   while drawing through <canvas> automatically strips EXIF GPS location metadata and keeps the
   upload well under Vercel's request size limit. */

export const MAX_MEAL_PHOTOS = 2;
export const DEFAULT_MAX_EDGE = 1568;
const MAX_DATA_URL_CHARS = 880000; // comfortably under api/coach.js's 950k base64 cap

/** Fits (w, h) inside maxEdge while preserving aspect ratio (never upscales). */
export function fitDimensions(w, h, maxEdge = DEFAULT_MAX_EDGE) {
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

function loadBitmap(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that photo. Try another image.")); };
    img.src = url;
  });
}

/**
 * Prepares a user-selected File/Blob for meal analysis.
 * Returns { dataUrl, width, height, bytes }.
 */
export async function prepareMealPhoto(file, { maxEdge = DEFAULT_MAX_EDGE, quality = 0.88 } = {}) {
  if (!file || (file.type && !file.type.startsWith("image/"))) {
    throw new Error("Pick a photo (JPEG, PNG, HEIC, or WebP).");
  }
  const source = typeof createImageBitmap === "function"
    ? await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => loadBitmap(file))
    : await loadBitmap(file);

  try {
    const rawW = source.width || source.naturalWidth;
    const rawH = source.height || source.naturalHeight;
    const { width, height } = fitDimensions(rawW, rawH, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Couldn't prepare that photo on this browser.");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);

    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length > MAX_DATA_URL_CHARS) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.78);
    }
    if (dataUrl.length > MAX_DATA_URL_CHARS) {
      // Very dense image: step dimensions down slightly so it always uploads reliably.
      const smaller = fitDimensions(width, height, 1152);
      canvas.width = smaller.width;
      canvas.height = smaller.height;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, smaller.width, smaller.height);
      ctx.drawImage(source, 0, 0, smaller.width, smaller.height);
      dataUrl = canvas.toDataURL("image/jpeg", 0.76);
      return { dataUrl, width: smaller.width, height: smaller.height, bytes: Math.round((dataUrl.length * 3) / 4) };
    }
    return { dataUrl, width, height, bytes: Math.round((dataUrl.length * 3) / 4) };
  } finally {
    if (typeof source.close === "function") source.close();
  }
}
