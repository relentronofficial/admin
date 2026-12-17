"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ClipboardList, X, CheckCircle2 } from "lucide-react";
import { useMe } from "@/lib/hooks/useUser";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { useSuppressAds } from "@/lib/ads/useRegisterMedia";
import { onboardingService, type OnboardingReminderClaim } from "@/lib/api/services/onboarding.service";

/** Ask the server again this often; it decides whether one is due (max 5 a day, 2½ h apart). */
const CHECK_EVERY_MS = 10 * 60_000;
/** First check shortly after sign-in / page load, not over the very first paint. */
const FIRST_CHECK_MS = 8_000;
const STILL_TO_DO = ["awaiting_kyc", "changes_requested"];
const BLOCKED = ["inactive", "suspended", "paused"];

/**
 * "Finish your onboarding form" reminder for members whose form is not
 * submitted yet. The schedule lives on the server
 * (backend lib/onboardingReminder.ts): up to 5 pop-ups per day, at least
 * 2½ hours apart, every day, until the form is submitted. Never on the form itself.
 */
export function OnboardingReminder() {
  const { data: me } = useMe();
  const pathname = usePathname() ?? "";
  const onForm = pathname.startsWith("/onboarding");
  const eligible = !!me && STILL_TO_DO.includes((me as any).verificationStatus ?? "")
    && !BLOCKED.includes((me as any).status ?? "");

  const [reminder, setReminder] = useState<OnboardingReminderClaim | null>(null);
  const openRef = useRef(false);
  const busyRef = useRef(false);
  openRef.current = !!reminder;

  const check = useCallback(async () => {
    if (!eligible || onForm || openRef.current || busyRef.current) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    busyRef.current = true;
    try {
      const res: any = await onboardingService.claimReminder();
      if (res?.data?.show) setReminder(res.data);
    } catch {
      /* no reminder this time; the next check asks again */
    } finally {
      busyRef.current = false;
    }
  }, [eligible, onForm]);

  useEffect(() => {
    if (!eligible || onForm) return;
    const first = setTimeout(check, FIRST_CHECK_MS);
    const every = setInterval(check, CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearTimeout(first); clearInterval(every); document.removeEventListener("visibilitychange", onVisible); };
  }, [eligible, onForm, check]);

  // Moving onto the form closes it: they're doing what it asked.
  useEffect(() => { if (onForm) setReminder(null); }, [onForm]);

  if (!reminder || onForm || typeof document === "undefined") return null;
  return createPortal(<ReminderDialog reminder={reminder} onClose={() => setReminder(null)} />, document.body);
}

function ReminderDialog({ reminder, onClose }: { reminder: OnboardingReminderClaim; onClose: () => void }) {
  useSuppressAds("onboarding-reminder");
  const router = useRouter();
  const { uiStrings } = useSiteConfig();
  const u = (uiStrings ?? {}) as Record<string, string | undefined>;
  const changes = !!reminder.changesRequested;
  const t = {
    title: changes
      ? (u.onboardingReminderChangesTitle ?? "Please update your onboarding form")
      : (u.onboardingReminderTitle ?? "Complete your onboarding form"),
    body: changes
      ? (u.onboardingReminderChangesBody ?? "Our team asked for a few changes before approving your account.")
      : (u.onboardingReminderBody ?? "A few required details are still missing. Finish your form so our team can review and approve your account."),
    cta: u.onboardingReminderCta ?? "Complete now",
    later: u.onboardingReminderLater ?? "Remind me later",
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const goToForm = () => { onClose(); router.push("/onboarding"); };

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4"
      style={{ background: "var(--color-backdrop)", backdropFilter: "blur(6px)" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-reminder-title"
    >
      <div
        className="relative max-w-md w-full rounded-2xl p-6 sm:p-7"
        style={{
          background: "var(--color-modal-bg)",
          border: "1px solid var(--color-border-subtle)",
          boxShadow: "0 24px 64px rgba(0,0,0,0.6)",
        }}
      >
        <button onClick={onClose} aria-label={t.later} className="absolute top-4 right-4 text-muted-foreground hover:text-foreground transition-colors">
          <X size={18} />
        </button>

        <div
          className="w-12 h-12 rounded-full flex items-center justify-center mb-4"
          style={{
            background: "color-mix(in srgb, var(--color-accent) 12%, transparent)",
            border: "1px solid color-mix(in srgb, var(--color-accent) 28%, transparent)",
          }}
        >
          <ClipboardList size={20} style={{ color: "var(--color-accent)" }} />
        </div>

        <h2 id="onboarding-reminder-title" className="text-foreground text-[18px] font-bold mb-2 leading-snug">{t.title}</h2>
        <p className="text-muted-foreground text-sm leading-relaxed mb-4">{t.body}</p>

        {changes && reminder.reviewNote ? (
          <p
            className="text-sm leading-relaxed mb-4 rounded-xl px-3 py-2.5 whitespace-pre-line"
            style={{ background: "color-mix(in srgb, var(--color-alert) 10%, transparent)", color: "var(--color-text-normal)" }}
          >
            {reminder.reviewNote}
          </p>
        ) : null}

        {reminder.items?.length ? (
          <ul className="mb-6 space-y-2">
            {reminder.items.map((item) => (
              <li key={item} className="flex items-start gap-2 text-sm" style={{ color: "var(--color-text-normal)" }}>
                <CheckCircle2 size={15} className="shrink-0 mt-0.5" style={{ color: "var(--color-text-subtle)" }} />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <button
          onClick={goToForm}
          className="w-full py-3 rounded-xl text-sm font-semibold text-white mb-2.5 transition-opacity hover:opacity-90"
          style={{ background: "var(--color-accent)" }}
        >
          {t.cta}
        </button>
        <button
          onClick={onClose}
          className="w-full py-2.5 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          style={{ background: "var(--color-surface-overlay)", border: "1px solid var(--color-border-subtle)" }}
        >
          {t.later}
        </button>
      </div>
    </div>
  );
}
