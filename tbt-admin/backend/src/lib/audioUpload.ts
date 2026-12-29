/**
 * Voice notes of any length. One request to the API can carry at most 32 MB
 * (Cloud Run) and a long request dies on a weak connection, so the browser and
 * the app send a long recording as small parts, each retried on its own. The
 * parts wait in Bunny Storage under the uploader's own folder; completing the
 * upload joins them into one file and removes them.
 */
import { safeUploadPrefix, uploadKey } from './uploadPolicy.js';

export const AUDIO_PART_BYTES = 4 * 1024 * 1024;
/** What one part request may carry (a little above AUDIO_PART_BYTES). */
export const AUDIO_PART_LIMIT = 8 * 1024 * 1024;
/** Safety stop, not a product limit: 4 GB is more than two days of speech. */
export const MAX_AUDIO_PARTS = 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PartStore {
  put(key: string, body: Uint8Array | ReadableStream<Uint8Array>, contentType: string, size: number): Promise<void>;
  get(key: string): Promise<ReadableStream<Uint8Array>>;
  remove(key: string): Promise<void>;
  /** True when a file of exactly this size is stored under the key. */
  exists(key: string, size: number): Promise<boolean>;
}

/** Where a part waits. The folder comes from the login, never from the request. */
export function partKey(owner: { memberId: string | null }, uploadId: string, index: number): string {
  const root = owner.memberId ? `members/${owner.memberId}` : 'admins';
  return `${root}/voice-parts/${uploadId.toLowerCase()}/${index}`;
}

export type PartCheck = { ok: true; index: number } | { ok: false; error: string };

export function checkPart(uploadId: unknown, index: unknown, size: number): PartCheck {
  const i = Number(index);
  if (typeof uploadId !== 'string' || !UUID.test(uploadId)) return { ok: false, error: 'uploadId must be a UUID' };
  if (index === undefined || index === '' || !Number.isInteger(i) || i < 0 || i >= MAX_AUDIO_PARTS) return { ok: false, error: 'Invalid part number' };
  if (size <= 0) return { ok: false, error: 'This part is empty' };
  return { ok: true, index: i };
}

export type CompleteCheck =
  | { ok: true; uploadId: string; parts: number; size: number; contentType: string; filename: string; pathPrefix: string }
  | { ok: false; error: string };

export function checkComplete(body: unknown): CompleteCheck {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.uploadId !== 'string' || !UUID.test(b.uploadId)) return { ok: false, error: 'uploadId must be a UUID' };
  const parts = Number(b.parts);
  if (!Number.isInteger(parts) || parts < 1 || parts > MAX_AUDIO_PARTS) return { ok: false, error: 'Invalid number of parts' };
  const size = Number(b.size);
  if (!Number.isInteger(size) || size < 1 || size > parts * AUDIO_PART_LIMIT) return { ok: false, error: 'Invalid size' };
  const contentType = String(b.contentType ?? '').split(';')[0].trim().toLowerCase();
  if (!/^audio\/[\w.+-]+$/.test(contentType)) return { ok: false, error: 'Only audio can be uploaded here' };
  return {
    ok: true, uploadId: b.uploadId, parts, size, contentType,
    filename: typeof b.filename === 'string' && b.filename ? b.filename : 'voice-note',
    pathPrefix: safeUploadPrefix(typeof b.pathPrefix === 'string' ? b.pathPrefix : undefined, 'voice-notes'),
  };
}

/** The parts one after another, read only as fast as the destination takes them. */
export function joinParts(store: PartStore, keys: string[], expected: number): ReadableStream<Uint8Array> {
  let i = 0;
  let seen = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          if (i >= keys.length) {
            if (seen !== expected) throw new Error(`Voice note incomplete: ${seen} of ${expected} bytes`);
            controller.close();
            return;
          }
          reader = (await store.get(keys[i++])).getReader();
        }
        const { done, value } = await reader.read();
        if (done) { reader = null; continue; }
        if (!value?.byteLength) continue;
        seen += value.byteLength;
        controller.enqueue(value);
        return;
      }
    },
    async cancel(reason) { await reader?.cancel(reason).catch(() => {}); },
  });
}

/**
 * Joins the parts into the final file and returns its storage key. Safe to
 * repeat: the key depends only on the upload, the parts are kept if joining
 * fails, and a finished upload (its answer got lost) just returns its key.
 */
export async function completeAudioUpload(
  store: PartStore, owner: { memberId: string | null }, c: Extract<CompleteCheck, { ok: true }>,
): Promise<string> {
  const keys = Array.from({ length: c.parts }, (_, i) => partKey(owner, c.uploadId, i));
  const key = uploadKey({ filename: c.filename, pathPrefix: c.pathPrefix, memberId: owner.memberId, now: 0, nonce: c.uploadId.toLowerCase() });
  if (await store.exists(key, c.size)) return key;
  await store.put(key, joinParts(store, keys, c.size), c.contentType, c.size);
  await Promise.all(keys.map((k) => store.remove(k).catch(() => {})));
  return key;
}

export function bunnyPartStore(
  cfg: { hostname: string; zone: string; accessKey: string }, fetchFn: typeof fetch = fetch,
): PartStore {
  const url = (key: string) => `https://${cfg.hostname}/${cfg.zone}/${key}`;
  const headers = { AccessKey: cfg.accessKey };
  return {
    async put(key, body, contentType, size) {
      const res = await fetchFn(url(key), {
        method: 'PUT', body: body as any, duplex: 'half',
        headers: { ...headers, 'Content-Type': contentType, 'Content-Length': String(size) },
      } as any);
      if (!res.ok) throw new Error(`Storage refused the file (${res.status})`);
    },
    async get(key) {
      const res = await fetchFn(url(key), { headers });
      if (!res.ok || !res.body) throw new Error(`A part of the voice note is missing (${res.status})`);
      return res.body as ReadableStream<Uint8Array>;
    },
    async remove(key) { await fetchFn(url(key), { method: 'DELETE', headers }); },
    async exists(key, size) {
      const res = await fetchFn(url(key), { headers });
      await res.body?.cancel().catch(() => {});
      return res.ok && Number(res.headers.get('content-length')) === size;
    },
  };
}
