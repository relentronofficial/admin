/**
 * Proof items for a lesson task submission: any number of uploaded files
 * (images, videos, PDFs, documents, audio…) and links, in the member's order.
 * Stored in `task_submissions.proof_items` (JSONB, startup DDL). The first
 * item's URL is also written to `proof_url`, so older readers (admin pages,
 * the mobile app) still see a proof.
 *
 * Pure: no I/O, so it is unit-tested in taskProofItems.test.ts.
 */

export type ProofItemKind = 'file' | 'link';

export interface ProofItem {
  kind: ProofItemKind;
  url: string;
  /** Original filename for files, or a label for links. */
  name?: string | null;
  /** MIME type of an uploaded file (image/png, video/mp4, application/pdf…). */
  mimeType?: string | null;
  /** Bytes, for uploaded files. */
  size?: number | null;
}

export const MAX_PROOF_ITEMS = 20;
const MAX_URL = 2048;
const MAX_NAME = 200;

/** An absolute http(s) URL, adding https:// to a bare domain; null otherwise. */
export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!v || v.length > MAX_URL) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function cleanText(raw: unknown, max: number): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return v ? v.slice(0, max) : null;
}

export type NormalizeResult = { ok: true; items: ProofItem[] } | { ok: false; message: string };

/**
 * Validates what a member sent. Drops nothing silently: an unusable entry is an
 * error the member sees, so they never think a file was submitted when it wasn't.
 * Exact duplicate URLs are merged.
 */
export function normalizeProofItems(input: unknown): NormalizeResult {
  if (input === undefined || input === null) return { ok: true, items: [] };
  if (!Array.isArray(input)) return { ok: false, message: 'proofItems must be a list' };
  if (input.length > MAX_PROOF_ITEMS) {
    return { ok: false, message: `You can attach at most ${MAX_PROOF_ITEMS} files and links` };
  }
  const items: ProofItem[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of input.entries()) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const kind = r.kind === 'file' || r.kind === 'link' ? r.kind : null;
    if (!kind) return { ok: false, message: `Item ${i + 1}: kind must be "file" or "link"` };
    const url = safeHttpUrl(r.url);
    if (!url) return { ok: false, message: `Item ${i + 1}: not a valid http(s) link` };
    if (seen.has(url)) continue;
    seen.add(url);
    const size = typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0 ? Math.round(r.size) : null;
    items.push({
      kind,
      url,
      name: cleanText(r.name, MAX_NAME),
      mimeType: kind === 'file' ? cleanText(r.mimeType, 120) : null,
      size: kind === 'file' ? size : null,
    });
  }
  return { ok: true, items };
}

/**
 * The proof items to show for a stored submission: the saved list, or — for a
 * submission made before multiple items existed — its single proof_url.
 */
export function storedProofItems(proofItems: unknown, proofUrl: string | null | undefined, proofType?: string | null): ProofItem[] {
  if (Array.isArray(proofItems) && proofItems.length) {
    const n = normalizeProofItems(proofItems);
    if (n.ok) return n.items;
  }
  const url = safeHttpUrl(proofUrl);
  if (!url) return [];
  const kind: ProofItemKind = proofType === 'link' || proofType === 'video' ? 'link' : 'file';
  return [{ kind, url, name: null, mimeType: null, size: null }];
}
