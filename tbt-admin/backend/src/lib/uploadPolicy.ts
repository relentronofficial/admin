/**
 * Rules for direct-to-storage uploads (POST /api/upload/presigned-url).
 * Files land on the public CDN, so a type a browser would run as a page or
 * script (HTML, SVG, XML, JavaScript) could host phishing or attack pages under
 * our CDN's name. Members never get those; admins may upload SVG (logos, icons).
 */
const NEVER = [/^text\/html\b/i, /^application\/xhtml\+xml\b/i, /javascript/i, /ecmascript/i, /^application\/(x-)?shockwave-flash\b/i];
const ADMIN_ONLY = [/^image\/svg\+xml\b/i, /^(application|text)\/xml\b/i];

export function uploadTypeProblem(contentType: string, isAdmin: boolean): string | null {
  const ct = contentType.trim();
  if (!/^[\w.+-]+\/[\w.+-]+(\s*;.*)?$/.test(ct)) return 'Unsupported file type.';
  if (NEVER.some((r) => r.test(ct))) return 'This file type cannot be uploaded.';
  if (!isAdmin && ADMIN_ONLY.some((r) => r.test(ct))) return 'This file type cannot be uploaded.';
  return null;
}

/** A file name safe to use as the last part of a storage key: no folders, no odd characters, at most 120 characters. */
export function safeUploadName(filename: string): string {
  const base = String(filename).split(/[\\/]/).pop() ?? '';
  const clean = base.normalize('NFKC').replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '_').replace(/^\.+/, '');
  return (clean || 'file').slice(-120);
}

/** A folder path safe to put in a storage key: only letters, digits, - _ and /, no "..", no leading or trailing /. */
export function safeUploadPrefix(prefix: string | undefined, fallback: string): string {
  const parts = String(prefix ?? '').split('/').map((p) => p.replace(/[^\w-]+/g, '')).filter((p) => p && p !== '..');
  return parts.length ? parts.join('/').slice(0, 200) : fallback;
}

/**
 * The storage key for an upload. A member's file always goes under their own
 * folder, so they can never write into another member's or the site's folders.
 */
export function uploadKey(opts: { filename: string; pathPrefix?: string; memberId?: string | null; now?: number; nonce?: string }): string {
  const name = safeUploadName(opts.filename);
  const stamp = `${opts.now ?? Date.now()}${opts.nonce ? `-${opts.nonce}` : ''}`;
  if (opts.memberId) {
    const sub = safeUploadPrefix(opts.pathPrefix, 'uploads');
    return `members/${opts.memberId}/${sub}/${stamp}-${name}`;
  }
  return `${safeUploadPrefix(opts.pathPrefix, 'admins/photos')}/${stamp}-${name}`;
}
