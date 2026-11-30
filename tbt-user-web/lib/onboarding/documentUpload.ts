// Documents step helpers (pure, so they can be unit-tested).

/** Cloud Run refuses request bodies over 32 MiB, so a larger file could never arrive. */
export const DOC_MAX_BYTES = 30 * 1024 * 1024;

/** Why a chosen document can't be uploaded, or null. */
export function documentFileError(file: { type: string; size: number }): string | null {
  if (!file.type.startsWith("image/") && file.type !== "application/pdf") return "not a PDF or image";
  if (file.size === 0) return "empty file";
  if (file.size > DOC_MAX_BYTES) return "larger than 30 MB";
  return null;
}

/** File name shown for an uploaded document (stored as ".../<timestamp>-<name>"). */
export function documentFileName(url: string): string {
  const last = url.split(/[?#]/)[0].split("/").pop() ?? "";
  try {
    return decodeURIComponent(last).replace(/^\d{10,}-/, "");
  } catch {
    return last;
  }
}
