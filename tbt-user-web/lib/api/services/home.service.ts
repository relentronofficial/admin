// The /home sign-in's API. Deliberately not apiClient: that client refreshes the
// member session on a 401, and /home must never touch that session.

export interface HomeDetails {
  fullName: string;
  email: string;
  state: string;
  city: string;
}

/** Answers to the survey questions; only the ones shown are sent. */
export interface HomeSurvey {
  stage: string;
  describes?: string;
  interest?: string;
  idea?: string;
  productType?: string;
  productDetail?: string;
  serviceType?: string;
  serviceDetail?: string;
  coachingType?: string;
  coachingDetail?: string;
  revenue?: string;
}

export interface HomeProfile extends HomeDetails {
  survey: HomeSurvey;
  path: string | null;
}

export interface HomeAnswers extends HomeDetails {
  survey: HomeSurvey;
  utm: Record<string, string> | null;
}

export interface HomePerson {
  phone: string;
  isMember: boolean;
  /** Has a mentorship batch: skips the questions and goes straight to /mentorship. */
  mentorship?: boolean;
  /** Null until the questions are answered. */
  profile: HomeProfile | null;
  /** What we already know, to start the form with. */
  details: Partial<HomeDetails>;
  /**
   * Set by sign-in and by saving the questions: true when the member session
   * was started too (a new person gets a Courses-and-Community account once the
   * questions are answered).
   */
  memberSession?: boolean;
}

/** What a ZRM workshop day shows this person. Links are only sent when the day allows them. */
export type ZrmDayState = "locked" | "upcoming" | "live" | "ask" | "done" | "recording_pending";

export interface ZrmBonusVideo {
  id: string;
  title: string;
  embedUrl: string;
  thumbnailUrl: string | null;
}

/** A task to do after the session. The member can tick it off on the ZRM course page. */
export interface ZrmTask {
  title: string;
  detail: string | null;
  /** Ticked off by this person. */
  done?: boolean;
}

export interface ZrmDay {
  dayNumber: number;
  title: string;
  description: string | null;
  startsAt: string | null;
  endsAt: string | null;
  state: ZrmDayState;
  answer: "yes" | "no" | null;
  verified: boolean;
  zoomJoinUrl: string | null;
  recordingEmbedUrl: string | null;
  zoomRecordingUrl: string | null;
  /** Sent only to people who said Yes (or were marked attended). */
  tasks: ZrmTask[];
  bonusVideos: ZrmBonusVideo[];
}

export interface ZrmView {
  run: { id: string; title: string; subtitle: string | null } | null;
  serverNow: string;
  days: ZrmDay[];
  /** All 3 days completed: the certificate is ready. */
  allCompleted?: boolean;
  /** Ticked "get ready" items. */
  prep?: string[];
  /** How many 3-day completion bonus videos exist (sent to everyone). */
  completionBonusCount?: number;
  /** The completion bonus videos — sent only once all 3 days were attended. */
  completionBonusVideos?: ZrmBonusVideo[];
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/home${path}`, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not connect. Please check your internet and try again.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(typeof json?.error === "string" ? json.error : "Something went wrong. Please try again.");
  }
  return json.data as T;
}

export const homeService = {
  me: () => call<HomePerson | null>("GET", "/me"),
  sendCode: (phone: string) => call<{ phone: string }>("POST", "/code", { phone }),
  verify: (phone: string, code: string) => call<HomePerson>("POST", "/verify", { phone, code }),
  saveProfile: (answers: HomeAnswers) => call<HomePerson>("PUT", "/profile", answers),
  savePath: (path: string) => call<{ path: string }>("PUT", "/path", { path }),
  logout: () => call<null>("POST", "/logout", {}),
  /** Starts the member session for someone already signed in on /home. */
  enter: () => call<{ memberSession: boolean }>("POST", "/enter", {}),
  zrm: () => call<ZrmView>("GET", "/zrm"),
  answerZrm: (dayNumber: number, attended: boolean) =>
    call<ZrmView>("POST", `/zrm/days/${dayNumber}/answer`, { attended }),
};
