"use client";

interface Props {
  name: string;
  /** What they do, from their answers. */
  line: string;
  place: string;
  path?: string;
}

/** The tribe card: fills in as the person answers, then greets them on the page. */
export function MemberCard({ name, line, place, path }: Props) {
  return (
    <div
      className="relative w-full max-w-[420px] aspect-[1.6] rounded-2xl overflow-hidden border border-white/15 p-5 sm:p-6 flex flex-col justify-between text-white"
      style={{
        background:
          "linear-gradient(135deg, color-mix(in srgb, var(--color-accent, #c70000) 85%, #000) 0%, color-mix(in srgb, var(--color-accent, #c70000) 30%, #000) 55%, #0b0b0b 100%)",
      }}
    >
      <div className="relative flex items-start justify-between gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/tbt_logo.png" alt="" aria-hidden className="h-9 w-auto brightness-0 invert" />
        {path && <p className="text-[12px] font-bold rounded-full bg-black/40 px-3 py-1">{path}</p>}
      </div>
      <div className="relative min-w-0">
        <p className={`text-[22px] sm:text-[26px] leading-tight font-extrabold truncate ${name.trim() ? "" : "text-white/60"}`}>
          {name.trim() || "Your name"}
        </p>
        <p className={`mt-1 text-[15px] truncate ${line ? "text-white/90" : "text-white/60"}`}>{line || "Your business"}</p>
        <p className={`mt-3 text-[13px] truncate ${place.trim() ? "text-white/80" : "text-white/60"}`}>{place.trim() || "Your city"}</p>
      </div>
    </div>
  );
}
