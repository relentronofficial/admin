"use client";

import { useCallback, useEffect, useState } from "react";
import { homeService, type HomePerson } from "@/lib/api/services/home.service";
import { HomeSignIn } from "./HomeSignIn";
import { HomeLanding } from "./HomeLanding";

/** Sign-in for /home only. It never reads or changes the member session. */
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

  return (
    // Always dark: the logo and the shared phone field are drawn for dark only.
    <div className="dark min-h-screen bg-black text-white [color-scheme:dark]">
      {signOutError && (
        <p role="alert" className="px-4 py-2 text-center text-[14px] bg-red-950 text-red-100">
          {`You are still signed in. ${signOutError}`}
        </p>
      )}
      {state === "loading" ? (
        <p role="status" className="pt-[40vh] text-center text-[15px] text-white/70">
          Loading…
        </p>
      ) : state === "failed" ? (
        <div className="pt-[36vh] px-4 text-center">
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
        <HomeLanding profile={person.profile} isMember={person.isMember} onSignOut={signOut} />
      ) : (
        <HomeSignIn known={person} onPerson={enter} onSignOut={signOut} />
      )}
    </div>
  );
}
