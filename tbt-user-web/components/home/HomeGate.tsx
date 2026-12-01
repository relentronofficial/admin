"use client";

import { useEffect, useState } from "react";
import { clearHomeProfile, EMPTY_DETAILS, readHomeProfile, saveHomeProfile, type HomeProfile } from "./homeProfile";
import { HomeSignIn } from "./HomeSignIn";
import { HomeLanding } from "./HomeLanding";

/** Sign-in for /home only. It never reads or changes the member session. */
export function HomeGate() {
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<HomeProfile | null>(null);

  useEffect(() => {
    setProfile(readHomeProfile());
    setReady(true);
  }, []);

  return (
    // Always dark: the logo and the shared phone field are drawn for dark only.
    <div className="dark min-h-screen bg-black text-white [color-scheme:dark]">
      <p role="note" className="px-4 py-2 text-center text-[13px] bg-white/10 text-white/85">
        Design preview. No code is sent and no details are saved.
      </p>
      {!ready ? null : profile ? (
        <HomeLanding
          profile={profile}
          onSignOut={() => {
            clearHomeProfile();
            setProfile(null);
            window.scrollTo(0, 0);
          }}
        />
      ) : (
        <HomeSignIn
          initial={EMPTY_DETAILS}
          onDone={(p) => {
            saveHomeProfile(p);
            setProfile(p);
            window.scrollTo(0, 0);
          }}
        />
      )}
    </div>
  );
}
