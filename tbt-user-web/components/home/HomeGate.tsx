"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { homeService, type HomePerson } from "@/lib/api/services/home.service";
import { HomeBackground } from "./HomeBackground";
import { HomeHeader } from "./HomeHeader";
import { HomeSignIn } from "./HomeSignIn";
import css from "./homeLogin.module.css";

/** Where everyone goes once signed in: the course list (the ZRM workshop is one of the courses). */
export const AFTER_SIGN_IN = "/courses";
/** Mentorship (batch) members go straight to the full app, where the mentorship courses are. */
export const MENTORSHIP_HOME = "/mentorship";

/**
 * /home is the login page: mobile number, code, then the questions. Once they
 * are answered the person also has a member session (a new person gets an
 * account that sees Courses and Community only) and is sent to /courses.
 */
export function HomeGate() {
  const router = useRouter();
  const [state, setState] = useState<"loading" | "failed" | "ready" | "leaving">("loading");
  const [person, setPerson] = useState<HomePerson | null>(null);
  const [error, setError] = useState("");

  const leave = useCallback(
    (to: string) => {
      setState("leaving");
      router.replace(to);
    },
    [router],
  );

  /** Signed in with the questions answered: start the member session if needed, then go. */
  const enter = useCallback(
    async (p: HomePerson) => {
      setPerson(p);
      setError("");
      // Mentorship members skip the questions; everyone else answers them first.
      if (!p.profile && !p.mentorship) {
        setState("ready");
        return;
      }
      try {
        const started = p.memberSession ?? (await homeService.enter()).memberSession;
        if (started) return leave(p.mentorship ? MENTORSHIP_HOME : AFTER_SIGN_IN);
        setError("We could not open your account. Please contact support.");
      } catch (e) {
        setError((e as Error).message);
      }
      setState("ready");
    },
    [leave],
  );

  const load = useCallback(() => {
    setState("loading");
    homeService.me().then(
      (p) => (p ? enter(p) : (setPerson(null), setState("ready"))),
      () => setState("failed"),
    );
  }, [enter]);
  useEffect(load, [load]);

  // Set when this session was ended because the account signed in on another device.
  useEffect(() => {
    try {
      if (sessionStorage.getItem("tbt_session_kicked")) {
        sessionStorage.removeItem("tbt_session_kicked");
        setError("Your account was signed in on another device, so you were signed out here.");
      }
    } catch {}
  }, []);

  const signOut = async () => {
    setError("");
    try {
      await homeService.logout();
      setPerson(null);
      setState("ready");
      window.scrollTo(0, 0);
    } catch (e) {
      setError(`You are still signed in. ${(e as Error).message}`);
    }
  };

  const goToSignIn = () => {
    const box = document.getElementById("sign-in");
    box?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    box?.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
  };

  return (
    // Always dark: the logo and the shared phone field are drawn for dark only.
    <div className={`dark min-h-screen text-white [color-scheme:dark] ${css.page}`}>
      <HomeBackground />
      <HomeHeader signedIn={!!person} onLogin={goToSignIn} onSignOut={signOut} />
      {error && (
        <p role="alert" className="mx-auto mt-2 max-w-6xl px-4 py-2.5 text-center text-[14px] rounded-xl border border-red-500/30 bg-red-950/70 text-red-100 backdrop-blur">
          {error}
        </p>
      )}
      <main>
        {state === "loading" || state === "leaving" ? (
          <p role="status" className="pt-[40vh] flex items-center justify-center gap-3 text-[15px] text-white/70">
            <span aria-hidden className={css.spinner} />
            {state === "leaving" ? "Opening your courses…" : "Loading…"}
          </p>
        ) : state === "failed" ? (
          <div className="pt-[36vh] px-4 text-center">
            <p role="alert" className="text-[16px]">
              This page could not load.
            </p>
            <button
              type="button"
              onClick={load}
              className={`mt-4 min-h-12 px-6 rounded-xl text-[16px] font-bold ${css.primary}`}
            >
              Try again
            </button>
          </div>
        ) : person?.profile || person?.mentorship ? (
          <div className="pt-[30vh] px-4 text-center">
            <button
              type="button"
              onClick={() => enter(person)}
              className={`min-h-12 px-6 rounded-xl text-[16px] font-bold ${css.primary}`}
            >
              Go to my courses
            </button>
          </div>
        ) : (
          <section id="sign-in" aria-label="Login" className="scroll-mt-4">
            <HomeSignIn known={person} onPerson={enter} onSignOut={signOut} />
          </section>
        )}
      </main>
    </div>
  );
}
