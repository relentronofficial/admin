"use client";

import { useCallback, useEffect, useState } from "react";
import { homeService, type HomePerson } from "@/lib/api/services/home.service";
import { HomeHeader } from "./HomeHeader";
import { HomeHero } from "./HomeHero";
import { HomeSignIn } from "./HomeSignIn";
import { ZrmHome } from "./ZrmHome";

/**
 * /home: header, the hero (image + countdown, for everyone) and below it the
 * sign-in or the workshop. Signing in with a member's number also starts their
 * member session (done by the server), so the header then offers Mentorship and
 * Courses; anyone else gets Home only.
 */
export function HomeGate() {
  const [state, setState] = useState<"loading" | "failed" | "ready">("loading");
  const [person, setPerson] = useState<HomePerson | null>(null);
  const [signOutError, setSignOutError] = useState("");

  const load = useCallback(() => {
    setState("loading");
    homeService.me().then(
      (p) => {
        setPerson(p);
        setState("ready");
      },
      () => setState("failed"),
    );
  }, []);
  useEffect(load, [load]);

  const enter = (p: HomePerson) => {
    setPerson(p);
    if (p.profile) window.scrollTo(0, 0);
  };
  const signOut = async () => {
    setSignOutError("");
    try {
      await homeService.logout();
      setPerson(null);
      window.scrollTo(0, 0);
    } catch (e) {
      setSignOutError((e as Error).message);
    }
  };

  const goToSignIn = () => {
    const box = document.getElementById("sign-in");
    box?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    box?.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
  };
  const signedInAs = state !== "ready" || !person ? null : person.isMember ? "member" : "user";

  return (
    // Always dark: the logo and the shared phone field are drawn for dark only.
    <div className="dark min-h-screen bg-black text-white [color-scheme:dark]">
      <HomeHeader signedInAs={signedInAs} onLogin={goToSignIn} onSignOut={signOut} />
      {signOutError && (
        <p role="alert" className="px-4 py-2 text-center text-[14px] bg-red-950 text-red-100">
          {`You are still signed in. ${signOutError}`}
        </p>
      )}
      <main>
      <HomeHero signedIn={!!person?.profile} />
      {state === "loading" ? (
        <p role="status" className="py-16 text-center text-[15px] text-white/70">
          Loading…
        </p>
      ) : state === "failed" ? (
        <div className="py-16 px-4 text-center">
          <p role="alert" className="text-[16px]">
            This page could not load.
          </p>
          <button
            type="button"
            onClick={load}
            className="mt-4 min-h-12 px-6 rounded-lg text-[16px] font-bold"
            style={{ background: "var(--color-accent, #c70000)" }}
          >
            Try again
          </button>
        </div>
      ) : person?.profile ? (
        <ZrmHome profile={person.profile} />
      ) : (
        <section id="sign-in" aria-label="Login" className="scroll-mt-4 border-t border-white/10">
          <HomeSignIn known={person} onPerson={enter} onSignOut={signOut} />
        </section>
      )}
      </main>
    </div>
  );
}
