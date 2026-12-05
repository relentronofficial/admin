# ZRM Workshop on /home — Speckit

**ZRM = Zero Rupee Marketing.** A 3-day live workshop on Zoom. After signing in at `/home`, a person sees the three days, joins each live call, and catches up on recordings. Each day unlocks the next one. Admins set the dates, Zoom links and recordings. They also mark who attended; people marked as attended get bonus videos.

Status: **draft for review, 2026-12-03**. Nothing is built yet.

Read before building: `SELF_ONBOARDING_SPECKIT.md` is unrelated. The `/home` sign-in is its own system (below), not member auth.

---

## 1. What exists today (do not break)

| Piece | Where | Keep / change |
|---|---|---|
| `/home` route | `tbt-user-web/app/home/page.tsx` → `components/home/HomeGate.tsx` | **Keep.** It is outside `(platform)`: no Navbar, no SubscriptionGate, `noindex`. |
| Sign-in (phone → code by WhatsApp/SMS → survey) | `components/home/HomeSignIn.tsx`, backend `modules/home` at `/api/home` (`/code`, `/verify`, `/me`, `/profile`, `/logout`) | **Keep as is.** It has its own `tbt_home` cookie (`Path=/api/home`) and its own tables `home_signups` / `home_sessions`. It never touches member sessions. |
| Survey after the code (Name, Email, State, City, stage, "What best describes you", tbtmart page 2, UTM) | `HomeSignIn.tsx`, `lib/homeSurvey.ts` | **Keep** (see open question Q1). |
| Signed-in content (hero, MemberCard, business path picker, "inside TBT", support calls) | `components/home/HomeLanding.tsx`, `MemberCard.tsx` | **Remove from the page.** Replace with the ZRM workshop view (§3). `PUT /api/home/path` stays in the API but nothing calls it. |
| Admin "Home sign-ups" list | `admin-panel/app/home-signups/`, `GET /api/home/admin/signups` | **Keep.** Add an attendance column (§5.3). |

Identity for everything below is the **/home sign-in phone** (`home_signups.phone_e164`, E.164). A person does not need to be a TBT member. When they are, `home_signups.member_id` is set; ZRM does not use it.

---

## 2. Concepts

- **Run**: one edition of the workshop, e.g. "ZRM — December 2026". It has exactly 3 days. Admins can create several runs. **Exactly one run is "live"**, and `/home` shows that one (Q2).
- **Day** (1, 2, 3), per run:
  - title, plus an optional short description
  - date and start/end time, in IST (for example, 9 Dec 2026, 09:00–11:00)
  - Zoom join link (URL)
  - Zoom recording link (external URL, used for the "No" answer)
  - uploaded recording (a Bunny Stream video, played on our site, for the "Yes" answer)
  - bonus videos (0..n, Bunny Stream), shown only to people an admin marked as attended
- **Progress**: per person, per day.
  - `answer`: did they attend? `yes` / `no`, or no answer yet
  - `answered_at`
  - `completed_at`
  - `verified`: an admin marked them **Attended** (`verified_at`, `verified_by_admin_id`)

---

## 3. Member experience (`/home`, signed in)

Same branding as today's `/home`: always dark, black background, `/tbt_logo.png` in the header, `var(--color-accent, #c70000)` for buttons, the same type scale (`text-[38px] sm:text-[52px]` hero, `H2` sections), a 16 px gutter, and nothing wider than the screen on phones. Sign-out stays in the header.

### 3.1 Page layout

1. Header: the logo, the person's first name, and Sign out.
2. Hero: "Zero Rupee Marketing — 3-day live workshop", the run's dates, and one line on what they will learn (admin-editable run subtitle).
3. **Three day cards**, in order: Day 1, Day 2, Day 3. Each card shows its title, its date and time ("Tue, 9 Dec · 9:00–11:00 AM IST") and its state (§3.2).
4. Bonus section: appears only once at least one bonus video is unlocked (§3.4).
5. No live run: "The next ZRM workshop dates will be announced soon."

### 3.2 States of a day card

