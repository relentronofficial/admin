"use client";

/**
 * Floating call button (bottom-left, opposite the TBT Assistant). It lists the same
 * Expert Support Call types as the Mentorship page and opens the same booking panel
 * (SupportCallPanel): pick your account manager → date → free slot → confirm. The
 * "Join call" button in that panel turns on only inside the call's join window.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronRight, Coins, Lock, Phone, X } from "lucide-react";
import SupportCallPanel from "@/components/features/mentorship/SupportCallPanel";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { useMe } from "@/lib/hooks/useUser";
import { useSupportCallsSummary } from "@/lib/hooks/useSupportCalls";
import { usePodcastPlayer } from "@/lib/stores/usePodcastPlayer";
import type { SupportCallCategory } from "@/lib/api/services/supportCalls.service";
import { callCardHint, SUPPORT_CALL_TYPES } from "@/lib/supportCallHint";

/** Pages where a floating button would get in the way (same as the assistant). */
const HIDDEN_ON = ["/live", "/onboarding", "/psychometric"];

/** uiStrings keys for the menu labels (fallback: the Mentorship tile label). */
const LABEL_KEYS: Record<SupportCallCategory, string> = {
  sales_support: "callMenuSales",
  tech_support: "callMenuTech",
  content_support: "callMenuContent",
  ad_support: "callMenuMarketing",
  one_to_one: "callMenuMentor",
  group_call: "callMenuGroup",
};

export function FloatingCallButton() {
  const pathname = usePathname() || "/";
  const { uiStrings } = useSiteConfig();
  const t = useCallback(
    (key: string, fallback: string) => ((uiStrings as unknown as Record<string, unknown> | null)?.[key] as string | undefined) || fallback,
    [uiStrings],
  );
  const { data: me } = useMe();
  const active = (me as { status?: string } | undefined)?.status === "active";
  const { data: summary } = useSupportCallsSummary();
  const podcastOpen = usePodcastPlayer((s) => !!s.episode);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openCall, setOpenCall] = useState<{ category: SupportCallCategory; label: string } | null>(null);
  const closeCall = useCallback(() => setOpenCall(null), []);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [menuOpen]);

  const hidden = HIDDEN_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  // Only members whose plan includes at least one call type get the button.
  const anyIncluded = !!summary?.categories.some((c) => !(c.action === "locked" && c.lockedReason === "not_included"));
  if (hidden || !active || !summary || !anyIncluded) return null;

  const title = t("callMenuTitle", "Schedule a call");
  return (
    <>
      <div
        ref={wrapRef}
        className="fixed left-4 z-40 flex flex-col items-start gap-3"
        style={{ bottom: podcastOpen ? "calc(6.5rem + env(safe-area-inset-bottom, 0px))" : "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
      >
        {menuOpen && (
          <div
            id="floating-call-menu"
            role="menu"
            aria-label={title}
            className="w-[min(300px,calc(100vw-2rem))] rounded-2xl p-3"
            style={{ background: "#1a1a1d", border: "1px solid #2a2a2e", boxShadow: "0 16px 48px rgba(0,0,0,0.45)" }}
          >
            <div className="flex items-start justify-between gap-2 px-1 pb-2">
              <div>
                <p className="text-sm font-bold" style={{ color: "#f5f5f7" }}>{title}</p>
                <p className="text-[11px]" style={{ color: "#93939b" }}>
                  {t("callMenuSubtitle", "Book or manage your calls with your account manager")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label={t("callMenuClose", "Close")}
                className="p-1.5 rounded-lg shrink-0"
                style={{ background: "#202024", color: "#d0cfd4" }}
              >
                <X size={14} />
              </button>
            </div>
            <ul className="space-y-1.5">
              {SUPPORT_CALL_TYPES.map((c) => {
                const card = summary.categories.find((x) => x.category === c.category);
                const hint = callCardHint(card);
                const locked = !!hint?.locked;
                const label = t(LABEL_KEYS[c.category], c.label);
                return (
                  <li key={c.category}>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={locked}
                      data-call-category={c.category}
                      onClick={() => {
                        setMenuOpen(false);
                        setOpenCall({ category: c.category, label });
                      }}
                      className="w-full flex items-center gap-2 rounded-[10px] px-3 py-2.5 text-left transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                      style={{ background: "#242428" }}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold truncate" style={{ color: "#f5f5f7" }}>{label}</span>
                        {hint && (
                          <span className="flex items-center gap-1 text-[11px] font-semibold truncate" style={{ color: hint.color }}>
                            {hint.locked ? <Lock size={10} aria-hidden="true" /> : card?.action === "unlock_with_coins" || card?.action === "purchase_coins" ? <Coins size={10} aria-hidden="true" /> : null}
                            {hint.text}
                          </span>
                        )}
                      </span>
                      {!locked && <ChevronRight size={15} className="shrink-0" style={{ color: "#93939b" }} aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-controls={menuOpen ? "floating-call-menu" : undefined}
          aria-label={t("callMenuOpenLabel", "Schedule a call")}
          className="w-14 h-14 rounded-full grid place-items-center transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          style={{ background: "var(--color-accent)", color: "#fff", boxShadow: "0 8px 28px rgba(0,0,0,0.35)" }}
        >
          {menuOpen ? <X size={24} /> : <Phone size={24} />}
        </button>
      </div>
      {openCall && <SupportCallPanel category={openCall.category} label={openCall.label} onClose={closeCall} />}
    </>
  );
}
