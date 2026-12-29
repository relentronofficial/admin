/**
 * Voice notes of any length: recording and uploading.
 * The same file is used by the member website and the admin panel — keep the
 * two copies identical (tbt-user-web/lib and tbt-admin/admin-panel/lib).
 */

/** AAC first: every phone plays it. Older iPhones can't play webm, which is the fallback. */
const FORMATS = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
/** Clear speech at about 21 MB an hour. */
const BITS_PER_SECOND = 48_000;
/** Up to this size one request is enough; above it the recording goes up in parts of this size. */
export const PART_BYTES = 4 * 1024 * 1024;

const EXT: Record<string, string> = { "audio/mp4": "m4a", "audio/webm": "webm", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav" };

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

/**
 * Browser recordings often don't store their length, so it travels as a "#d="
 * mark on the URL. Servers never see it and players ignore it.
 */
export function durationFromUrl(url: string): number | null {
  const m = /#d=(\d+(?:\.\d+)?)$/.exec(url);
  return m ? Number(m[1]) : null;
}

export interface VoiceRecording {
  startedAt: number;
  /** Stop and keep what was said. */
  stop: () => void;
  /** Stop and throw it away. */
  cancel: () => void;
}

export function microphoneProblem(e: unknown): string {
  switch ((e as Error)?.name) {
    case "NotAllowedError": return "Microphone access is blocked. Allow it in your browser's site settings and try again.";
    case "NotFoundError": return "No microphone was found.";
    case "NotSupportedError": return "This browser can't record voice notes.";
    default: return "The microphone could not be started. Another app may be using it.";
  }
}

/**
 * Starts recording; there is no time limit. onDone gets the recording once it
 * stops, including when the phone takes the microphone away (a call), so what
 * was said until then is kept. It gets null after cancel or an empty recording.
 */
export async function startVoiceRecording(onDone: (blob: Blob | null, seconds: number) => void): Promise<VoiceRecording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new DOMException("Recording is not supported", "NotSupportedError");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
  });
  // Anything still playing would end up in the recording.
  document.querySelectorAll<HTMLMediaElement>("audio, video").forEach((m) => m.pause());
  const releaseMic = () => stream.getTracks().forEach((t) => t.stop());
  let rec: MediaRecorder;
  try {
    const mimeType = FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
    rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: BITS_PER_SECOND });
  } catch (e) {
    releaseMic();
    throw e;
  }

  // Keep the phone's screen on: a locked phone stops the recording.
  let lock: { release: () => Promise<void> } | null = null;
  let ended = false;
  const keepAwake = async () => {
    if (ended || document.visibilityState !== "visible") return;
    try {
      const l = await (navigator as any).wakeLock?.request("screen");
      if (ended) await l?.release(); else lock = l ?? null;
    } catch { /* not supported or refused: recording still works */ }
  };
  const warnBeforeLeaving = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
  document.addEventListener("visibilitychange", keepAwake);
  window.addEventListener("beforeunload", warnBeforeLeaving);

  const chunks: Blob[] = [];
  let keep = true;
  const startedAt = Date.now();
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    ended = true;
    releaseMic();
    document.removeEventListener("visibilitychange", keepAwake);
    window.removeEventListener("beforeunload", warnBeforeLeaving);
    lock?.release().catch(() => {});
    const seconds = (Date.now() - startedAt) / 1000;
    const blob = new Blob(chunks, { type: (rec.mimeType || "audio/webm").split(";")[0] });
    onDone(keep && blob.size >= 1000 ? blob : null, seconds);
  };
  rec.start();
  void keepAwake();
  const end = (k: boolean) => { if (rec.state !== "inactive") { keep = k; rec.stop(); } };
  return { startedAt, stop: () => end(true), cancel: () => end(false) };
}

/** One call to the API. Must reject on a network error or a non-2xx answer. */
export type VoiceNoteRequest = (r: {
  method: "POST" | "PUT"; url: string; params?: Record<string, string>; data: unknown; contentType: string; timeoutMs: number;
}) => Promise<{ data?: { publicUrl?: string } | null } | null | undefined>;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Tries again after a dropped connection or a busy server, not after a refusal (4xx). */
async function withRetry<T>(fn: () => Promise<T>, delays = [1000, 3000, 8000]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      const refused = !!status && status >= 400 && status < 500 && status !== 408 && status !== 429;
      if (refused || i >= delays.length) throw e;
      await wait(delays[i]);
    }
  }
}

function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Uploads a recording of any size and returns its public URL. onProgress gets 0–100. */
export async function uploadVoiceNote(
  request: VoiceNoteRequest, blob: Blob, seconds: number, pathPrefix: string, onProgress?: (percent: number) => void, delays?: number[],
): Promise<string> {
  const contentType = (blob.type || "audio/webm").split(";")[0];
  const filename = `voice-note-${Date.now()}.${EXT[contentType] ?? "webm"}`;
  onProgress?.(0);
  let publicUrl: string | undefined;
  if (blob.size <= PART_BYTES) {
    const data = await blob.arrayBuffer();
    const res = await withRetry(() => request({
      method: "POST", url: "/api/upload/image", params: { pathPrefix, filename }, data, contentType, timeoutMs: 180_000,
    }), delays);
    publicUrl = res?.data?.publicUrl;
  } else {
    const uploadId = newId();
    const parts = Math.ceil(blob.size / PART_BYTES);
    for (let i = 0; i < parts; i++) {
      const data = await blob.slice(i * PART_BYTES, (i + 1) * PART_BYTES).arrayBuffer();
      await withRetry(() => request({
        method: "PUT", url: "/api/upload/audio-part", params: { uploadId, index: String(i) }, data,
        contentType: "application/octet-stream", timeoutMs: 180_000,
      }), delays);
      onProgress?.(Math.round(((i + 1) / parts) * 95));
    }
    const res = await withRetry(() => request({
      method: "POST", url: "/api/upload/audio-complete",
      data: { uploadId, parts, size: blob.size, contentType, filename, pathPrefix },
      contentType: "application/json", timeoutMs: 300_000,
    }), delays);
    publicUrl = res?.data?.publicUrl;
  }
  if (!publicUrl) throw new Error("The voice note could not be uploaded. Try again.");
  onProgress?.(100);
  return seconds > 0 ? `${publicUrl}#d=${Math.max(1, Math.round(seconds))}` : publicUrl;
}