The server works out one state per day (§4) and sends it with the day:

| State | When | Card shows |
|---|---|---|
| `locked` | The previous day is neither completed nor over yet | Lock icon, "Opens once Day N−1 is over". **No Zoom link is sent to the browser.** |
| `upcoming` | Unlocked, more than 15 min before start (Q4) | Date and time, a countdown, an "Add to calendar" `.ics` link. Zoom link hidden. |
| `live` | Unlocked, from 15 min before start until end | **"Join on Zoom"** button (opens the join link in a new tab). |
| `ask` | Unlocked, after the end time, not answered yet | **"Did you attend the workshop?" [Yes] [No]** |
| `done` | Answered | Yes: the recording player on our site. No: the "Watch the Zoom recording" button. Plus a "Completed" tick. An "I attended after all" / "I missed it" switch stays available (Q5). |
| `recording_pending` | Answered, but the admin has not added that recording yet | "The recording will be here soon." The day still counts as completed. |

- Opening `/home?day=2` (a "day link", for example from WhatsApp) scrolls to and opens Day 2's card.
  - If Day 2 is `ask`, the Yes/No prompt shows straight away.
  - If Day 2 is `locked`, the card says why.

### 3.3 Yes / No

- **Yes** → plays the **uploaded recording** inside the page. It uses the Bunny Stream iframe player with the embed URL stored at upload (unsigned, like non-DRM course lessons; the URL is only sent once the day is completed). It is never a link out to Zoom.
- **No** → shows a button to the admin's **Zoom recording link** (new tab), and the uploaded recording below it as a fallback when there is one (Q6).
- Either answer **completes the day**, which unlocks the next day at once. A Yes answer does **not** make the person "verified". Only an admin does that.
- **(2026-12-05)** The next day also unlocks by itself once the day before has **ended**, answered or not, so nobody misses a live session for not coming back to answer. The answer is still what opens that day's recording.

### 3.4 Bonus videos

- A person sees a day's bonus videos only when an admin has **marked them Attended for that day** (`verified = true`).
- They show under that day's card and in a "Your bonus videos" section, played the same way as the recordings.
- Until then nothing is shown: no teaser, no locked placeholder (Q7).

### 3.5 Unlock rules (the whole logic)

- Day 1 is always unlocked.
- Day N (N > 1) is unlocked when Day N−1 is **completed**.
- A day is completed when the person has answered Yes or No **after that day's end time**. An admin marking someone Attended also completes the day.
- Answers are refused before the day's end time (409 `NOT_ENDED`).
- Unlocking never depends on the date: if Day 1 is completed early, Day 2 is unlocked but stays `upcoming` until its own time.
- Missing a live day does not lock anyone out: after the day ends they answer No, get the recording, and move on.

---

## 4. Backend

### 4.1 Pure logic: `backend/src/lib/zrmLogic.ts` (Vitest, no I/O)

```ts
dayStates(days: ZrmDay[], progress: ZrmProgress[], now: Date): DayState[]
  // locked | upcoming | live | ask | done | recording_pending, per §3.2 / §3.5
canAnswer(day, now): boolean            // now >= endsAt
joinWindowOpen(day, now): boolean       // startsAt − 15 min <= now < endsAt
bonusVisible(progressForDay): boolean   // verified === true
validateRunInput(input): ok | errors    // 3 days, end after start, IST dates, https URLs
```

- `now` is passed in; the controller does the I/O.
- Add `src/lib/zrmLogic.test.ts` to `backend/vitest.config.ts#include`.

### 4.2 Tables (raw SQL, startup DDL in `plugins/prisma.ts` as an exported `ZRM_DDL` array — the schema guard only reads that file)

