# MEMBER_CALL_PROFILE_SPECKIT.md

**Feature:** Member 360 on the admin call screen. While an admin or Account Manager is on a call with a member, the call screen shows that member's complete profile, dashboard and activity report, without leaving the call.
**Status:** Plan, awaiting approval
**Created:** 2026-12-05
**Builds on:** the floating call window (PR #278, `components/calls/CallDock.tsx`), the support voice calls, `members/[id]` admin page

---

## 1. Goal

When an admin or Account Manager takes a call, they shouldn't need to open three tabs to work out who they're talking to. The call screen gets a **member panel** with:

- the **complete member profile**;
- a **dashboard**: course progress per course (how much is done, how many videos were skipped), tasks submitted, the batch program, support tickets, support calls, revenue;
- **recent activity** (a merged timeline of everything the member did lately);
- the extra widgets in §6, which I suggest to make the panel useful during a real conversation.

Out of scope: changing what members see, and the KYC document files. Those stay on the member page, behind their own access check.

---

## 2. Which call screens get the panel

| Call screen | File (admin-panel) | How it knows the member | Phase |
|---|---|---|---|
| Support voice call, admin joins a slot | `components/support-calls/AdminSupportAudioCall.tsx` via `app/support-calls/page.tsx` | booked members of the session | 1 |
| Incoming call (member rings, admin picks up) | `components/support-calls/IncomingCallRinger.tsx` | booked members of the session | 1 |
| Onboarding verification meeting | `components/AdminOnboardingMeetingRoom.tsx` | the meeting's member | 1 |
| Workshop live call (many members) | `components/AdminLiveCall.tsx` | click a person in the participant list → opens their panel | 3 |

Today the join responses only carry **names** (`memberNames`). They must also return ids:

- `POST /api/support-entitlements/sessions/:id/join-audio` and `GET …/calls/incoming` gain `members: [{ id, name }]` (same query as `memberNames`, plus `m.id`). `memberNames` stays for older clients.
- Group sessions (Live Group Q&A, capacity > 1) show a member picker at the top of the panel; 1:1 sessions open the single member directly.

---

## 3. Layout

- **Full-screen call:** the call keeps the left part; the member panel is a column on the right (≈ 420 px, collapsible with a "Member" toggle; the choice is remembered in localStorage). Under 1024 px wide, the panel becomes a second tab next to the call ("Call | Member").
- **Minimized call:** the floating window stays small (no panel). Its drag bar gets a **"Member"** button that opens the call full screen with the panel showing.
- The panel scrolls on its own; the call controls (mute, record, end) never scroll away.
- Header is always visible; sections below are cards that can be collapsed. A **"Open full profile"** link opens `/members/:id` in a new tab (opening it in the same tab is now also safe, because the call survives navigation).
- The same panel component is reused as a new **"Overview"** tab on `/members/[id]`, so the member page and the call screen never show different numbers.

---

## 4. Data: one overview endpoint

`GET /api/members/:id/overview` (Clerk, `fastify.authenticate`). The backend runs every section in parallel. Each section **fails on its own**: a failing query returns `{ error: "unavailable" }` for that section only, and the rest of the panel still shows. Results are cached for 60 s in Redis under `member-overview:<id>`; the panel has a refresh button that bypasses the cache.

**Access:**

- Admin / Super Admin see any member.
- Account Managers and other host roles see only: members assigned to them, plus members booked on a session they host. Anyone else gets 403.
- Every view is written to an audit row: `member_profile_views` (raw SQL table; admin id, member id, context `call:<sessionId>` or `page`, viewed_at).

**Response sections**

| Section | Contents | Source |
|---|---|---|
| `header` | photo, name, phone, email, city, status, verification status, membership plan, batch + program, account manager, joined date, last seen / online now, tier, level, streak, coins, lifelines left | `members`, `member_batch_settings`, presence map, gamification |
| `profile` | every profile field grouped like the member's own profile: Business (type, role, team size, office, website, weekly orders, started from), Skills (the six skill ratings), Goals (revenue goal, target network, weekly learning hours), Social (Instagram/Facebook stats, links), mentorship modules chosen, onboarding answers, psychometric result summary | `members` raw columns, `psy_*`, `psychometric_responses` |
| `courses` | per course: title, module, % complete, lessons completed / total, **videos skipped** (see §5), quizzes passed / taken + average score, total watch time, current lesson, last watched at, access type + expiry, certificate issued | `course_enrollments`, `course_episode_progress`, `security_logs`, `course_access` |
| `workshops` | per workshop: episodes completed / total, challenges done, assignments submitted / reviewed | existing `getMemberProgressHandler` logic |
| `tasks` | totals: submitted, approved, rejected, pending review, overdue; plus the latest 10 with status, day, reviewer, rejection note | `task_submissions` (batch + program + course lesson tasks) |
| `batch` | day X of total, days approved / submitted / pending, attendance %, breaks taken, lifelines used, weekly graph milestone reached | `member_progress`, `member_attendance`, `batch_break_requests`, `member_graph_milestone_records` |
| `support` | tickets: open / total, the latest 5 with status, priority, age; calls: past calls by category, attended / no-show, quota remaining per category, upcoming bookings | `helpdesk_tickets`, `support_call_bookings`, `support_usage`, quota logic |
| `revenue` | latest reported revenue, total to date, goal, last 8 weeks | `member_revenue_reports` |
| `activity` | merged timeline of the last 30 events (lessons completed, quizzes, tasks submitted / reviewed, tickets, calls, logins, purchases, community posts), each with a time and a link; "load more" pages it | `tbt_activity_log` + the tables above, reusing `getMemberActivityTimelineHandler` |
| `payments` | courses / packages bought, coin purchases, credit purchases, last payment | `course_payments`, `credit_purchases` |

All numbers come from the **same pure helpers** the member's own dashboard uses (`lessonProgression.ts`, `supportCallLogic.ts` quota, etc.), so the admin never sees a different number from the member.

---

## 5. "Videos skipped": how it is counted

There is no skip counter today. The data that exists:

1. **Seek-skips:** `security_logs` rows with `EXCESSIVE_SKIPPING` (playhead jumped > 5 min ahead of real watch time), with `episodeId` and `courseId` in metadata.
2. **Coverage:** `course_episode_progress.actual_watched_secs` vs the lesson's duration (and `watched_segments` where present).
3. **Order:** lessons left unfinished while later lessons were completed (only possible when the course has `requireSequential = false`).

Proposed definitions, per course:

- **Skipped videos** = lessons the member has **moved past without watching most of** = lessons where (a) a later lesson has progress **and** this lesson's watched share is under 50%, **or** (b) the lesson has an `EXCESSIVE_SKIPPING` event.
- **Partly watched** = lessons started but under the completion threshold (default 95%).
- The panel shows "3 skipped · 2 partly watched", and expanding the course lists the lessons with their watched share.

The rule goes in a pure, unit-tested helper `lib/memberCourseSkips.ts` (added to `vitest.config.ts#include`). **Decision for you:** is 50% the right cut-off for "skipped"?

---

## 6. My suggestions: extra widgets and features

These are what makes the panel useful **during** a conversation, beyond a report. Each is marked with the phase I'd put it in.

**Understand the member in 10 seconds**
1. **Health score with reasons (P1):** one coloured badge (On track / Needs attention / At risk) and the 2–3 reasons, e.g. "No lesson in 9 days", "2 tasks rejected", "Ticket open 5 days". It reuses the at-risk signals from `/analytics/at-risk` so the two lists agree.
2. **Since your last call (P2):** what changed since this member's previous call: lessons completed, tasks submitted, tickets raised, revenue reported. It shows "First call" when there is none.
3. **Stuck points (P1):** the lesson they have been on the longest, a task rejected more than once, the quiz they failed. These are the most likely reasons they called.
4. **Engagement heatmap (P2):** active days over the last 12 weeks (the GitHub-style grid), from the existing heartbeat time-on-app data, plus the average minutes per active day.
5. **Compared with their batch (P3):** percentile for course progress, tasks and attendance against the rest of their batch.

**Act during the call**

6. **Call notes and action items (P2):** a notes box on the call screen that autosaves to the member (new raw SQL table `member_call_notes`: member, admin, session, text, action items with a due date). Notes from earlier calls show in the same box. Follow-up items show on the Account Manager's workspace.
7. **Quick actions (P2):** review a pending task right from the panel (approve / reject with a note), reply to an open ticket, grant a lifeline or coins, book the next call, send a WhatsApp follow-up. Each one reuses the existing endpoint and its permission check.
8. **Talking points / AI brief (P3):** a 3-line summary plus suggested questions, generated from the overview data with the existing Claude service. It is charged to AI credits and runs only when the admin presses "Brief me".

**Trust and safety**

9. **Privacy by role (P1):** phone and email are partly masked for Account Managers (tap to reveal, which is logged). KYC documents never show here.
10. **Audit of who viewed a profile (P1):** see §4, `member_profile_views`.

**Also worth adding**

11. **Quiz insight (P2):** average score, and the questions most often answered wrong (these show the topics to explain on the call).
12. **Device and login info (P3):** last login device and app vs web, which helps on "it doesn't work" calls.
13. **Payment status (P1):** what they bought, what is pending or expired (course access ending soon).

---

## 7. Phases

**Phase 1: the panel (1 PR)**
- Backend: `GET /api/members/:id/overview` with the sections in §4, the access rule, the 60 s cache and the audit table. `members: [{id,name}]` added to the join-audio and incoming responses. `lib/memberCourseSkips.ts` + `lib/memberHealth.ts` (pure, with Vitest tests).
- Admin: `components/members/MemberOverviewPanel.tsx` + `useMemberOverview(id)` in `useTbt.ts`. Panel mounted in the support voice call, the incoming call and the onboarding meeting. "Member" button in the floating window's drag bar. "Overview" tab on `/members/[id]`.
- Widgets: health score, stuck points, payment status, privacy masking.

**Phase 2: act during the call (1 PR)**
- Call notes and action items, "since your last call", quick actions, engagement heatmap, quiz insight.

**Phase 3: extras (1 PR)**
- Workshop live call: click a participant to open their panel. AI brief. Batch comparison. Device info.

**Verification for each phase:** unit tests for the pure helpers; handler tests for the access rule (admin sees anyone, an Account Manager gets 403 for a member who isn't theirs); then a live check on the Cloud Run admin with a test slot, like the floating-window test.

---

## 8. Decisions needed

1. **Who may see the panel:** admins see everyone; Account Managers only their own members and members on their calls. OK?
2. **The "skipped" cut-off:** a later lesson started and this one under 50% watched. OK, or another number?
3. **Phase 1 scope:** start with Phase 1 as above, with Phases 2 and 3 after it is live?
