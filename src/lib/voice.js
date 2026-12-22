/* Lightweight wrapper around browser SpeechRecognition for speaking a meal or correction
   hands-free inside Add Food. Hides cleanly on browsers that don't expose speech recognition. */

function getRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export const canDictate = () => !!getRecognitionCtor();

const FRIENDLY_ERROR = {
  "not-allowed": "Allow microphone access to speak your meal.",
  "service-not-allowed": "Allow microphone access to speak your meal.",
  "audio-capture": "No microphone found on this device.",
  "no-speech": "Didn't hear anything. Tap the mic and try again.",
  network: "Voice needs a connection. Try typing instead.",
};

/**
 * Starts one dictation session. Returns a controller `{ stop() }`.
 * Calls `onInterim(text)` as words arrive, `onFinal(text)` when finalized,
 * `onError(message)` on user-facing failure, and `onEnd()` when finished.
 */
export function startDictation({ onInterim, onFinal, onError, onEnd } = {}) {
  const Ctor = getRecognitionCtor();
  if (!Ctor) {
    onError?.("Voice input isn't available on this browser.");
    onEnd?.();
    return { stop: () => {} };
  }
  const rec = new Ctor();
  rec.lang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  let finalText = "";
  let latestText = "";
  let settled = false;

  const finish = () => {
    if (settled) return;
    settled = true;
    const text = (finalText || latestText).trim();
    if (text) onFinal?.(text);
    onEnd?.();
  };

  rec.onresult = (event) => {
    let finals = "";
    let interim = "";
    for (let i = 0; i < event.results.length; i++) {
      const part = event.results[i][0]?.transcript || "";
      if (event.results[i].isFinal) finals += part;
      else interim += part;
    }
    finalText = finals.trim();
    latestText = `${finals} ${interim}`.replace(/\s+/g, " ").trim();
    if (latestText) onInterim?.(latestText);
  };

  rec.onerror = (event) => {
    if (event?.error === "aborted") return;
    onError?.(FRIENDLY_ERROR[event?.error] || "Couldn't hear that clearly. Try again.");
  };

  rec.onend = () => finish();

  try {
    rec.start();
  } catch {
    onError?.("Couldn't start the microphone. Try again.");
    settled = true;
    onEnd?.();
  }

  return {
    stop: () => {
      try { rec.stop(); } catch {}
    },
  };
}