```sql
zrm_runs        (id UUID PK, title TEXT, subtitle TEXT, is_live BOOLEAN DEFAULT false,
                 created_at, updated_at)
                 -- partial unique index: only one row with is_live = true
zrm_days        (id UUID PK, run_id UUID FK → zrm_runs ON DELETE CASCADE, day_number INT CHECK 1..3,
                 title TEXT, description TEXT,
                 starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ,
                 zoom_join_url TEXT, zoom_recording_url TEXT,
                 recording_bunny_id TEXT, recording_embed_url TEXT,
                 UNIQUE (run_id, day_number))
zrm_bonus_videos(id UUID PK, day_id UUID FK → zrm_days ON DELETE CASCADE, title TEXT,
                 bunny_video_id TEXT, embed_url TEXT, thumbnail_url TEXT, sort_order INT,
                 created_at)
zrm_progress    (phone_e164 VARCHAR(20), day_id UUID FK → zrm_days ON DELETE CASCADE,
                 answer VARCHAR(3) CHECK IN ('yes','no'), answered_at TIMESTAMPTZ,
                 completed_at TIMESTAMPTZ,
                 verified BOOLEAN NOT NULL DEFAULT false, verified_at TIMESTAMPTZ,
                 verified_by_admin_id UUID,
                 PRIMARY KEY (phone_e164, day_id))
```

### 4.3 Member API (inside `modules/home`, `/api/home/zrm/*`, uses the `tbt_home` cookie via `signedInPhone`; 401 when not signed in)

| Method | Path | Does |
|---|---|---|
| GET | `/api/home/zrm` | The live run plus 3 days with `state` and the fields that state allows. `zoomJoinUrl` only when `live`. Recording embed or `zoomRecordingUrl` only when `done`. Bonus videos only when verified. Also returns `serverNow`. |
| POST | `/api/home/zrm/days/:dayNumber/answer` `{ attended: boolean }` | Refused when locked (403) or before end (409). Upserts the answer. Sets `completed_at` the first time. Returns the new run view. |

- **Server-enforced**, like course lesson locks: a modified client never receives a locked day's Zoom link or a hidden video.
- Bunny embed URLs are the stored ones, unsigned (same as non-DRM course lessons). They are only sent once the day is completed (bonus: once verified). Signing can be added later if the library turns on token authentication.

### 4.4 Admin API (Clerk, `/api/home/admin/zrm/*`)

| Method | Path | Does |
|---|---|---|
| GET/POST | `/runs` | List runs; create a run with its 3 days |
| GET/PUT/DELETE | `/runs/:id` | Read, edit (title, subtitle, days: times, links, recording), delete (only with no progress rows) |
| POST | `/runs/:id/live` | Make this run the live one (unsets the others) |
| POST/PUT/DELETE | `/days/:dayId/bonus-videos[/:videoId]`, PUT `/days/:dayId/bonus-videos/reorder { ids }` | Bonus videos |
| GET | `/runs/:id/attendance?search=&page=` | People (from `home_signups`) with per-day answer / completed / verified |
| PUT | `/days/:dayId/attendance` `{ phones: string[], verified: boolean }` | Mark or unmark Attended in bulk (max 500). Marking also completes the day. |

Video upload reuses `POST /api/upload/bunny-video-create` plus a tus upload from the browser (same as `module-faqs` / `courses`).

---

## 5. Admin panel

### 5.1 Menu

Add a new sidebar group **"Features"** containing **"ZRM Workshop"** (`/zrm-workshop`, icon `Video`). Q3: or put it inside the existing "Content" group.

### 5.2 `/zrm-workshop` — runs and days

- List of runs, with a "Live" badge and a "Make live" button. "New run" opens a form:
  - title and subtitle
  - for each day:
    - title
    - **date** (date picker), **start time** and **end time** (IST, for example ends 11:00 AM)
    - Zoom join link
    - Zoom recording link
    - **Upload recording**: a Bunny video with a progress bar (the pattern from `module-faqs` `FaqVideoField`). The duration is read automatically.
    - **Bonus videos**: upload several, each with a title and an optional thumbnail; drag to reorder; "Save Order" appears only when the order changed (house DnD pattern).
- Validation errors show inline:
  - the end must be after the start
  - links must be https
  - days must be in date order
- Uses the house design constants (dark cards `#181818`, red CTA `#dc2626`, Rajdhani labels).

### 5.3 Attendance tab (per run)

