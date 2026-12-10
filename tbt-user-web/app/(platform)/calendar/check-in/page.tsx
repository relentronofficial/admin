"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Coins, Loader2, XCircle } from "lucide-react";
import { useSiteConfig } from "@/lib/context/SiteConfigContext";
import { useCheckInPlannerEvent } from "@/lib/hooks/usePlanner";

// Opened by scanning the event's check-in QR (admin → Calendar → Check-in):
// /calendar/check-in?e=<eventId>&c=<code>. Checks the member in once and shows the coins earned.

const DEFAULTS = {
  calendarCheckingIn: "Checking you in…",
  calendarCheckedIn: "You're checked in!",
  calendarAlreadyCheckedIn: "You're already checked in.",
  calendarCheckInPoints: "+{n} coins added to your wallet",
  calendarCheckInFailed: "Could not check you in",
  calendarCheckInBadLink: "This check-in link is incomplete. Scan the QR at the venue again.",
  calendarBackToCalendar: "Back to calendar",
} as const;
type Key = keyof typeof DEFAULTS;

export default function CheckInPage() {
  const { uiStrings } = useSiteConfig();
  const t = (k: Key, n?: number) => (((uiStrings as any)?.[k] as string | undefined) ?? DEFAULTS[k]).replace("{n}", String(n ?? ""));
  const checkIn = useCheckInPlannerEvent();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = new URLSearchParams(window.location.search);
    const eventId = q.get("e"), code = q.get("c");
    if (!eventId || !code) { setError(t("calendarCheckInBadLink")); return; }
    checkIn.mutateAsync({ eventId, code }).catch((err: any) => setError(err?.message || t("calendarCheckInFailed")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const res = checkIn.data;
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md flex-col items-center justify-center px-6 py-16 text-center">
      {error ? (
        <>
          <XCircle size={56} className="text-red-500" />
          <h1 className="mt-4 text-xl font-bold text-foreground">{t("calendarCheckInFailed")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{error}</p>
        </>
      ) : !res ? (
        <>
          <Loader2 size={40} className="animate-spin text-muted-foreground" />
          <p className="mt-4 text-sm text-muted-foreground">{t("calendarCheckingIn")}</p>
        </>
      ) : (
        <>
          <CheckCircle2 size={56} style={{ color: "var(--color-success, #16a34a)" }} />
          <h1 className="mt-4 text-xl font-bold text-foreground">{res.already ? t("calendarAlreadyCheckedIn") : t("calendarCheckedIn")}</h1>
          <p className="mt-1 text-base font-semibold text-foreground">{res.title}</p>
          {res.points > 0 && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold"
              style={{ background: "color-mix(in srgb, var(--color-accent) 14%, transparent)", color: "var(--color-accent)" }}>
              <Coins size={15} /> {t("calendarCheckInPoints", res.points)}
            </p>
          )}
        </>
      )}
      <Link href="/calendar" className="mt-8 text-sm font-semibold underline" style={{ color: "var(--color-accent)" }}>
        {t("calendarBackToCalendar")}
      </Link>
    </div>
  );
}