- A table of people from `home_signups`: name, phone, city, and for each day the self-answer (Yes / No / —) and an **Attended** checkbox.
- Search, a "Select all on page" option, and the bulk actions "Mark Day N attended" and "Unmark".
- Optional, later: upload a Zoom participants CSV and match it by phone (ZRM-12).
- The "Home sign-ups" page gets a small "ZRM: D1 ✓ D2 ✓ D3 –" column.

---

## 6. Build plan

| ID | Task | Area |
|---|---|---|
| ZRM-01 | `zrmLogic.ts` and its tests (states, unlock, answer window, bonus visibility, run validation) | backend |
| ZRM-02 | `ZRM_DDL` in `prisma.ts`, plus a pg test (`zrm.pg.test.ts`, opt-in) | backend |
| ZRM-03 | Member API `GET /zrm`, `POST /answer`, with server-side hiding of links and videos | backend |
| ZRM-04 | Admin API: runs, days, live switch | backend |
| ZRM-05 | Admin API: bonus videos and attendance (bulk) | backend |
| ZRM-06 | `/home`: replace `HomeLanding` with `ZrmHome` (hero, 3 day cards, countdown, `.ics`) | user-web |
| ZRM-07 | Day card states, the Yes/No prompt, the recording player, `?day=` deep link | user-web |
| ZRM-08 | Bonus videos section | user-web |
| ZRM-09 | Admin sidebar "Features → ZRM Workshop", the runs/days form with video uploads | admin |
| ZRM-10 | Admin bonus video manager (upload, reorder) | admin |
| ZRM-11 | Admin attendance tab, plus the column on Home sign-ups | admin |
| ZRM-12 | *(later)* Zoom participants CSV import for attendance | admin |
| ZRM-13 | *(later)* WhatsApp reminder with the `/home?day=N` link before each day (reuse the group-copy template sender) | backend |

Order: ZRM-01 → 02 → 03/04/05 → 09/10 (so admins can enter data) → 06/07/08 → 11.

### Tests

- Unit: `zrmLogic.test.ts`, covering:
  - every state at boundaries (−15 min, start, end, end + 1 s)
  - the unlock chain
  - an admin verify that completes a day
  - an answer before the end being refused
- Handler tests with fake stores (`zrm.handlers.test.ts`), covering:
  - a locked day never returns links
  - bonus videos are hidden until verified
  - 401 without the `/home` cookie
- pg test (opt-in): the DDL is idempotent, the one-live-run index, bulk attendance.
- User-web: a `ZrmHome` render test for each card state (the `HomeGate.test.tsx` pattern).

---

## 7. Open questions (defaults used unless told otherwise)

| # | Question | Default in this spec |
|---|---|---|
| Q1 | Keep the survey questions after the sign-in code, or only ask the name? | Keep the current sign-in and survey unchanged |
| Q2 | Several runs at once (different batches of people)? | One live run; everyone signed in sees it |
| Q3 | "Features" as a new sidebar group, or inside "Content"? | New "Features" group |
| Q4 | When does "Join on Zoom" appear? | 15 min before start, until the end time |
| Q5 | Can a person change their Yes/No answer? | Yes, but it never re-locks the next day |
| Q6 | Should "No" also show the uploaded recording below the Zoom link? | Yes, when uploaded |
| Q7 | Show "Bonus videos unlock when your attendance is confirmed" to people not yet verified? | No, hidden until verified |
| Q8 | Should a day count as completed only after watching the recording (e.g. 80 %), not just answering? | No, answering completes it |
| Q9 | One Zoom link for all three days, or one per day? | One per day (the same URL can be pasted three times) |

## 8. Addendum (2026-12-03): Day task list

- Each day has an admin-written **task list** of any length (up to 30): `zrm_days.tasks JSONB NOT NULL DEFAULT '[]'`, items `{ title, detail }`. Added by an idempotent `ALTER TABLE … ADD COLUMN IF NOT EXISTS` in `ZRM_DDL`.
- Admin edits it in the day's section of the run editor (add, remove, move up or down); it is saved with the run (`PUT /api/home/admin/zrm/runs/:id`). Empty rows are dropped; a row with details but no title is refused (`days.N.tasks.J`).
- Members see the list **under the recording** once they answer **Yes** (or an admin marks them Attended). "No" does not get the list. It is read-only: no checkboxes, no submission. The server sends `tasks: []` to anyone who should not see it (`tasksVisible` in `lib/zrmLogic.ts`).

---

## 9. Sold as a course; /home becomes the login page (2026-12-04)

- **/home is a login page.** Mobile number → code → the questions (unchanged), then `/courses`. The workshop is no longer shown on /home (`HomeGate.tsx`).
- **Everyone who signs in on /home gets a member session.** A phone with no member account gets one once the questions are answered: `status='pending'`, `membership_plan='free'`, `members.signup_source='home'` (`createHomeMember` in `modules/home/controller.ts`; an email already used by another account falls back to `<digits>@home-signup.tbt.invalid`). `POST /api/home/enter` starts the member session for someone already signed in on /home.
- **Course-only members.** `isCourseOnlyMember` (`lib/homeMember.ts`): `signup_source='home'` and not yet a platform member. `/api/user/me` returns `courseOnly`. User-web shows them Courses + Community only (`lib/utils/courseOnly.ts`; Navbar, NavAccessGuard → `/courses`; SubscriptionGate skips the pending/onboarding gate). Once they submit onboarding or an admin approves them they are full members.
- **The ZRM course.** Admin → ZRM Workshop → "Course that sells this workshop" (`zrm_settings.course_id`, `GET/PUT /api/home/admin/zrm/settings`). That course's `/courses/:id` page renders the workshop (`components/home/ZrmWorkshop.tsx`) instead of the course landing page; `/learning/:id` redirects there.
- **Paying unlocks it.** `GET /api/home/member/zrm` (member session) returns `{ courseId, hasAccess, run, days }`. Without valid `CourseAccess` to the ZRM course every day is `locked` and no link, recording, task or bonus is sent (`zrmPreview`). The normal course Razorpay checkout grants access; the page then reloads the view in place. `POST /api/home/member/zrm/days/:n/answer` needs access (403 `NOT_PURCHASED`). Progress is keyed by the member's phone in E.164, so it is the same as /home progress.
- **Known gap.** The Attendance tab lists `home_signups` rows, so a buyer who never signed in on /home (logged in at /login) does not appear there yet.


## 7. Course page UX update (2026-12-05)

The ZRM course page (`/courses/:id`, `components/home/ZrmWorkshop.tsx` + `ZrmSections.tsx`) now has two layouts:

- **Before paying** — a sales page: hero with the price card (sticky on desktop; a pay bar stays at the bottom on phones once the card scrolls away), "N business owners have joined" (active `CourseAccess` count, shown from 25), an optional preview video, outcomes, a 3-day agenda, bonus, mentor, testimonials, FAQ.
- **After paying** — a learner view: progress + "what to do now" (or the certificate card after Day 3), the days as rows that open (only the current one open), the get-ready checklist, and outcomes/bonus/mentor folded into "About this workshop".

It follows the site's light/dark theme tokens (no longer forced dark). Videos load on tap. A "No" answer shows one recording (the player, with Zoom as a fallback link).

New API (member session): `PUT /api/home/member/zrm/days/:dayNumber/tasks { title, done }` (table `zrm_task_done`), `PUT /api/home/member/zrm/prep { items }` (table `zrm_prep`), `GET /api/home/member/zrm/certificate` (PDF once all 3 days are completed; sets the ZRM course enrollment's `completedAt` so `/verify/course/:certId` confirms it). `GET /api/home/member/zrm` adds `allCompleted`, `prep`, `joinedCount`, `previewVideoUrl`, `testimonials`, and `tasks[].done`.

New admin API: `PUT /api/home/admin/zrm/sales-page { previewVideoUrl, testimonials }` (columns on `zrm_settings`), edited on the admin ZRM Workshop page ("Page before paying"). Testimonials must be real quotes; the section is hidden when there are none.
