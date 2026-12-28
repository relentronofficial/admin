<!-- devops-test -->
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Tamil Business Tribe (TBT) — monorepo with four active workspaces:

```
tbt-admin/
  admin-panel/   # Next.js 14 (App Router) admin frontend (port 3000)
  backend/       # Fastify API server (port 8000)
  package.json   # npm workspaces root

tbt-user-web/    # Next.js 15 (App Router) member-facing frontend (port 3001)

tbt_app/         # Flutter mobile app (Android + iOS) — Riverpod + go_router + Dio.
                 # Talks to the same Fastify backend as tbt-user-web (JWT cookie auth).
```

**Non-TBT directories at repo root (ignore for TBT work):**
- `form/` — standalone Next.js 16 app (port 3007) for an Office Assistant job application form. Separate Prisma schema, separate Vercel Blob storage. Not part of the TBT monorepo.
- `co-worker/` — separate Flutter app with its own Supabase backend (community/AI content). Completely unrelated to TBT; has its own `CLAUDE.md`, `pubspec.yaml`, and `FULL_MIGRATION.sql`.
- `tbt-admin-safe/` — frozen backup/reference snapshot of `tbt-admin/` taken before a risky refactor. Treat as read-only history; all active development is in `tbt-admin/`.
- `admin/` — an untracked, nested git clone of this same repo (its own `.git`). Not part of the working tree; never edit files there by mistake — all edits go to the top-level `tbt-admin/`, `tbt-user-web/`, `tbt_app/`.

**DevOps automation (`automation/` + `DEVOPS_SYSTEM.md`)** — GitHub-Issues-driven task queue (labels `devops:pending|active|review|done|blocked`, `priority:*`, `scope:*`). `node automation/task-intake.mjs` syncs issues into `.claude/devops/queue.json`; `health-check.mjs` / `smoke-test.mjs` check services; `notify.mjs` sends WhatsApp (WABA) notifications. Read `DEVOPS_SYSTEM.md` before working a queued task — it defines the label transitions and the PR-then-comment flow.

**`docs/`** — admin audit reports (`TBT-ADMIN-COMPLETE-CONTROL-AUDIT.md`, `TBT-COURSES-ADMIN-AUDIT.md`).

**`GEMINI.md` (repo root)** — engineering mandates (Clerk initialization guards, surgical-update-over-refactor rule, PowerShell-safe clean build) that complement this file. Read it before touching auth/routing or schema migrations.

**NEVER use the word "EiFlix" in user-facing code or string literals. Use "TBT" instead.** (The legacy name still appears in a few root doc filenames — e.g. `EiFlix_PRD.md`, `EiFlix_Admin_PRD.md` — those are historical filenames only, not something to propagate into code.)

**Repo-root screenshots & audit scripts are throwaway artifacts.** The repo root contains hundreds of `.png`/`.jpeg` screenshots and one-off `.mjs` audit/test scripts (`admin-full-audit.mjs`, `test-*.mjs`, `*-audit.mjs`, etc.) from prior manual QA runs. Do not commit them, do not treat them as canonical tests, and do not delete them without asking — they're the user's local debugging trail.

**Tracked test suites at repo root (real, checked into git — not throwaway):**
- `tests/` — k6 stress/spike/soak/scalability load tests, Node-based vulnerability/crash tests, and a disaster-recovery runbook. See `tests/README.md` for prerequisites and per-test env vars (`BASE_URL`, `ADMIN_TOKEN`, `USER_TOKEN`).
- `load-test/` — additional k6 scenarios (`load-test/scenarios/`) plus PowerShell runners (`run.ps1`, `start-test.ps1`).
- `e2e/ads.spec.ts` — Playwright e2e spec for the ad system, run via `npm run e2e:ads` from repo root.

**Additional spec docs** — always read the relevant speckit before touching its module to avoid re-litigating decisions:

| Speckit | Location | Scope / Status |
|---|---|---|
| `SELF_ONBOARDING_SPECKIT.md` | repo root | Self-onboarding KYC wizard — **in progress 2026-08-18**; covers `onboarding`/`onboarding-meetings` modules, `verificationStatus`, `onboardingCompleted` |
| `WEEKLY_CHECKLIST_SPECKIT.md` | repo root | Weekly rollup layer on top of batch program (required/optional tasks, per-week analytics, FCM push registration) — **implemented and committed** |
| `TBT_ADS_SPECKIT.md` | repo root | Ad campaign system spec for Flutter mobile client — check before adding mobile ad features |
| `COURSE_UX_SPECKIT.md` | repo root | Course UX & wiring fixes C-01–C-12 (heartbeat bug, URL sync, Practice Arena, catalog filters, reflections backend, etc.) — **complete 2026-08-25** |
| `COURSE_SECTIONS_SPECKIT.md` | repo root | Course sections (chapters) feature — two-level course structure (Section → Episode), backward-compat with existing flat episodes, collapsible accordion in lesson sidebar — **complete 2026-08-29** |
| `COURSE_MODULES_SPECKIT.md` | repo root | Course-level module categorisation (Product / Service / Coach) replacing the old episode-level module tagging; `/courses` catalog tabs filter by module — **complete 2026-09-10** |
| `ONBOARDING_SPECKIT.md` | `tbt_app/` | 14 Flutter-side onboarding fixes (Sprint 1 in progress) |
| `CHAT_GROUP_SPECKIT.md` | `tbt_app/` | Flutter chat group WhatsApp-parity roadmap F-01–F-22 — Sprints 1+2 committed, Sprint 3 in progress (F-05/06/11/12/15), Sprint 6 done uncommitted (F-17/18/19/21) |
| `HOME_PAGE_SPECKIT.md` | `tbt_app/` | Flutter home page port |
| `WINS_SPECKIT.md` | `tbt_app/` | Flutter WINS leaderboard / gamification screen |
| `PODCAST_SPECKIT.md` | `tbt_app/` | Flutter podcast feature port |
| `COMMUNITY_SPECKIT.md` | `tbt_app/` | Flutter community feed v1 |
| `COMMUNITY_FEED_V2_SPECKIT.md` | `tbt_app/` | Social-media-grade community overhaul (30 items, ~5–7 dev days) |
| `EBOOK_SPECKIT.md` | `tbt_app/` | Ebook feature gap-fix plan (2026-08-01 audit findings) |
| `PERF_SPECKIT.md` | `tbt_app/` | Flutter app performance root-cause plan |
| `COURSE_BUG_FIXES_SPECKIT.md` | repo root | 15 confirmed bugs (C-F-1–C-F-15) across web + mobile course features — discovered 2026-09-01 static audit; **in progress** |
| `COURSES_PAGE_PERSONALIZATION_SPECKIT.md` | repo root | Personalized `/courses` page — program-driven module access (CP-01–CP-17); three page states (new member / program member / direct access); `programs.allowed_modules` data model — **complete 2026-10-13** |
| `COURSES_PAGE_FIX_SPECKIT.md` | repo root | `/courses` page audit fixes (2026-10-07 audit) |
| `COURSE_BUSINESS_TYPE_SPECKIT.md` | repo root | Course ↔ member business-type targeting |
| `ADMIN_REVENUE_MANAGEMENT_SPECKIT.md` | repo root | Admin revenue management (`payments` module) — **implemented 2026-10-08** |
| `RAZORPAY_COURSE_PAYMENT_SPECKIT.md` / `RAZORPAY_PAYMENT_FIX_SPECKIT.md` / `RAZORPAY_DASHBOARD_SPECKIT.md` | repo root | Razorpay course checkout, 2026-10-08 audit fixes, admin payments dashboard — read before touching any payment code (see pitfall #45) |
| `MENTORSHIP_DASHBOARD_SPECKIT.md` / `MENTORSHIP_DASHBOARD_VISUAL_SPECKIT.md` | repo root | Member mentorship dashboard page (additive; `/batch-program` stays unchanged) + 2026-10-06 visual audit |
| `MENTORSHIP_GAMIFICATION_SPECKIT.md` | repo root | 5 mentorship gamification features (MG-01–MG-05): plan entitlements, program-wide lifelines, multi-stage processes, early completion bonus, buy extra credits — **complete and committed** |
| `SUPPORT_CALLS_SPECKIT.md` | repo root | Expert support-call slot booking — 6 call categories (Sales/Tech/Content/Marketing/Mentor 1-On-1/Group Q&A), session CRUD, book/cancel/join, quota + reserved tracking, admin/mentor scoped access — **implemented 2026-10-15, awaiting PR merge** |
| `SOCKET_EVENTS.md` | `tbt-admin/` | Full Socket.IO event reference (event name, room, emitter, receiver, trigger, payload) — check before adding or renaming a socket event |
| `LIVE_CALL_FEATURES_SPEC.md` | `tbt-admin/` | Workshop live-call feature spec — additive-only implementation groups ordered by risk |
| `SPECKIT.md` | `tbt-admin/` | Workflow audit bugs FIX-01–FIX-15 (double XP, member soft-delete, batch lifecycle, task day-scope uniqueness, etc.) — read before touching members/batches/tasks modules |

**`WORKSHOP_BUG_REPORT.md` (repo root)** — 6 bugs found in a 2026-08-21 static audit of the workshop module (BUG-WS-001 through BUG-WS-006); all 6 resolved in commit `cccdf538`. Read before touching workshop-related code.

**Surgical updates over large rewrites** — prefer targeted data sanitation (handling nulls/empty strings, guarding one field) over refactoring entire controllers or modules. Minimal, non-breaking fixes only.

## Commands

### Admin + Backend (from `tbt-admin/`)

```bash
# Development
npm run dev              # Both servers concurrently
npm run dev:admin        # Next.js only
npm run dev:backend      # Fastify only

# Build
npm run build:admin
npm run build:backend

# Checks
npm run typecheck        # Both workspaces
npm run lint
npm run format
npm run seed:gamified -w backend   # Seed XP/gamification data
npm run seed:tasks -w backend      # Seed task/initiative sample data
npm run seed:batches -w backend    # Seed batch sample data

# Tests (Vitest — narrowly scoped to pure, DB-free modules; no DB/network)
npm test                           # Runs ONLY the files listed explicitly in backend/vitest.config.ts#include
                                   # (~27 files: src/modules/ads/**/*.test.ts, src/modules/user/mentorshipDemo.handlers.test.ts,
                                   #  src/modules/weekly-graph/weeklyGraph.handlers.test.ts, and 24 src/lib/*.test.ts files).
                                   # Handler tests (mentorshipDemo, weeklyGraph) use in-memory stores, no DB.
# A new *.test.ts is silently skipped until you add its path to tbt-admin/backend/vitest.config.ts#include

# Run a single test file (from tbt-admin/)
npx vitest run --reporter=verbose -w backend src/lib/batchReportLogic.test.ts

# TypeScript check (targeted — PowerShell; run from tbt-admin/)
npx tsc --noEmit -p admin-panel/tsconfig.json 2>&1 | Select-String <filename>   # admin panel
npx tsc --noEmit -p backend/tsconfig.json 2>&1 | Select-String <filename>       # backend

# Clean build after auth/routing changes (required to avoid stale .next cache)
rmdir /s /q .next && npm run dev   # Windows PowerShell
# rm -rf .next && npm run dev      # Mac/Linux

# Database
npm run prisma:generate -w backend   # Regenerate Prisma client after schema changes
npm run prisma:migrate -w backend
npm run prisma:studio -w backend
npx prisma db seed                   # Run from backend/ — creates super admin
```

**Dev helper scripts** (run from `tbt-admin/backend/` with `node scripts/<name>.mjs`, requires `backend/.env`):

| Script | Purpose |
|---|---|
| `mint-test-jwt.mjs` | Print a 2-hour JWT for the first active member (curl testing) |
| `prep-test-account.mjs` | Set a specific member to `pending+awaiting_kyc` + known password for onboarding flow testing; saves backup to `.test-account-backup.json` |
| `restore-test-account.mjs` | Revert member to pre-test state from `.test-account-backup.json` |
| `set-test-password.mjs` | Set a known password on a member by phone number |
| `seed-ads.mjs` / `seed-ebooks.mjs` / `seed-podcasts.mjs` etc. | One-shot seed scripts for individual content verticals |
| `find-kyc-member.mjs` | Locate a member in various onboarding states for debugging |
| `send-test-report.mjs` | Trigger a batch WhatsApp report send without waiting for cron |
| `grant-initial-coins.mjs` | Grant initial TBT coin balance to a member (post-approval seeding) |
| `list-courses.mjs` | Print course list with IDs (quick reference for script targeting) |
| `assign-course-modules.mjs` | Bulk-assign `module` field (Product/Service/Coach) to existing courses |
| `seed-community.mjs` | Create 3 approved community posts + comments for QA (idempotent) |
| `seed-chat-group.mjs` | Create sample chat groups with realistic messages for QA (idempotent — deletes and recreates by name) |
| `seed-episode-resources-tasks.mjs` | Attach dummy resources + tasks to course episodes; skips episodes that already have them |
| `seed-leaderboard.mjs` | Grant dummy points to up to 10 active members for `/wins` leaderboard QA (idempotent — skips members with activity in last hour) |
| `send-test-push.mjs` | Send a test FCM push notification to the first active member with a registered token |

**Throwaway scripts in `tbt-admin/backend/scripts/`** — One-off debugging scripts (underscore-prefixed, named after specific people, or hackathon-course-specific) such as `_check-pandiyan.mjs`, `get-nandhini.mjs`, `seed-manoj.mjs`, `list-hackathon-course.mjs`, `setup-hackathon-sections.mjs`, `seed-hackathon-content.mjs`, `seed-hackathon-quiz-tasks-timer.mjs` are dev artifacts. Do not commit them or treat them as canonical tools.

### User Web (from `tbt-user-web/`)

```bash
npm run dev         # Next.js dev (Turbopack, port 3001 if 3000 taken)
npm run build
npm run typecheck   # tsc --noEmit
npm run lint
npm run format      # prettier --write .
```

### Flutter App (from `tbt_app/`)

```bash
flutter pub get               # Install dependencies
flutter run                   # Run on connected device / emulator
flutter build apk             # Android build
flutter build ios             # iOS build (macOS host)
flutter test                                    # All unit + widget tests
flutter test test/features/<path>_test.dart   # Single test file
flutter analyze               # Static analysis (analysis_options.yaml)
```

Stack: Flutter SDK ^3.7.2, Riverpod state, go_router navigation, Dio HTTP client, Hive local storage, `flutter_secure_storage` for JWT tokens. Reuses the same Fastify `/api/user-auth/*` endpoints as `tbt-user-web` — cookie/token auth patterns mirror the web client.

### Playwright E2E — Ads (from repo root)

`playwright.config.ts` at the repo root (`testDir: "./e2e"`) drives `e2e/ads.spec.ts` (also run via `npm run e2e:ads`) against a real running `tbt-user-web` instance — `TBT_E2E_BASE_URL` (defaults `http://localhost:3001`). These are environment-gated, not mocked (an ad overlay is a portal + media element + scroll lock + countdown interaction that a mock would falsely pass): they need a running backend, a signed-in member session (`TBT_E2E_PHONE`/`TBT_E2E_PASSWORD` or `TBT_E2E_STORAGE_STATE`), and an ACTIVE ad campaign the member will actually be selected for — otherwise the suite skips loudly rather than reporting a false red. See `TBT_ADS_SPECKIT.md` §15. Single-worker, desktop + mobile (Pixel 7) projects; not part of CI gating.

Root `package.json` also declares `percy:player`/`percy:all` scripts (`percy exec -- playwright test percy/...`) for Percy visual-regression snapshots, but the `percy/` spec directory they target is not present in this checkout — treat those scripts as dormant until that directory is restored.

## Architecture

### Authentication — Two Completely Different Systems

**Admin panel auth (Clerk):**
- `clerkPlugin` (`backend/src/plugins/clerk.ts`) decorates Fastify with `fastify.authenticate` — verifies Clerk JWTs, used as `preHandler` on all admin-protected routes. It sets **`request.user = verified.sub`** (the Clerk subject string, e.g. `"user_2abc..."`). There is NO `request.admin` object — it is never set. Admin controllers that need to attribute an action to an admin's DB record must look up by Clerk ID: `const admin = await req.server.prisma.admin.findFirst({ where: { clerkId: req.user } })`.
- `ClerkProvider` wraps root layout. `AuthInterceptor` in `admin-panel/components/Providers.tsx` registers an Axios request interceptor that calls `getToken()` (token cached until 8 s before its `exp` claim; falls back to 52 s if `exp` is unreadable) and attaches `Authorization: Bearer <token>` to every `apiClient` call
- Admin socket authenticates via Clerk token in `socket.handshake.auth.token`

**User web auth (custom JWT cookies):**
- `@clerk/nextjs` IS installed in user-web, but only for: the `app/(auth)/` Clerk-hosted route group and middleware auth-state detection. The main `/login` page and all backend API calls use custom JWT cookies — never Clerk JWTs or bearer tokens.
- `POST /api/user-auth/login` → phone + password → bcrypt check → OTP sent via WhatsApp (WABA) or SMS (MSG91) → `POST /api/user-auth/verify-otp` → issues `tbt_access` (15 min) + `tbt_refresh` (30 day) HttpOnly cookies
- **Single active session per member** — `verifyOtp` and `setPassword` both call `revokeAllForMember(redis, memberId)` before `issueTokens`. This wipes every existing `refresh:*` and `refresh_grace:*` key for that member from Redis, so logging in on a second device terminates the first device's session on its next refresh (≤15-min JWT window). `revokeAllForMember` is also called by `DELETE /api/user-auth/sessions` and the admin session-kill endpoint. Fails silently on Redis outage (safe to fail open).
- Full user-auth route list: `POST /signup`, `POST /login`, `POST /forgot-password`, `POST /verify-otp`, `POST /set-password`, `POST /resend-otp`, `POST /refresh`, `POST /logout`, `DELETE /sessions` (revoke all sessions, requires `authenticateUser`), `GET /me` (requires `authenticateUser`), `GET /whatsapp-diagnostic` (CRON_SECRET header — support engineers only, no Clerk/member auth). Dev-only: `GET /dev-otp/:phone`.
- **OTP rate limits** — 60-second cooldown between sends to the same phone; 5 OTPs/hour cap per phone (both enforced in `backend/src/lib/otp.ts`). **Fails open on Redis errors** — a wedged Upstash must not lock users out. OTPs are also mirrored to an in-process `Map` as a resilience fallback (Upstash has intermittent ETIMEDOUT spikes in Cloud Run). The same Cloud Run instance that stored the OTP is likely to serve verify-otp (30-60 s later); if a cold-start routes the request to a new instance, the user taps Resend.
- Axios client has `withCredentials: true`; cookies are sent automatically on every request
- Auto-refresh: interceptor catches 401, calls `/api/user-auth/refresh`, retries original request (skipped for `/api/user-auth/` paths)
- `initApiClient()` in `tbt-user-web/lib/api/client.ts` is a **no-op stub** — user web never attaches bearer tokens; auth is entirely cookie-based
- `jwtPlugin` (`backend/src/plugins/jwt.ts`) provides `fastify.authenticateUser` for user-web routes — reads `tbt_access` cookie, verifies JWT locally, checks member status
- Member socket authenticates via the session cookie

### Backend Structure
- **Entry:** `backend/src/server.ts` — registers plugins then route modules
- **Plugins:** `backend/src/plugins/` — `prisma`, `redis`, `clerk`, `jwt`, `socket`, `supabase`, `sentry`; each decorates the Fastify instance. Optional plugins skip gracefully if env vars are missing.
- **Modules:** `backend/src/modules/<name>/routes.ts` + `controller.ts` + `schema.ts` pattern
- **Config:** `backend/src/config/env.ts` — Zod-validated env schema; app exits on missing required vars
- **Route prefix convention:** `/api/<module>` — see the `fastify.register(..., { prefix })` block in `backend/src/server.ts` for the full ordered list. Non-obvious prefixes:
  - `hero` → `/api/hero-slides`
  - `security` → `/api/security-logs`
  - **`gamification` → `/api/tbt`** (not `/api/gamification`) — leaderboards, points, level/tier/badge reads
  - `webinar` → `/api/webinars`
  - `messages` (DM) is separate from `chat-groups` (group chat)
  - `support-entitlements` → `/api/support-entitlements` (Clerk-protected; plan entitlement definitions, usage log, **and support-call session CRUD/attendance** — extended by the support-calls feature)
  - `psychometric` → `/api/psychometric/admin` (admin side only; member routes live in the `user` module at `/api/user/psychometric`)
  - `psychometric-platform` → `/api/psychometric-platform` (Clerk; Admin/Super Admin only, `lib/psychometric/access.ts`). The former **standalone** Psychometric platform rebuilt inside TBT: data in raw-SQL `psy_*` tables (startup DDL in `prisma.ts`; ids are TEXT so migrated MongoDB ObjectIds keep their values and the API returns them as `_id`). Paths after the prefix match the old API (`/admin/...`), so the admin panel's `/psychometric/*` pages work unchanged. Content rules in `lib/psychometric/contentRules.ts`, row→API mappers in `lib/psychometric/rows.ts`. Members take the assessment at `/api/user/psychometric-assessment/*` (JWT cookie, `memberRoutes.ts` + `candidate.controller.ts`): they become candidates via `psy_candidates.member_id` on first start, and take the question set of settings key `members_access_code_id` (replaces the old per-login access-code step). Differences from the old candidate API: `POST /start` on a live attempt answers 200 `{ resumed: true, sessionId, ... }` (was 409 — user-web's API client drops error bodies) and `GET /questions` includes `session`. Scoring in `lib/psychometric/scoring.ts` is a 1:1 port of the old engines — keep it identical so migrated and new results stay comparable. Data from the old MongoDB comes in via `scripts/psychometric-import.ts` (dry run by default; `--check-target`, `--apply --target-host <host>`, `--results-only` for re-runs once content is edited in TBT); mapping, first-generation-record conversion and clash checks are pure in `lib/psychometric/mongoImport.ts`. Old users become `source='standalone'` candidates without passwords. Unrelated to the `psychometric` module above (TBT's own onboarding quiz, admin page `/onboarding-quiz`).
  - `credits` → `/api/credits` (Clerk-protected admin routes; user routes live under `/api/user/credits/*` and `/api/user/support-quota` in the `user` module)
- **`user` module** (`backend/src/modules/user/`) — monolithic handler for ALL user-facing authenticated API routes at `/api/user/*`. Covers courses (user-facing), events, webinars, workshops, notifications, messages, dashboard, products, resources, conversations, search, programs, and profile. When adding new user-web backend routes, handlers go in `user/controller.ts` and the route in `user/routes.ts`.
- Backend uses ESM (`"type": "module"`), TypeScript compiled with `tsx` in dev and `tsc` for prod
- **Two auth middlewares:** `fastify.authenticate` (Clerk — admin routes) vs `fastify.authenticateUser` (JWT cookie — user-web routes)
- **Backend modules present:** `admin-notifications`, `admins`, `ads`, `ai`, `app-notifications`, `app-resources`, `auth`, `batches`, `chat-groups`, `community`, `config`, `content-sections`, `conversations`, `course-reports`, `courses`, `credits`, `dashboard`, `display-badges`, `ebooks`, `gamification`, `helpdesk`, `hero`, `location`, `masters`, `members`, `messages`, `notifications`, `onboarding`, `onboarding-meetings`, `payments`, `podcasts`, `products`, `psychometric`, `pub`, `rituals`, `security`, `support-entitlements`, `tasks`, `tiers`, `upload`, `user`, `user-auth`, `user-batch`, `video-feedback`, `webinar`, `weekly-graph`, `workshops`
- **Cache invalidation:** `backend/src/lib/cache.ts` exports `invalidateCache(redis, key)` — call after mutations that affect `useMe()` (e.g. member approve, plan change): `void invalidateCache(request.server.redis ?? null, \`me:${memberId}\`)`
- **Cron endpoints** — `/api/workshops/cron/generate-recurring`, `/api/cron/course-expiry-reminder`, `/api/cron/weekly-report`, and `/api/cron/monthly-report` bypass Clerk/JWT auth and instead require `x-cron-secret: <CRON_SECRET>` header. All other backend routes use standard auth middleware.
- **Public certificate verification** — `GET /api/pub/certificates/course/:certId` is unauthenticated; returns `{ memberName, courseTitle, completedAt }`. Served by the `pub` module and consumed by `app/verify/course/[certId]/page.tsx` (Server Component, `revalidate: 3600`).

### Frontend Structure (Admin Panel)
- **API client:** `admin-panel/lib/api/apiClient.ts` — Axios pointing to `NEXT_PUBLIC_API_URL`. Response interceptor unwraps `response.data`, so hooks receive `{ success, data, meta, error }` directly. Access lists as `data?.data || []`, total as `data?.meta?.total`.
- **TBT hooks:** `admin-panel/lib/hooks/useTbt.ts` — all TanStack Query hooks (202+ exports). Add new hooks to the bottom. Includes analytics hooks: `useAnalyticsOverview`, `useAtRiskMembers`, `useMemberWatchAnalytics` (used by `/analytics` page), live-call hooks (`useLiveCallAnalytics`, `useGetBreakoutRooms`, etc.), community/batch/tier/badge/notification/product/resource hooks, and 21 course-platform hooks (see Course Platform section below). Batch admin hooks: `useGetBatch`, `useListBatchDays`, `useUpsertBatchDay`, `useGetBatchProgress`, `useGetMemberProgress`, `useUpsertMemberProgress`, `useApproveBatchDay`, `useRejectBatchDay`, `useBulkApproveBatchDays`, `useGetBatchPending`, `useGetBatchBreaks`, `useApproveBreak`, `useRejectBreak`, `useGetBatchMemberAttendance`, `useUpsertBatchAttendance`, `useUpsertMemberBatchSettings`, `useBatchDayAnalytics`. Ads admin hooks: `useListAdCampaigns`, `useGetAdCampaign`, `useCreateAdCampaign`, `useUpdateAdCampaign`, `useUpdateAdCampaignStatus`, `useDuplicateAdCampaign`, `useDeleteAdCampaign`, `useAdCampaignAnalytics`, `useAdAnalyticsOverview`. Plan entitlement hooks (MG-01): `useGetPlanEntitlements`, `useUpdatePlanEntitlement`, `useListSupportUsage`, `useRecordSupportUsage`, `useDeleteSupportUsage`. Process task hooks (MG-03): `useListBatchProcesses`, `useCreateBatchProcess`, `useUpdateBatchProcess`, `useDeleteBatchProcess`, `useReorderBatchProcessStages`. Credit purchase hooks (MG-05): `useListCreditPurchases`, `useListPendingCreditPurchases`, `useApproveCreditPurchase`, `useRejectCreditPurchase`, `useGetCreditPricing`, `useUpdateCreditPricing`.
- **Admin hooks:** `admin-panel/lib/hooks/useAdmin.ts` — admins, `useGetPresignedUrl` (R2 presigned uploads), `useUploadImage` (direct buffer upload ≤100 MB), `useCreateBunnyVideo` (`POST /api/upload/bunny-video-create`), `useDeleteBunnyVideo` (`DELETE /api/upload/bunny-video/:videoId`)
- **Members hooks:** `admin-panel/lib/hooks/useMembers.ts` — `useGetMember`, `useListMembers` (accepts `status` filter), `useCreateMember`, `useApproveMember` (`POST /api/members/:id/approve`)
- **Tasks hooks:** `admin-panel/lib/hooks/useTasks.ts` — `useCreateTaskInitiative`, `useListTasks`, `useUpdateTask`, `useDeleteTask`, `useListBatchTasks`, `useCreateBatchTask`, `useUpdateBatchTask`, `useDeleteBatchTask`, `useReorderBatchTasks`, `useMigrateJsonTasks`, `useGetBatchSubmissions`, `useReviewTaskSubmission`, `useGetAllBatchTasks` (`GET /api/batches/:id/all-tasks` — program tasks + batch-inline tasks combined)
- **State:** TanStack Query (server state, `staleTime: 5min`), Zustand (client state)
- **Layout:** `DashboardLayout` wraps authenticated pages with `Sidebar` + `Topbar`; fixed sidebar 220px

---

## tbt-user-web Architecture

### Route Groups
```
app/
  (auth)/           # Clerk-hosted sign-in/sign-up pages — DO NOT MODIFY
  (marketing)/      # Public unauthenticated pages: landing, /events, /programs
  (platform)/       # All member pages — wrapped by Navbar + SubscriptionGate
    community/      # Home page (default landing after login as of 2026-10)
    dashboard/      # Member dashboard
    discover/       # Content catalog (previously /tbt)
    workshops/      # Workshop list
    workshop/[id]/  # Workshop detail + flow + Q&A + live calls
    learning/       # Course progress; /learning/badges, /learning/[courseId]
    courses/        # Course catalog
    events/         # Events list; /events/[id]
    programs/       # Programs list; /programs/[id]
    batch-program/  # Batch program; /batch-program/[day]
    live/[webinarId]# In-session webinar page
    search/         # Global search
    notifications/  # Notification center
    messages/       # Chat messages
    Products/       # Products/upgrade page (exempt from SubscriptionGate)
    Resources/      # Downloadable resources
    history/        # Watch history
    profile/        # Member profile (exempt from SubscriptionGate)
  (player)/         # Full-screen video player — bare layout (no Navbar/Footer)
    episode/[workshopSlug]/[episodeId]/  # Workshop episode full-screen player
    watch/[episodeId]/                   # Standalone episode watch page
  login/            # Custom LoginScreen — DO NOT MODIFY
  signup/           # Self-registration form (SignupScreen) — DO NOT MODIFY
  verify/           # Phone/OTP verification step (post-signup)
  verify/course/[certId]/  # Public certificate verification page (Server Component, revalidate: 3600)
  loading/          # Standalone loading page
```
`(platform)/layout.tsx` renders `<Navbar>`, `<SubscriptionGate>`, and `<Footer>`. All platform pages sit inside `max-w-7xl mx-auto`.

`/eiflix` and `/tbt` (and their `:path*` variants) permanently redirect to `/discover` (see `next.config.ts`).

### API Client (`lib/api/client.ts`)
- Axios instance pointing to `NEXT_PUBLIC_API_URL`, **`withCredentials: true`** — auth via HttpOnly cookies
- Response interceptor unwraps `response.data`; also captures HTTP `Date` header to sync `_serverTimeOffset`
- `initApiClient(getToken)` is a **no-op stub** (empty body) — user web never attaches bearer tokens; auth is entirely cookie-based
- `getServerNow()` — use instead of `Date.now()` for countdowns to avoid client clock skew
- A stable `tbt_device_id` is generated in `localStorage` on first load (multi-device security detection)

**Critical env vars for user-web Clerk** (values override `ClerkProvider` props — wrong values silently redirect logins to the wrong page):
```
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/login
NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/community
NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/community
```
Note: `.env.example` still shows `/tbt` but that redirects to `/discover`. Prefer `/community` (the current home page) in actual deployments.

### `SiteConfigProvider` (`lib/context/SiteConfigContext.tsx`)
Fetches 3 unauthenticated endpoints in parallel on app load:
- `GET /api/pub/config/site` → `SiteConfig` (theme, logos, splash)
- `GET /api/pub/config/nav` → `NavItem[]` + `RightIcons` flags + `hiddenMenuKeys: string[]`
- `GET /api/pub/config/ui-strings` → `UiStrings`

Injects theme as CSS custom properties on `document.documentElement`. Exposes `hiddenMenuKeys: string[]` from context — `Navbar.tsx` checks this before rendering Community, Ebooks, Podcasts, Support, and top-bar icons. Admin settings page (`/settings/navigation` → "Header Menu Visibility" panel) persists toggles via `hidden_menu_keys JSONB` on `site_configs` and invalidates both `pub:site-config` and `pub:nav` Redis cache keys immediately on save.

**CRITICAL**: Every user-visible string must come from `uiStrings` (or `config`). Zero hardcoded label strings in `(platform)` pages.

### CSS Custom Properties (theme tokens)
User-web supports **light and dark themes**. `globals.css` defines `:root` (light defaults) and `.dark` (dark overrides). The `html` element toggles the `.dark` class based on user/system preference.

Runtime-injected by `SiteConfigProvider` — never hardcode these:
```
--color-accent       # primary CTA / brand color
--color-alert        # warning/alert
--color-success      # success state
--color-bg-primary   # page background (injected in dark; CSS fallback in light)
--color-bg-surface   # card / surface background (same)
```
Use `style={{ background: "var(--color-accent)" }}` or `color-mix(in srgb, var(--color-accent) 30%, transparent)` for tints.

Additional semantic tokens from `globals.css` (not API-injected — safe to use directly in CSS):
```
--color-text-normal / --color-text-secondary / --color-text-subtle  # text hierarchy
--color-surface-overlay / -xs / -md / -lg                           # overlay tints
--color-navbar-bg / --color-modal-bg / --color-notif-bg             # surface backgrounds
```

**Overlay text rule:** Text sitting on dark image/video/banner gradients must always be white. Use the `overlay-text` (headings) and `overlay-meta` (sub-text) CSS classes defined in `globals.css` — these force `color: #ffffff` with drop-shadow regardless of the active theme. Never use `text-foreground` or `color-text-normal` on dark overlay backgrounds.

`--color-locked: #4a4a4a` is the only static token (not from API).

### Real-time (User Web)
`lib/socket/client.ts` exports `getSocket(): Promise<Socket>` (lazy-connects, passes Clerk token from `localStorage`). `lib/socket/useSocket.ts` exports `useSocket()` → `{ socket, connected }`. Call `socket.on()` inside `useEffect`; clean up with `socket.off()`.

### Hook Files
- `lib/hooks/useConfig.ts` — `useHomeHero`, `useHomeSections`, `useMyWorkshops`, `useWorkshopDetail`, `useWorkshopFlow`, `useWorkshopQa` (polls at 15s), `useWorkshopAssignments`, `useEpisodePlayback`, `usePostEpisodeProgress`, `useUserProducts`, `useUserResources`
- `lib/hooks/useDashboard.ts` — `useDashboardStats`, `useContinueLearning`, `useWatchHistory` (accepts `{ page?, limit?, filter?: 'all'|'in_progress'|'completed' }`), `useNotifications`, `useMarkNotificationRead`, `useMarkAllNotificationsRead`, `useMessages`, `useMarkMessageRead`, `useMarkAllMessagesRead`
- `lib/hooks/useUser.ts` — `useMe` (returns `{ id, name, firstName, lastName, batchId, membershipPlan, status, ... }`), `useUpdateProfile`, `useUserSupportQuota` (GET `/api/user/support-quota` — MG-01; returns `{ techSupport, adSupport, groupCall, callCredits, oneToOne }` with `allocated/used/remaining` per type), `useCreditPricing` (GET `/api/user/credits/pricing`), `usePurchaseCredit` (POST `/api/user/credits/purchase` — MG-05), `useMyCreditPurchases` (GET `/api/user/credits/purchases`)
- `lib/hooks/useBatchProgram.ts` — `useMyBatchProgram` (GET `/api/user-batch` — batch + days + progress + attendance + breaks + `lifelinesTotal/Used/Remaining`), `useSaveBatchDraft` (PUT `/api/user-batch/:dayNumber`), `useSubmitBatchDay` (POST `/api/user-batch/:dayNumber/submit`), `useMarkAttendance` (POST `/api/user-batch/attendance` — `{ dayNumber, notes? }`), `useRequestBreak` (POST `/api/user-batch/break`), `useSpendCoins` (POST `/api/user-batch/spend-coins` — coin-based lifeline purchases; invalidates `["user","me"]` query key), `useUseProgramLifeline` (POST `/api/user-batch/lifeline/use` — MG-02 program-wide lifeline deduction; returns `{ lifelinesRemaining, lifelinesTotal, lifelinesUsed }`), `useDownloadBatchCertificate` (GET `/api/user-batch/certificate` — returns PDF blob, triggers browser download)
- `lib/hooks/useCourses.ts` — course platform hooks (user-facing): `useCourses`, `useCourse`, `useMyEnrollments`, `useEnrollCourse`, `useLessonProgress`, `useMarkLessonComplete` (has optimistic `onMutate`), `useSubmitCourseQuiz`, `useCourseXp`, `useCourseLeaderboard`, `useUserBadges`, `useCertificateEligibility`, `useRequestCourseAccess`, `useCourseCategories` (GET `/api/user/courses/categories`), `useCourseModuleTabs` (GET `/api/user/courses/module-tabs` — returns `[{ title }]` for active module tabs), `useReflections(courseId)` (GET reflections from backend), `useSaveReflection(courseId)` (POST reflection to backend — backs the `ReflectionModal`), `useLessonFeedback(courseId)` (GET `/api/user/courses/:id/lesson-feedback` — member's 1–10 ratings for all lessons in a course), `useSaveLessonFeedback(courseId)` (PUT — upserts rating + optional text; shown inline below video once lesson is completed), `useGetMyStreakPoints` (GET `/api/user/streak-points` — returns `{ total, videoTotal, taskTotal, history }`); backed by `lib/api/services/courses.service.ts`. Service also exposes `getAllCourseEpisodeResources(courseId)` (GET `/api/user/courses/:id/episode-resources` → `Record<episodeId, EpisodeResource[]>` map for bulk prefetch)
- `lib/hooks/useEvents.ts` — events hooks; backed by `lib/api/services/events.service.ts`
- `lib/hooks/useAds.ts` — ad display logic: `useAdEngine` (fetches eligible ad, tracks impression/click/skip/close/complete). Backed by `lib/api/services/ads.service.ts`. Ad triggers live in `lib/ads/adTriggers.ts`; media pre-loading in `lib/ads/mediaRegistry.ts`; per-session frequency cap in `lib/ads/session.ts`; event batching in `lib/ads/trackingQueue.ts`.
- `lib/hooks/useRituals.ts` — `useRitualHabits` (GET `/api/rituals/habits`), `useRitualsButtonsConfig` (GET `/api/rituals/buttons`); backed by `lib/api/services/rituals.service.ts`
- `lib/hooks/useEbooks.ts` — `useEbookCategories`, `useFeaturedEbooks`, `useEbookBanners`, `useTrendingEbooks`, `useEbookLibrary`, `useEbook`, `useBookmarks`, `useToggleBookmark`, `useEbookProgress`, `useSubmitProgress`, `useContinueReading`, `useEbookReviews`, `useSubmitReview`, `useReadingStreak`, `useEbookAuthor`, `useHighlightsForBook`, `useAllHighlights`, `useCreateHighlight`, `useUpdateHighlight`, `useDeleteHighlight`
- `lib/hooks/usePodcasts.ts` — `usePodcastCategories`, `usePodcastEpisodes`, `usePodcastEpisode`, `useFeaturedPodcastSeries`, `usePodcastSeries`, `useContinueListening`, `useSubmitPodcastProgress`, `useMarkPodcastCompleted`
- `lib/hooks/useCommunity.ts` — community feed hooks (posts, comments, follow)
- `lib/hooks/useChatGroups.ts` — `useMyChatGroups`, `useChatGroup`, `useChatGroupMessages`, `useSendChatGroupMessage`, `useEditChatGroupMessage`, `useDeleteChatGroupMessage`; also exports `chatGroupKeys`, `isLocallyMuted`, `getLocalMuteState`, `setLocalMuteState`
- `lib/hooks/useSupport.ts` — helpdesk ticket hooks
- `lib/hooks/useOnboarding.ts` — `useOnboardingState`, `useOnboardingContent`, `useSaveOnboardingProgress`, `usePresignOnboardingDocument`, `useRegisterOnboardingDocument`, `useDeleteOnboardingDocument`, `usePresignProfilePhoto` (circular photo picker — presign → PUT to R2 → store `profilePhotoUrl`), `useSubmitOnboarding`
- `lib/hooks/useOnboardingMeetings.ts` — LiveKit verification meeting hooks for onboarding
- All hooks are `"use client"` and use TanStack Query v5

**Service layer:** User-web hooks delegate HTTP calls to `lib/api/services/*.service.ts` (thin wrappers over `apiClient`). When adding new user-web hooks, create or extend the relevant service file rather than calling `apiClient` directly from the hook.

### Zustand Stores (User Web)
`lib/stores/` contains three stores: `useAuthStore` (login state, OTP flow step), `usePlayerStore` (episode playback state), `useUIStore` (global UI toggles). Import from `@/lib/stores/<name>`.

### `SubscriptionGate` (`app/(platform)/SubscriptionGate.tsx`)
Reads `useMe()` and applies three tiers:
1. `me.status === 'pending'` → `PendingInterceptor` overlay (click-blocker, sign-out only)
2. No active subscription AND `membershipPlan === 'free'` → `FreeInterceptor` overlay (click-blocker, upgrade prompt)
3. Active subscription OR paid `membershipPlan` (admin-assigned, e.g. `"premium"`) → pass through

Members with a paid `membershipPlan` set by admin bypass the `FreeInterceptor` even if no `Subscription` DB row exists. Paths `["/Products", "/profile"]` are exempt from the redirect/interceptors.

### Self-Registration & Pending Approval Flow
1. User signs up at `/signup` — `POST /api/user-auth/signup` — creates member `status='pending'`, emits `admin:member_pending` socket event
2. User can log in immediately; `SubscriptionGate` shows `PendingApprovalScreen` until approved
3. Admin approves in `/members` edit modal → `POST /api/members/:id/approve` → status `active`

`MemberStatus` enum: `active | inactive | paused | suspended | pending`. `pending` added at DB startup via idempotent `ALTER TYPE` in `backend/src/plugins/prisma.ts`.

`VerificationStatus` enum: `awaiting_kyc | under_review | verified | rejected | changes_requested`. Added as a second lifecycle alongside `MemberStatus` — drives the self-onboarding wizard state machine (see `SELF_ONBOARDING_SPECKIT.md`). `changes_requested` was added via `ALTER TYPE ... ADD VALUE IF NOT EXISTS` in `prisma.ts`. Two additional `Member` fields activated by this feature: `onboardingCompleted Boolean` (flips to `true` on final admin approval) and `onboardingReviewNote String?` (admin's change-request message shown to the member — separate from `notes`, which is admin-internal).

### Self-Onboarding KYC Wizard (in progress — backend partially implemented)
- **Backend** — `onboarding` module (`/api/onboarding`): member wizard CRUD (`GET/PATCH /api/onboarding`), KYC document presign + register/delete (`/api/onboarding/documents/*`), admin-authored content CRUD (`/api/onboarding/admin/content`), and `POST /api/onboarding/submit` (transitions member to `under_review`). Uses `KycDocument` Prisma model (dormant before this feature). Logic gated in `backend/src/lib/onboardingLogic.ts` (`canEditOnboarding`, `canSubmitOnboarding`, `checkOnboardingReadyToSubmit`). New `onboarding_content` table created via startup ALTER.
- **Backend** — `onboarding-meetings` module (`/api/onboarding-meetings`): LiveKit verification meetings — admin lifecycle (create/start/end/cancel/mute/remove) + member join/leave.
- **Security boundary** — `onboardingUpdateSchema` in `onboarding/schema.ts` is the whitelist of member-editable fields. Never accept `status`, `verificationStatus`, `batchId`, `membershipPlan`, or `password` from the member's own PATCH — those stay admin-only via `updateMemberSchema`.
- **KYC documents** — stored in `'kyc-documents'` R2 bucket (private, not public). The presigned URL handler already treats this bucket as private (`upload/controller.ts:136`).
- **Admin approve/reject/request-changes** — extend `POST /api/members/:id/approve`; new `POST /api/members/:id/reject` and `POST /api/members/:id/request-changes`. All three reuse the same socket + notification pattern as the existing approve handler.
- **`SubscriptionGate` exemption** — `pending + awaiting_kyc` must route to `/onboarding` (wizard), not the dead-end approval-wait screen. `pending + under_review | changes_requested` stays on the wait screen.
- **Web wizard features** — profile photo upload (circular picker, presign → R2 PUT, stores `profilePhotoUrl`); content steps are fully dynamic from DB (`onboarding_content` rows — not fixed stepKeys); `onboardingSubmittedAt` timestamp shown as relative "Submitted X days ago" in PendingReviewView; WhatsApp "Contact Support" button in RejectedView. Step navigation is index-driven from DB content count.
- **Spec docs** — `SELF_ONBOARDING_SPECKIT.md` (full backend + web + mobile spec); `tbt_app/ONBOARDING_SPECKIT.md` (14 Flutter fixes, Sprint 1 in progress).

### Login Flow (`components/auth/LoginScreen.tsx`)
- Password is **required** — no skip/blank allowed
- Forgot Password → `POST /api/user-auth/forgot-password` → OTP → new password (`reset_password` step)
- Admin-created accounts with no password are routed to `reset_password` (backend sends OTP silently)
- **Off-limits: never modify** `app/login/page.tsx`, `app/(auth)/`, or `app/signup/page.tsx`

### Video Player Progress Pattern (30s periodic POST)
```typescript
const startRef = useRef<number>(Date.now());
const completedRef = useRef(false);

useEffect(() => {
  if (!playback) return;
  startRef.current = Date.now();
  completedRef.current = false;
  const id = setInterval(() => {
    if (completedRef.current) return;
    const elapsed = Math.floor((Date.now() - startRef.current) / 1000);
    postProgress.mutate({ episodeId, watchedSeconds: playback.resumeAtSeconds + elapsed, isCompleted: false });
  }, 30_000);
  return () => clearInterval(id);
}, [playback?.id]);
// When "Complete" clicked: set completedRef.current = true BEFORE mutation
```

### User-Web Pitfalls
1. **No hardcoded strings** — every user-facing label from `uiStrings` or `config`
2. **No hardcoded colors for theme tokens** — use `var(--color-accent)` etc.
3. **`getServerNow()`** instead of `Date.now()` for countdowns
4. **`initApiClient` is a no-op** — do not add bearer token logic to user-web hooks
5. **`SubscriptionGate` is in platform layout** — don't add subscription/pending checks in individual pages
6. **Login page is permanently off-limits** — never modify `app/login/page.tsx`, `app/(auth)/`, or `app/signup/page.tsx`
7. **`useRef` requires an initial value** (React 19) — `useRef<T | undefined>(undefined)`, never `useRef<T>()`
8. **`refetchQueries` predicate in TanStack Query v5** — `predicate: (q) => q.state.status === 'error'`, not `{ status: 'error' }`

---

## Admin Panel Architecture

### File Upload Pattern (R2 via presigned URL — used everywhere)
```typescript
const { uploadUrl, publicUrl } = await getPresignedUrl.mutateAsync({
  filename: file.name,
  contentType: file.type,
  bucket: "bucket-name",     // e.g. "site-assets", "workshops", "resources"
  pathPrefix: "subfolder",   // e.g. "thumbnails", "files"
});
await fetch(uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
// store publicUrl in form state
```
`useGetPresignedUrl` is from `@/lib/hooks/useAdmin` — never from `useTbt`.

### DnD Reorder Pattern (HTML5 native — used everywhere)
```typescript
const dragIdx = useRef<number | null>(null);
const [dragOver, setDragOver] = useState<number | null>(null);
const [localItems, setLocalItems] = useState<any[]>([]);
const [isDirty, setIsDirty] = useState(false);

useEffect(() => { setLocalItems(serverItems); setIsDirty(false); }, [serverData]);

const onDrop = (e, dropIdx) => {
  e.preventDefault();
  const from = dragIdx.current;
  if (from === null || from === dropIdx) { setDragOver(null); return; }
  const next = [...localItems];
  const [moved] = next.splice(from, 1);
  next.splice(dropIdx, 0, moved);
  setLocalItems(next);
  setIsDirty(true);
  dragIdx.current = null;
  setDragOver(null);
};
// "Save Order" button visible only when isDirty=true
// On click: reorderMutation.mutateAsync(localItems.map(i => i.id))
```
Reorder endpoints always use `PUT <prefix>/reorder { ids: string[] }`. Confirm endpoint exists in backend before adding the hook.

### Slug Auto-Generation
```typescript
const toSlug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
// Create mode only — track with slugManual boolean. Never auto-overwrite in edit mode.
```

### Duration Auto-Detection (video files, client-side only)
```typescript
const detectDuration = (file: File): Promise<number> =>
  new Promise(resolve => {
    const video = document.createElement("video");
    video.preload = "metadata";
    const url = URL.createObjectURL(file);
    video.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(Math.round(video.duration)); };
    video.onerror = () => { URL.revokeObjectURL(url); resolve(0); };
    video.src = url;
  });
```

### Clerk Guards (Admin Panel)
- Always check `isLoaded` before accessing Clerk state in Client Components: `if (!isLoaded) return null`
- Only **one layer** should own a given redirect path — stacking redirects across middleware + layout + page causes infinite redirect loops
- Never use `useUser()`, `useAuth()`, or `useSession()` inside Server Components — these are Client Component-only hooks
- Middleware matcher must **never** intercept `_next/*`, `favicon.ico`, Clerk internal routes, or standard static assets — always explicitly exclude them in the matcher config
- Public routes (`/`, `/sign-in`, `/sign-up`) must always be explicitly excluded from Clerk middleware protection

### Real-time (Admin)
`lib/socket/client.ts` exports `getAdminSocket()` — call inside `useEffect`, register `.on()` listeners, clean up with `.off()` on unmount.

### Design System Constants
```
Background:  bg-[#0f0f0f] (page), bg-[#181818] (card), bg-[#1a1a1a] (input/header), bg-[#141414] (modal)
Border:      border-[#2a2a2a] (card), border-[#333] (input)
Text:        text-[#f0f0f0] (primary), text-[#a0a0a0] (secondary), text-[#606060] (muted)
Accent:      #dc2626 (red — primary CTA), hover:bg-red-700
Font:        font-rajdhani (headings/labels, uppercase tracking-widest), system sans (body)
Label style: text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani
Input:       bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626]
```

### Security Logs (`/api/security-logs`)
Read-only module — logs suspicious viewing behaviour, no automatic blocking. Event types: `EXCESSIVE_SKIPPING`, `RAPID_EPISODE_SWITCHING`, `ABNORMAL_PROGRESS_SPEED`, `MULTIPLE_DEVICES`.

Admin hooks: `useSecurityLogs(params)` and `useSecurityLogStats()` in `useTbt.ts`.

### Admin Notifications (`/api/admin-notifications`)
In-app notification bell for admins (separate from the member-facing `/api/notifications`). Stored in its own DB table, emitted via Socket.IO to the `'admin'` room.

Admin hooks in `useTbt.ts`: `useAdminNotifications(page, limit)`, `useAdminUnreadCount()`, `useMarkAdminNotificationRead()`, `useMarkAllAdminNotificationsRead()`. UI lives in `admin-panel/app/app-notifications/page.tsx`.

### Assignment Review (`/api/workshops/:id/assignments`)
Workshop assignment submissions (uploaded by members) are reviewed by admins in `admin-panel/app/assignments/page.tsx`.

Admin hooks in `useTbt.ts`: `useAllAssignmentSubmissions({ page?, limit?, reviewed?, workshopId? })`, `useReviewAssignment()`.

### Notification Routing (`admin-panel/lib/utils/notificationRouter.ts`)
`resolveNotificationRoute(notification)` maps a notification's `type` + `metadata` to the correct admin route. Used by `NotifPanel` in `Topbar` on click: mark read → close dropdown → `router.push(route)`. Pages read the injected query param on mount and call `history.replaceState` to clear it:
- `member_pending` / `member_joined` → `/members/${memberId}` 
- `workshop_access_request` → `/workshops/${workshopId}`
- `course_access_request` → `/courses?open=${courseId}` — courses page auto-opens the detail panel
- `product_inquiry` → `/products?tab=inquiries` — products page auto-switches tab
- `day_submitted` → `/batches/${batchId}`
- `announcement` → `/app-notifications`
- `course_weekly_feedback` → `/course-weekly-reports?tab=feedback&open=<feedbackId>`
- `course_episode_feedback` → `/course-weekly-reports?tab=video-feedback&open=<feedbackId>`
- (default) → `/dashboard`

`messages/page.tsx` also reads `?conversation=<id>` on mount and auto-opens that conversation (future-proofing for message-type notifications).

### Site Settings (`admin-panel/app/settings/`)
Admin pages for editing site-wide config served by `/api/config` (persisted to DB, read by `SiteConfigProvider` on user-web load):
- `settings/site/` — site name, logos, colours, splash screen
- `settings/navigation/` — nav links and right-icon flags
- `settings/ui-strings/` — all member-facing string overrides

---

### Batch Access Control Pattern
Workshops and resources support per-batch access restriction via a `batchIds Json?` column (null = available to all; array of batch IDs = restricted).

- **Schema:** `batchIds Json? @map("batch_ids")` on `Workshop`; `visibility Json?` on `AppResource` (stored as `{ batchIds: string[] }`)
- **Startup migration:** `prisma.$executeRawUnsafe('ALTER TABLE workshops ADD COLUMN IF NOT EXISTS batch_ids JSONB')` — idempotent, in `backend/src/plugins/prisma.ts`
- **List endpoints** — return ALL items with a `locked: boolean` computed from the member's `batchId`. Never filter the list.
- **Access endpoints** (workshop detail, resource download) — return 403 if `batchIds` is set and member's `batchId` is not in the array
- **Admin UI** — multi-select checkbox (not a dropdown). Members and notifications stay single-select (one batch per member is the business model)
- **Prisma Json cast** — `(batchIds as any)` when writing; `(record.batchIds as string[] | null)` when reading

---

## Content Verticals Beyond Courses

Alongside courses and workshops, the platform ships four additional content verticals — each with its own admin page, user-web pages, and backend module. Common patterns (batch access via `batchIds Json?`/`visibility JSONB`, R2 upload for assets, activity-log unification) apply throughout.

### Ebooks (`/api/ebooks`)
Managed digital library. Admin page: `admin-panel/app/ebooks/`. User pages: `app/(platform)/ebooks/` (library, series, reader with bookmarks + highlights + notes) and `app/ebook/` (public preview + share). Features: series (multi-part), managed author profiles, publisher metadata (ISBN, language, publisher), ratings + reviews with admin moderation, trending row + view count, reading streak (header badge), per-book "who bookmarked" viewer, bulk CSV import, pin-at-position + pin-until scheduling, scheduled publish date enforcement, per-batch access control, per-book analytics tab.

### Podcasts (`/api/podcasts`)
Admin page: `admin-panel/app/podcasts/`. User pages: `app/(platform)/podcasts/` (home, series, player). Includes a **persistent mini-player** at the platform layout level so audio survives navigation.

### Community (`/api/community`)
Social feed inside the platform: composer, feed, comments, follow. Admin page: `admin-panel/app/community/`. User pages: `app/(platform)/community/`.

### Rituals (`/api/rituals`)
Daily habit / streak module. Admin page: `admin-panel/app/rituals/`. Backend controller + routes only (no `schema.ts`). User-web: `MorningRitualCard` component rendered on the dashboard between the welcome section and stats — collapsible, with progress bars, Yes/Not Yet habit answers, and a completion state. Hooks: `useRitualHabits` (GET `/api/rituals/habits`) and `useRitualsButtonsConfig` (GET `/api/rituals/buttons`) in `lib/hooks/useRituals.ts`.

### Group Chat — Chat Groups (`/api/chat-groups`) — WhatsApp parity
Group chat (distinct from DM `/api/messages`). Admin page: `admin-panel/app/groups/` — edit-group modal, members roster, announcement-only toggle. User pages: `app/(platform)/messages/` (unified with DM). Phase 5 features: **voice notes, forward, pin, star, mute, DM media, reply-jump, @mentions, presence, in-group search, FCM push, read receipts, media, replies**. Flutter port lives in `tbt_app/lib/features/chat/`.

**WhatsApp-parity roadmap** — `tbt_app/CHAT_GROUP_SPECKIT.md` tracks F-01 – F-22. Status: Sprints 1+2 committed (F-01/02/03/04/07/08); Sprint 3 in progress (uncommitted) — F-05/06/11/12/15; Sprint 6 done (uncommitted) — F-17/18/19/21. Remaining P1: F-09–F-14, F-16. P2 done: F-17/18/19/21. P2 remaining: F-20, F-22. New DB columns (startup ALTER): `chat_group_messages.link_preview JSONB` (F-06), `chat_group_message_reads.read_at TIMESTAMPTZ` (F-07), `chat_groups.disappearing_duration_seconds INT` (F-18). New admin backend route: `PATCH /api/chat-groups/admin/:id/disappearing` (F-18). New member-scoped routes: `POST/DELETE /api/chat-groups/:id/messages/:messageId/pin` (F-03), `GET /api/chat-groups/:id/messages/:messageId/info` (F-07), `GET /api/chat-groups/:id/media` (F-15). New BullMQ job: `tbt-disappearing-messages` (hourly sweep, `jobs/disappearingMessages.ts`). `geolocator: ^13.0.2` added to pubspec (F-21).

**Admin scheduled messages** — admins schedule a group message once (IST date + time) or repeating daily / weekly (start date's weekday) / monthly (start date's day of month, clamped to the last day in shorter months) — IST time from a start date, optional inclusive end date from the Group Chats page (calendar-clock button → `components/groups/ScheduledMessagesModal.tsx`). Routes `GET/POST /api/chat-groups/admin/:id/scheduled-messages`, `PUT/DELETE …/:scheduleId`, `PATCH …/:scheduleId/status` (`active`|`paused`) in `chat-groups/scheduled.controller.ts`; raw SQL table `chat_group_scheduled_messages` (status `active|paused|completed|missed|cancelled`). `jobs/chatScheduledMessages.ts` sweeps every 30 s on every instance and claims each due row with a conditional UPDATE before posting, so it never double-posts; runs more than 2 h late are skipped (repeating schedules move to their next run, no back-fill); `schedule_type` has no DB CHECK — valid values live in `SCHEDULE_TYPES`. Posting goes through `postAdminGroupMessage` (sender_admin_id, unread counts, socket, push). Pure rules + tests: `lib/chatScheduleLogic.ts`. Admin-sent messages now come back with `sender` = the admin (`isAdmin: true`) instead of null.

**Raw-SQL UUID casts required** — every raw-SQL UUID parameter in `chat-groups/controller.ts` must be cast to `::uuid` (see commit `e3a5590f`). Missing the cast produces a Postgres type error at runtime.

### Helpdesk / Support (`/api/helpdesk`)
Support ticketing. Admin page: `admin-panel/app/support/`. User pages: `app/(platform)/support/` (list tickets, submit feedback, ticket detail with chat). Tickets carry `priority` (`low | medium | high | urgent`, default `medium`), `preferredContact` (optional), and `attachmentUrls` (array — multi-attachment). Older clients sending a single `attachmentUrl` are merged server-side; do not remove the legacy field from the schema.

### Advertisement Campaigns (`/api/ads`)
Admin-managed ad campaigns served to members and guests. Admin page: `admin-panel/app/ads/`. Admin routes live at `/api/ads/admin/*` (Clerk auth); client routes at `/api/ads/*` (optional-auth — guests allowed, memberId null = anonymous). User-web: `lib/hooks/useAds.ts` + `lib/ads/` (adTriggers, mediaRegistry, session, trackingQueue). Key client calls: `GET /api/ads/eligible` → returns next ad, `POST /api/ads/:token/impression|click|complete|skip|close`. Campaign status transitions go through `useUpdateAdCampaignStatus` — the backend enforces an activation gate before going live. Socket event `ads:campaign_invalidated` is broadcast globally (no room) when a campaign is paused/archived/deleted mid-flight.

**Ad trigger timing** (`lib/ads/adTriggers.ts` — `useAdTriggers(fire)`): three trigger types fire `fire(triggerType)`:
- `app_launch` — once per component mount, 1,200 ms delay. All eligibility/display decisions are in the orchestrator, not here.
- `route_enter` — on each unique path change, 600 ms debounce (absorbs redirect chains); skipped on the very first render (handled by `app_launch`).
- `timed_interval` — every 30,000 ms; skips hidden tabs. Also fires on `visibilitychange → visible` to catch campaigns that started/ended while the tab was backgrounded.

**Eligibility engine** (`backend/src/modules/ads/eligibility.ts`) is pure (no Prisma, no `new Date()`, no I/O — `now` is passed in). Unit-tested via Vitest. Do not add I/O to this file; widen the input types in the controller instead.

### Admin Insights (`/api/insights`, Clerk)
Read-only analytics page at `admin-panel/app/insights/page.tsx` (tabs overview / funnels / retention / courses / mentorship / support / revenue / usage / risk; `?tab=` deep links) plus a compact "Business at a glance" block on `/dashboard` (`components/insights/ExecutiveOverview.tsx`). Shared UI + CSV export in `components/insights/ui.tsx`; hooks in `lib/hooks/useInsights.ts`. Endpoints: `GET /overview`, `/funnels`, `/funnels/stuck?funnel=onboarding|purchase&step=`, `/cohorts?months=`, `/courses`, `/courses/:id/lessons`, `/mentorship`, `/support`, `/revenue`, `/usage`, `/risk?level=high|medium|low&search&page&limit&fresh=1`, `/digest/preview`; `POST /digest/send`. Range params: `?range=7d|30d|90d` or `?range=custom&from=&to=` (IST dates, ≤ 366 days; > 90 days → 7-day buckets); changes compare with the previous period of equal length. Pure maths (range, funnels, cohort grid, risk score, page→section map, digest text) in `backend/src/lib/insights/insightsLogic.ts` (Vitest); SQL in `insightsQueries.ts`. Revenue = completed `course_payments` + paid `coin_orders` + approved `credit_purchases`. Risk scores are memoised 5 min. **Page usage**: the user-web heartbeat sends `path`; `activityHeartbeatHandler` adds one minute to raw-SQL `member_section_minutes(member_id, activity_date, section, ref_id, minutes)` (web only — mobile not counted; course pages carry the course id in `ref_id`). **Weekly digest** (`jobs/insightsDigest.ts`): Mondays from 09:00 IST, admin bell type `insights_digest` (→ `/insights?tab=risk`) + socket `admin:insights_digest` + WhatsApp to `ADMIN_WHATSAPP_NUMBER` if set; exactly once per week via `insights_digest_runs(week_start PK)`.

### TBT Assistant — in-app help bot (`/api/help-bot`)
Floating avatar chat on every `(platform)` page (`tbt-user-web/components/features/help-bot/HelpBotWidget.tsx`, service `lib/api/services/helpBot.service.ts`). `GET /api/help-bot/status` → `{ enabled }` (false when `ANTHROPIC_API_KEY` is unset — the widget then renders nothing). `POST /api/help-bot/chat` (JWT cookie) streams SSE events `delta`/`reset`/`done`/`error`; model `claude-opus-5-5`, effort `low`, server-side fallback to `claude-opus-5` (a `reset` event clears the partial answer). System prompt = rules + app guide (`backend/src/lib/helpBot/knowledge.ts` — **update it when a member-facing flow changes**) + live reference (menu, hidden pages, published courses, helpdesk/course-page/module FAQs; prompt-cached, memoised 5 min) + the asking member's own plan/status/courses. Pure helpers + tests in `lib/helpBot/helpBotLogic.ts`. Limits: 20 questions / 10 min and 100 / IST day per member (Redis, in-memory fallback). History lives only in the browser's sessionStorage; nothing is stored server-side. Widget strings are optional `uiStrings` keys `helpBot*` with English defaults.

### AI Content (`/api/ai`)
Admin-only AI content generation. Admin page: `admin-panel/app/ai-content/`. Backend uses `claudeService.ts` + `usageGuard.ts` (per-admin usage rate limiting). Uses `claude-haiku-4-5` via Anthropic API (requires `ANTHROPIC_API_KEY`).

### Video Feedback (`/api/video-feedback`)
Post-video rating/yes-no questions attached to a course episode (`episodeType` defaults to `"course"`; raw SQL tables `video_feedback_questions` / `video_feedback_responses`, no Prisma model). Admin CRUD + response aggregation lives at `/api/video-feedback/admin/*`, embedded in the episode editor in `admin-panel/app/courses/page.tsx` (hooks: `useVideoFeedbackQuestions`, `useCreateVideoFeedbackQuestion`, `useUpdateVideoFeedbackQuestion`, `useDeleteVideoFeedbackQuestion`, `useReorderVideoFeedbackQuestions`, `useVideoFeedbackResponses` in `useTbt.ts`). Member-facing routes are unauthenticated-by-episode reads gated by `fastify.authenticateUser`; `tbt-user-web/lib/hooks/useVideoFeedback.ts` backs `FeedbackModal` (`components/features/video/FeedbackModal.tsx`), shown from the course player in `learning/[courseId]/page.tsx`.

### Gamification (`/api/tbt` — NOT `/api/gamification`)
Points ledger, tiers, levels, badges, leaderboards. All member points now unify around the `tbt_activity_log` ledger table (see commit `8d349739`). The DDL for `tbt_activity_log` in `prisma.ts` must be split into per-statement `$executeRawUnsafe` calls (see `91d46316` for why a single multi-statement call fails).

### Masters (`/api/masters`)
Shared lookup data (categories, tags, dropdown options). Controller + routes only.

---

## Session & Auth Persistence

**No auto-logout.** Commit `524c003e` removed ALL auto-logout code paths from user-web and mobile — sessions persist until explicit manual sign-out. The AuthInterceptor must NOT redirect to `/login` on any 401/403 mid-session (see `c742c325` — refresh cookie must not be clobbered, and `a5621083` — no auto-logout on refresh 401/403). When adding new interceptors or auth guards, verify they don't reintroduce forced sign-out.

---

## Course Platform (`TBT_Course_Platform_Spec.md` — completed 2026-06-24)

### Data Model — Key Distinctions
- **`CourseAccess`** — authorization record (who is allowed). Separate from `CourseEnrollment` (progress tracking). A member needs a valid `CourseAccess` row to access a course; `CourseEnrollment` is created automatically on first lesson view.
  - `accessType`: `"lifetime"` (valid while `isActive=true`) or `"duration"` (valid while `isActive=true` AND `expiresAt > now()`)
  - Unique constraint: `(memberId, courseId)`
- **`CoursePayment`** — payment ledger record. `method`: `"manual" | "razorpay" | "bank_transfer" | "upi" | "free" | "external"`. Approved by admin via `POST /api/courses/:id/payments/:paymentId/approve`.
- **`MemberXP`** — XP ledger. `source`: `"episode_complete" | "quiz_pass"`. Amount comes from `course.xpPerEpisode`.
- **`tbt_activity_log` sources** — valid `source` values: `"episode_complete"`, `"quiz_pass"`, `"batch_day"` (one row per approved batch day, `reference_id = batchDayId`, `activity_date` = submission date not approval date), `"task_submission"` (one row per approved task submission, `reference_id = submissionId`). Ledger rows are idempotent via a conflict index on `(member_id, reference_id, source)` — safe to insert twice. New sources must be added to `syncLegacyPointsToLedger` in `tbtStats.ts` or historical data will not backfill.
- **`CourseBadge`** — manually awardable badge per course. Admin awards via `POST /api/courses/:id/badges/:badgeId/award`.

### Sequential Lesson Unlock (added 2026-07-16 — real Prisma columns, not a raw-SQL ALTER)
`Course.requireSequential` (`Boolean @default(true)`) + `Course.completionThresholdPercent` (`Int @default(95)`) gate every course's lesson order. The single source of truth is the pure function `computeLessonLockStates` in `backend/src/lib/lessonProgression.ts` — every consumer (course-detail response, the progress-POST guard, admin analytics) routes through it so the "locked" verdict can't drift between call sites. Rules: order comes from `episode.order` ascending; a lesson is completed once watched-seconds crosses `completionThresholdPercent` of its duration (or the legacy `isCompleted` flag, for pre-migration data with no duration); lesson 1 is always unlocked; every other lesson is locked until every strictly-earlier lesson is completed. When `requireSequential=false`, everything is unlocked.
- **Server-enforced, not just UI**: the user-facing course-detail response (`user/controller.ts` around the `courseEpisodes.map` in `getCourseDetailHandler`) strips `videoUrl`/`hlsUrl`/`quizData` to `null` for locked episodes — a modified client gets no playable URL to intercept. `markLessonCompleteHandler` independently re-checks `isEpisodeUnlocked` before writing progress and 403s a write to a locked episode.
- **Admin toggle**: `admin-panel/app/courses/page.tsx` course form exposes both fields (checkbox + threshold input, disabled when unchecked).
- **Frontend** (`tbt-user-web/app/(platform)/learning/[courseId]/page.tsx`): each lesson in `course.lessons[]` carries a server-computed `locked: boolean`. Clicking a locked lesson (list item, Next-button, or `?lesson=` deep link) shows a `toast.error(..., { id: "lesson-locked" })` — the fixed toast id de-dupes repeated clicks instead of stacking. Do NOT use the HTML `disabled` attribute to block a locked lesson's button — a disabled button never fires `onClick`, so the click can't reach the toast; only guard on `!lesson.videoUrl` (a genuine dead end). Completing a lesson only ever shows an "up next" banner (`upNextVisible`) with a manual "Play →" button — there is intentionally **no** auto-advance/auto-play countdown to the next lesson (removed; see `triggerUpNextRef`). Unit tests for the pure lock logic live in `backend/src/lib/lessonProgression.test.ts`.

### Extended Fields (via startup `ALTER TABLE`)
```
courses:
  price DECIMAL(10,2)          -- null = free
  access_duration_days INT     -- null = lifetime access
  max_enrollments INT          -- null = unlimited
  xp_per_episode INT DEFAULT 10
  passing_score_percent INT DEFAULT 70
  payment_link_url TEXT        -- external payment URL (paymentMethod='external')
  upsell_course_ids TEXT[]     -- array of course IDs
  cross_sell_course_ids TEXT[]

course_episodes:
  quiz_data JSONB              -- { questions: [{ id, question, options: [{ id, text, correct }] }] }
  quiz_unlock_percent INT DEFAULT 80  -- % of episode watched before quiz unlocks
  drm_enabled BOOLEAN DEFAULT false
  bunny_drm_token TEXT
  timer_seconds INT            -- per-lesson focus timer (null = use global taskTimerSeconds from site config)
  section_id UUID FK           -- NULL = no section (legacy); FK to course_sections(id) ON DELETE SET NULL
  description TEXT             -- episode description (added via startup ALTER)
  streak_points INT DEFAULT 0  -- bonus streak points awarded on episode completion (separate from XP)

products:
  price DECIMAL(10,2)
  currency VARCHAR(10) DEFAULT 'INR'
  category VARCHAR(100)
  stock_status VARCHAR(50) DEFAULT 'in_stock'

app_resources:
  description TEXT             -- added via startup ALTER TABLE
  visibility JSONB             -- { batchIds: string[] } for batch access restriction
  course_episode_id UUID FK    -- links resource to a specific course episode (ON DELETE CASCADE)

site_configs:
  login_bg_images JSONB        -- array of background image URLs for login page
  hidden_menu_keys JSONB       -- array of menu key strings to hide (managed via /settings/navigation)
  early_completion_bonus_xp INT DEFAULT 5  -- MG-04: XP bonus for finishing before focus timer expires
  task_timer_seconds INT DEFAULT 300  -- global fallback timer duration for tasks/episodes where timer_seconds=null
  free_lifelines_per_session INT DEFAULT 3  -- free episode-level lifelines available per timer session
  theme_mode VARCHAR(10) DEFAULT 'light'  -- admin-controlled light/dark mode (admin → Navigation settings page)
  courses_banner_url TEXT      -- optional banner image for the /courses catalog page

member_episode_progress:
  watched_segments TEXT        -- serialized segment ranges for DRM tracking
  timer_started_at TIMESTAMPTZ -- MG-04: when the focus timer started for this episode
  timer_seconds INT            -- MG-04: duration that was active
  completed_early BOOLEAN      -- MG-04: true if completed before timer expired

tasks:
  timer_seconds INT            -- per-task focus timer (null = use global taskTimerSeconds from site config)
  course_episode_id UUID FK    -- links task to a specific course episode (ON DELETE CASCADE)
  member_id UUID FK            -- when set, task is member-specific (null = global, visible to all batch members)

-- New raw SQL tables (no Prisma model):
-- course_sections: id, course_id FK, title, description, sort_order, created_at, timer_seconds INT
--   Sections (chapters) for two-level course structure. Episodes link to sections via course_episodes.section_id.
--   Episodes with section_id=NULL belong to a synthetic "General" group.
-- lesson_feedback: id, member_id FK, course_id TEXT, lesson_id TEXT, rating INT (1–10), feedback_text TEXT, UNIQUE(member_id,course_id,lesson_id)
--   Member's per-lesson rating + written feedback. Distinct from video_feedback_* (admin-authored questions)
--   and course_reflections (private journal). Upserted on resubmit. Shown inline below video post-completion.
-- lesson_timer_sessions: id, member_id FK, episode_id UUID, status ('ACTIVE'|'COMPLETED'|'EXPIRED'), duration_seconds, started_at, expires_at, last_heartbeat_at, completed_at
--   Server-enforced episode timer sessions. Distinct from member_episode_progress.timer_started_at (MG-04 client hint).
--   API: POST /api/user/episodes/:id/timer/start (start/reset), GET /api/user/episodes/:id/timer/session (survives refresh), POST /api/user/episodes/:id/timer/heartbeat ({ completed?: bool })
-- episode_lifeline_state: id, member_id FK, episode_id UUID, free_used, purchased_used, total_used
--   Per-episode lifeline tracking. Distinct from program-wide batch lifelines (member_batch_settings.lifelines_total/used).
-- psychometric_questions / psychometric_responses
--   Member psychometric assessment. Member routes at /api/user/psychometric (GET /questions, POST /submit, GET /result). 5 default questions seeded at startup.
-- legal_pages: slug PK, title, body_markdown, updated_at
--   T&C and Privacy Policy. Served via GET /api/pub/legal/:slug (unauthenticated). Default rows seeded at startup.
-- ai_conversations / ai_messages / saved_ai_content / ai_usage_counters
--   Member-facing AI Content Buddy. Distinct from admin-only AI generation (/api/ai). Rate-limited: 30/day + 10/min per member.
-- cities / states / business_types
--   Master data for member profile autocomplete (admin-managed via /api/masters). Members store values as plain strings (no FK).
-- lifeline_usages
--   Per-episode lifeline spend audit trail. member_id, batch_id, task_id, day_number, coins_spent, used_at.
-- helpdesk_ticket_activity_log
--   Immutable audit trail for ticket actions (assign, status change, etc.). Written via helpdeskActivityLog.ts; no Prisma model.
-- onboarding_buttons
--   Admin-managed CTA buttons for the onboarding wizard welcome step. Toggle active/inactive.
```

### Admin Hooks (`useTbt.ts`)
`useListVodCourses`, `useCreateVodCourse`, `useUpdateVodCourse`, `useDeleteVodCourse`, `useListCourseEpisodes`, `useCreateCourseEpisode`, `useUpdateCourseEpisode`, `useDeleteCourseEpisode`, `useReorderCourseEpisodes`, `useListCourseAccess`, `useGrantCourseAccess`, `useRevokeCourseAccess`, `useListCoursePayments`, `useApproveCoursePayment`, `useCourseAnalyticsAdmin`, `useCourseLeaderboardAdmin`, `useListCourseBadges`, `useCreateCourseBadge`, `useUpdateCourseBadge`, `useDeleteCourseBadge`, `useAwardCourseBadge`

Per-episode resources and tasks (added 2026-08-26): `useListEpisodeResources`, `useCreateEpisodeResource`, `useUpdateEpisodeResource`, `useDeleteEpisodeResource`, `useReorderEpisodeResources`, `useListEpisodeTasks`, `useCreateEpisodeTask`, `useUpdateEpisodeTask`, `useDeleteEpisodeTask`, `useReorderEpisodeTasks`

Course sections (chapters, added 2026-08-29): `useListCourseSections(courseId)`, `useCreateCourseSection(courseId)`, `useUpdateCourseSection(courseId)`, `useDeleteCourseSection(courseId)`, `useReorderCourseSections(courseId)`, `useMoveEpisodeToSection()`, `useReorderEpisodesInSection(sectionId)`

The admin courses UI lives in a single monolithic `admin-panel/app/courses/page.tsx` (same pattern as workshops). Uses `useCreateBunnyVideo` from `useAdmin` for Bunny Stream video creation.

### Admin API Routes (`/api/courses` — Clerk-protected)
```
GET/POST /api/courses
GET/PUT/DELETE /api/courses/:id
POST /api/courses/:id/publish
GET /api/courses/:id/enrollments
GET /api/courses/:id/episodes
POST /api/courses/:id/episodes
PUT /api/courses/episodes/reorder
PUT /api/courses/episodes/:eid
DELETE /api/courses/episodes/:eid
GET/POST /api/courses/:id/access
DELETE /api/courses/:id/access/:accessId
GET /api/courses/payments
POST /api/courses/:id/payments/:paymentId/approve
GET /api/courses/:id/analytics
GET /api/courses/:id/leaderboard
GET/POST /api/courses/:id/badges
PUT/DELETE /api/courses/:id/badges/:badgeId
POST /api/courses/:id/badges/:badgeId/award
GET/POST /api/courses/episodes/:eid/resources
PUT/DELETE /api/courses/episodes/:eid/resources/:rid
PUT /api/courses/episodes/:eid/resources/reorder
GET/POST /api/courses/episodes/:eid/tasks
PUT/DELETE /api/courses/episodes/:eid/tasks/:tid
PUT /api/courses/episodes/:eid/tasks/reorder
GET/POST /api/courses/:courseId/sections
PUT/DELETE /api/courses/:courseId/sections/:sectionId
PUT /api/courses/:courseId/sections/reorder
PUT /api/courses/sections/:sectionId/episodes/:episodeId/move
PUT /api/courses/sections/:sectionId/episodes/reorder
```

### User-Web Course Routes
- `/courses` — catalog listing
- `/learning` — enrolled courses / progress overview; `/learning/badges` — earned badges
- `/learning/[courseId]` — course detail + lesson list
- `/learning/[courseId]/[lessonId]` — lesson video player with quiz, XP, progress

---

## Common Pitfalls

1. **Delivery modes** — `["online", "offline", "hybrid"]` only; never add `"recorded"`
2. **Content types** — `["series", "standalone", "podcast"]`; not video/doc/image/link
3. **Hero CTA types** — `["internal", "external"]`; not primary/secondary/ghost
4. **Slug** — auto-generates from title in **create mode only**, never in edit mode
5. **Save Order** — visible only when `isDirty=true`, never always-visible
6. **File upload** — always R2 presigned URL → PUT; never POST file to backend
7. **`useGetPresignedUrl`** — from `useAdmin`, not `useTbt`
8. **apiClient interceptor** unwraps `response.data` — hooks already receive `{ success, data, meta }`, not doubly-nested
9. **Flow item type values** — `"custom"` (Pre-Req), `"challenge_start"`, `"live_call"` (DB strings differ from PRD labels)
10. **Workshop detail page is monolithic by design** — all 7 tabs in one `workshops/[id]/page.tsx`. Tab-specific hooks (`useWorkshopChallenges`, `useWorkshopFlow`, `useWorkshopLiveCalls`, `useWorkshopAssignments`, `useWorkshopQA`, `useWorkshopEnrollments`) accept a second `tabActive: boolean` param — pass `activeTab === 'tab-id'` to defer loading until the tab is clicked.
11. **Challenge `type` field** — valid values: `"watch"` | `"quiz"` | `"matching"` | `"written"` | `"flashcard"`. Each type has a distinct `quizData` shape stored as JSON:
    - `"quiz"` → `{ questions: [{ id, question, options: [{ id, text, correct }] }] }`
    - `"written"` → `{ prompt, placeholder? }`
    - `"matching"` → `{ pairs: [{ id, left, right }] }`
    - `"flashcard"` → `{ cards: [{ id, front, back }] }`
    - `"watch"` → `quizData: null`
12. **Episode `type` field** — valid values: `["video", "assignment", "offer"]` only
13. **`req.memberId` not `req.member`** — `fastify.authenticateUser` (JWT cookie middleware) sets `request.memberId: string`. There is NO `request.member` object. Writing `(req as any).member.id` will throw a TypeError at runtime in all user-batch and user-web routes. Always use `req.memberId!`.
14. **Adding DB columns without migrations** — use `prisma.$executeRawUnsafe('ALTER TABLE foo ADD COLUMN IF NOT EXISTS bar JSONB')` inside the `prisma.ts` plugin startup block. This is idempotent and avoids needing a migration file for `Json?` columns added post-initial-schema.
15. **`CourseAccess` ≠ `CourseEnrollment`** — access grants permission; enrollment tracks progress. Always check/create `CourseAccess` before allowing lesson playback. Never conflate the two.
16. **Course episode `quizData`** — lives on `course_episodes.quiz_data`. Supports two layers:
    - **End-of-video quiz** (gated by `quizUnlockPercent`): `{ questions: [{ id, question, options: [{ id, text, correct }] }] }`
    - **Mid-video cue quizzes**: `{ questions: [...], cues: [{ id, atSeconds: number, questions: [...] }] }` — the player pauses at each `atSeconds` timestamp and shows `CueQuizModal`. `hasQuiz` (computed server-side) is `true` only when `questions.length > 0`; cues alone do NOT set `hasQuiz`.
    Not the same as `quizData` on a workshop `Challenge` row.
17. **`useMarkLessonComplete` uses optimistic updates** — it updates the TanStack Query cache in `onMutate` when `isCompleted=true`. If you call it from a new context, ensure `courseId` is in scope for the correct `queryKey: ["user", "progress", courseId]`.
18. **`lessonAlreadyDone` completion signals** — The function in `learning/[courseId]/page.tsx` uses exactly 3 signals: (a) `completedIds.has(lessonId)` (authoritative DB state), (b) `!!isCompleted` from course query, (c) `actualWatchedSecs >= durationSeconds * 0.85`. There is intentionally NO position proximity heuristic — it was removed because `|resumeAtSeconds - actualWatchedSecs| < 5` caused false positives for partially-watched lessons (e.g., watched 37 of 46s → detected as done). If `lessonAlreadyDone` returns `true`, the lesson-reset effect pre-sets `markCalledRef.current = true`, silently blocking all completion POSTs for that session without any error or UI indication.
19. **Video player is HLS-first, iframe fallback** — The workshop player (`workshop/[slug]/page.tsx`), course player (`learning/[courseId]/page.tsx`), and standalone episode player (`(player)/episode/[workshopSlug]/[episodeId]/page.tsx`) all use the same two-tier pattern:
    - If `episode.hlsUrl` is set (and HLS hasn't errored): render `<PlyrPlayer>` (`components/features/video/PlyrPlayer.tsx` — Plyr + hls.js, lazy-imported). Use `ref={playerRef}` (type `PlyrPlayerHandle`) to read `.currentTime` and `.duration` imperatively. Props: `hlsUrl`, `startAt`, `speed`, `autoplay`, `onReady(duration)`, `onTimeUpdate(currentTime)`, `onPlay`, `onPause`, `onEnded`, `onSpeedChange`, `onError`. Set `hlsFailed=true` in `onError` to trigger iframe fallback.
    - Otherwise: render Bunny `<iframe>` and use postMessage. `timeupdate`, `pause`, and `ended` fire **automatically** without subscribing. `play` does NOT fire on autoplay — detect via `getCurrentTime`/`isPaused` responses after `ready`. `value.seconds` = playhead; `value.duration` = real duration (use on first message).
    The backend sets `videoType: 'hls' | 'iframe'` alongside `hlsUrl` to indicate which path applies.
20. **`BUNNY_CDN_URL` env var lacks `https://`** — stored as bare hostname (e.g., `tamil-business-tribe-cdn.b-cdn.net`). The controller normalizes it, but if writing new HLS URL construction elsewhere always use: `` `${(env.BUNNY_CDN_URL.startsWith('http') ? env.BUNNY_CDN_URL : `https://${env.BUNNY_CDN_URL}`).replace(/\/$/, '')}/${bunnyId}/playlist.m3u8` ``
21. **`tsx watch` may not hot-reload** — the backend dev server (`npm run dev:backend`) uses `tsx watch` which doesn't reliably detect all file changes. After editing files in `backend/src/`, kill and restart the process if API behaviour doesn't change after saving.
22. **Course player gamification layer** (`learning/[courseId]/page.tsx`) — three client-only features, all localStorage:
    - **Cue quizzes**: `firedCuesRef` (a `Set<string>`, reset on lesson switch) tracks which `cue.id`s have fired. `cueQuizActiveRef` (boolean ref) prevents re-triggering while modal is open. Flow: `handleVideoProgress` checks `quizData.cues` sorted by `atSeconds` → calls `pausePlayerRef.current()` → calls `document.exitFullscreen()` first if in fullscreen → sets `cueQuizModal`. `handleCloseCueQuiz` clears both refs.
    - **Reflection modal** (`ReflectionModal`): fires 1.2 s after a lesson completes, but only when `!lesson.hasQuiz && justCompletedInSessionRef.current === true` (quiz-bearing lessons skip it; already-done lessons skip it). Saved to the backend via `useSaveReflection` (C-11 — no longer localStorage-only); also cached in `localStorage["tbt_reflections"]` as `{ [courseId:lessonId]: { text, savedAt, lessonTitle } }`. UI strings: `reflectTitle`, `reflectPromptPrefix`, `reflectPromptSuffix`, `reflectPlaceholder`, `reflectSkipLabel`, `reflectSaveLabel`, `reflectSavedLabel`.
    - **Practice Arena modal** (`PracticeArenaModal`): pulls `(lesson as any).quizData?.questions` from all lessons in the course query, shuffles them into interleaved practice. No XP, no backend call.
    - **XP flash** — `xpFlashedRef` (`useRef<string | null>(null)`) tracks the last lessonId that triggered the XP animation, preventing double-fires when both the completion path and the quiz-pass path run for the same lesson. Non-quiz lessons flash on `watchState === 'completed'`; quiz lessons flash on quiz pass. Reset to `null` on lesson switch.
    - **localStorage keys**: `tbt_cr_${courseId}` — completion timestamps `{ [lessonId]: timestampMs }`. `tbt_reflections` — global across all courses. `tbt_speed` — persisted playback speed.
    - **`Lesson` type does not include `quizData`** — the TypeScript interface in `types/index.ts` omits it; access as `(lesson as any).quizData` wherever needed.
23. **Batch program `totalDays` is dynamic** — `totalDays = batch.program.durationDays + memberBatchSettings.extendedDays`. Never hardcode 90. `useMyBatchProgram` response now includes `totalDays`, `attendance` (array of `{ dayNumber, status, notes, markedAt }`), and `breaks` (array of break requests). Day objects include a `category` string field.
24. **`WatchHistoryItem` and `ContinueLearningItem` are unified** — both types now carry `type: "workshop" | "course"` as a discriminator (in `tbt-user-web/types/index.ts`). Workshop items include `workshopSlug`/`workshopTitle`; course items include `courseId`/`courseTitle`. Dashboard "Recently Watched" and "Continue Watching" sections render both types from a single merged list — don't branch the hook calls or filter by content type.
25. **`batches.xp_per_day` is a raw SQL column** — not in Prisma schema; added via idempotent `ALTER TABLE batches ADD COLUMN IF NOT EXISTS xp_per_day INT NOT NULL DEFAULT 50` in `prisma.ts` startup. Reading: after `prisma.batch.findMany/findUnique`, run a supplementary `$queryRawUnsafe` and merge `xpPerDay` via object map. Writing (create/update): **destructure `xpPerDay` out of the body before spreading into `prisma.batch.create/update`** (Prisma throws "Unknown field" otherwise), then persist via `$executeRawUnsafe('UPDATE batches SET xp_per_day=$1 WHERE id=$2', xpPerDay, id)`. Default fallback: `xpRow?.xp_per_day ?? 50`. On approve, `approveDayHandler` / `bulkApproveDaysHandler` fetch `xp_per_day` from the DB (once, before any loop) and use it for `pointsLedger` + socket emit `batch:day_approved` + notification text. Similarly, `batches.status` (VARCHAR, default `'active'`) and `batches.snapshot_days` (INT, nullable) are raw SQL columns added at startup — destructure them before spreading into Prisma and persist separately.
26. **`task_steps` table does not exist in production** — do NOT include `step: true` or `steps: true` in any Prisma `task.findMany/findUnique` `include` block. The `task_steps` table has no startup `CREATE TABLE` SQL and was never migrated, so a JOIN against it causes a Postgres error → 500 on any task endpoint. The `Task` model has a `stepId` foreign-key field (nullable) but the related table is absent; treat steps as a soft reference only.
27. **Uploaded images are auto-converted to WebP** — `backend/src/modules/upload/controller.ts` uses `sharp` to convert JPEG/PNG/WebP/GIF to WebP (quality 85, animated GIF preserved) before writing to R2. The stored filename gets a `.webp` extension regardless of the original. Body limit for image endpoints is 50 MB. No client-side format guard is needed — accept `accept="image/*"` in file inputs; the backend normalises everything.
28. **Several tables exist only as raw SQL — not in Prisma schema** — `member_attendance`, `batch_break_requests`, `member_batch_settings`, `product_inquiries`, `admin_notifications`, `course_sections`, `lesson_feedback`, `lesson_timer_sessions`, `episode_lifeline_state`, `lifeline_usages`, `psychometric_questions`, `psychometric_responses`, `legal_pages`, `ai_conversations`, `ai_messages`, `saved_ai_content`, `ai_usage_counters`, `cities`, `states`, `business_types`, `helpdesk_ticket_activity_log`, `onboarding_buttons`, `helpdesk_ticket_replies`, `onboarding_meetings`, `onboarding_meeting_participants`, `onboarding_content`, `support_call_sessions`, `support_call_bookings`, `graph_weeks`, `graph_milestones`, `member_graph_milestone_records`, `chat_group_poll_votes` are created entirely via `$executeRawUnsafe` in `prisma.ts` startup. There are no Prisma models for them; all reads/writes must use `$queryRawUnsafe` / `$executeRawUnsafe`. Never attempt Prisma model accessors (e.g. `prisma.memberAttendance.findMany()`) — it will fail with "does not exist on type PrismaClient".
29. **Task unification — `tasks.batch_id` now nullable FK** — the startup SQL added `batch_id UUID REFERENCES batches(id)` to `tasks` and made `program_id` nullable. `task_submissions` gained `batch_id`, `day_progress_id`, `day_number` columns. The old global unique constraint `(member_id, task_id)` was replaced by two day-scoped partial indexes: one for batch tasks `(member_id, task_id, batch_id, day_number)` and one for program tasks `(member_id, task_id) WHERE batch_id IS NULL`. Batch-inline tasks (batch_id set, program_id null) and program tasks (program_id set, batch_id null) are differentiated by which FK is populated.
30. **Gamification route prefix is `/api/tbt`** — the `gamification` module registers under `/api/tbt`, not `/api/gamification`. Reads for leaderboards, points, tier/badge/level all live there. Do not create a parallel `/api/gamification` prefix.
31. **`chat-groups` raw SQL requires `::uuid` casts on every UUID param** — see commit `e3a5590f`. Missing the cast throws a Postgres type error at runtime. Example: `$queryRawUnsafe('SELECT ... WHERE id = $1::uuid', groupId)`.
32. **`tbt_activity_log` DDL must be split into per-statement calls** — see commit `91d46316`. A single multi-statement `$executeRawUnsafe` for this table fails; split into one call per SQL statement in the `prisma.ts` startup block.
33. **No auto-logout on 401/403** — do NOT add "redirect to `/login` on session expiry" logic to AuthInterceptors in user-web or mobile. Commit `524c003e` intentionally removed all auto-logout paths; sessions persist until manual sign-out. The refresh cookie must never be clobbered by an interceptor (see `c742c325`).
34. **Focus timer gamification** — Both batch tasks and course episodes support an optional per-item focus timer. `tasks.timer_seconds` and `course_episodes.timer_seconds` are raw SQL columns (INT, nullable) added at startup. `null` means fall back to the global `taskTimerSeconds` site config value. Behavior: a focus dialog appears on first task/lesson click showing the timer duration; a countdown badge shows during the session; the item locks when the timer expires without completion; 3 free lifelines are granted per session; additional lifelines cost 50 TBT coins via coin spend. When writing create/update handlers for tasks or episodes, destructure `timerSeconds` and persist via `$executeRawUnsafe` rather than spreading into Prisma (same pattern as `batches.xp_per_day`).
35. **`(req as any).admin` does not exist in admin controllers** — `fastify.authenticate` (Clerk) sets `request.user` (Clerk subject string), never `request.admin`. Writing `(req as any).admin?.id` will always be `undefined`. To get the admin's DB record: `const admin = await req.server.prisma.admin.findFirst({ where: { clerkId: req.user } })`.
36. **`live:*` socket rooms are webinar-only** — Members join `live:{id}` only by emitting `join:live` in the webinar player. Workshop live-call events must be emitted to individual `user:{memberId}` rooms (not `live:{liveCallId}`). Emitting to `live:*` from a workshop context drops silently because no workshop participant ever joins that room.
37. **`useSpendCoins` query key must be `["user", "me"]`** — the mutation invalidates `["user","me"]` so the coin balance in `useMe()` refreshes after a lifeline purchase. Using `['me']` (the old key) causes the balance to stay stale in the UI until the next full page load.
38. **MG feature raw SQL tables (no Prisma models)** — `plan_entitlements`, `support_usage`, `credit_purchases`, `credit_pricing`, `task_processes` are created entirely via `$executeRawUnsafe` in `prisma.ts`. All reads/writes must use `$queryRawUnsafe`/`$executeRawUnsafe`. Never attempt Prisma model accessors on these tables.
39. **MG-02 program-wide lifelines** — `member_batch_settings.lifelines_total` (default 3) and `lifelines_used` are raw SQL columns. `useMyBatchProgram` response now includes `lifelinesTotal`, `lifelinesUsed`, `lifelinesRemaining`. Use `useUseProgramLifeline()` to deduct a program-wide lifeline (batch/episode context). `useSpendCoins` handles the separate coin-payment path for additional lifelines.
40. **MG-03 `task_processes` and stage locking** — tasks with `process_id` set are process stages. `stage_position = 1` is always unlocked; stage N requires an approved `task_submissions` row for stage N-1. Batch day response includes a `processes` array with `stageLocked` per task. Admin routes: `GET/POST /api/batches/:id/processes`, `PUT/DELETE /api/batches/processes/:pid`, `PUT /api/batches/processes/:pid/reorder`.
41. **MG-04 early completion bonus** — `useMarkLessonComplete` now accepts optional `timerStartedAt: number` (epoch ms) and `timerSeconds: number`. When the elapsed time is less than `timerSeconds`, the backend awards `site_configs.early_completion_bonus_xp` (default 5) bonus XP and returns `{ bonusXpAwarded, completedEarly }`. New raw SQL columns on `member_episode_progress`: `timer_started_at`, `timer_seconds`, `completed_early`.
42. **MG-05 credit purchase flow** — member requests `POST /api/user/credits/purchase` (`creditType`, optional `paymentRef`). Admin reviews at `/credits` page (Pending tab). On approve: `lifeline` type increments `member_batch_settings.lifelines_total`; support types insert into `support_usage`. Socket events: `admin:credit_purchase` → `'admin'` room on new request; `credit_approved`/`credit_rejected` → `user:{memberId}` on decision. `credit_pricing` table is editable in admin Pricing tab.
43. **Server-side episode timer (`lesson_timer_sessions`)** — A separate server-enforced timer layer exists on top of the MG-04 client-side timer hint. `lesson_timer_sessions` raw SQL table tracks status `'ACTIVE' | 'COMPLETED' | 'EXPIRED'`. Three API endpoints: `POST /api/user/episodes/:id/timer/start` (start or reset — idempotent, invalidates prior session), `GET /api/user/episodes/:id/timer/session` (returns `{ status, remainingSeconds, ... }` — survives page refresh so the countdown resumes), `POST /api/user/episodes/:id/timer/heartbeat` (send `{ completed: true }` to mark done, omit to keep-alive). Service helpers are `startEpisodeTimer`, `getEpisodeTimerSession`, `heartbeatEpisodeTimer` in `tbt-user-web/lib/api/services/courses.service.ts`. Do NOT conflate with `member_episode_progress.timer_started_at` (that's the MG-04 early-completion bonus hint, not the enforcement layer).
44. **Per-episode lifelines vs. program-wide lifelines** — Two distinct lifeline systems: (1) **Program-wide** (`member_batch_settings.lifelines_total/used` — MG-02; `useUseProgramLifeline()`); (2) **Per-episode** (`episode_lifeline_state` raw SQL table; `GET /api/user/episodes/:id/lifelines` → `{ lifelineEnabled, lifelineCount, lifelineCoinCost, freeRemaining, freeUsed, purchasedUsed, totalUsed }`; `POST /api/user/episodes/:id/lifelines/use` with body `{ type: 'free' | 'coin' }`). Episode-level free lifelines are configured by `site_configs.free_lifelines_per_session` (default 3); coin-based lifelines deduct TBT coins and update `episode_lifeline_state.purchased_used`. Never merge the two systems.
45. **Razorpay course and coin purchase flows** — Course payment: `POST /api/user/courses/:id/razorpay/create-order` → returns `{ orderId, amount, currency, keyId, paymentRecordId }`; `POST /api/user/courses/:id/razorpay/verify` (client verifies payment and gets access). Webhook at `POST /api/user/courses/razorpay/webhook` is **unauthenticated** (requires raw body for HMAC signature verification — do not add auth middleware to this route). TBT Coin purchase: `POST /api/user/coins/razorpay/create-order` → `{ orderId, amount, currency, keyId, coins }`; `POST /api/user/coins/razorpay/verify`. Razorpay client is initialised via `getRazorpay()` from `backend/src/lib/razorpay.ts`.
46. **Streak points on episodes** — `course_episodes.streak_points INT DEFAULT 0` is a raw SQL column. Each episode in the course detail response carries `streakPoints: number`. Awarded asynchronously on lesson completion via `awardVideoStreakPoints()` (called with `void` — non-blocking). Member totals are at `GET /api/user/streak-points` → `{ total, videoTotal, taskTotal, history }`. Streak points are separate from XP (`MemberXP` Prisma table) and activity log points (`tbt_activity_log`). User-web hook: `useGetMyStreakPoints` in `lib/hooks/useCourses.ts`.
47. **`tasks.member_id` — member-specific task assignments** — `tasks.member_id UUID` is a nullable raw SQL FK to `members(id)`. When `null`, the task is global (shown to all batch/program members). When set, the task is a personal assignment visible only to that member. The admin tasks page supports per-member assignment via the `memberId` form field. Always destructure before spreading into Prisma creates/updates (same pattern as `batches.xp_per_day`).
48. **Mentorship module selection ≠ module access override** — three layers decide which course modules (`courses.module`: `Product` = E-commerce, `Service`, `Coaching` = CoachX; list lives in `module_config`) a member sees: admin override `members.allowed_modules` → program `programs.allowed_modules` (the ceiling, CP-11) → the member's own onboarding choice `members.mentorship_modules` (JSONB, `NULL` = never chosen), which only narrows the ceiling. All verdicts go through the pure `resolveModuleAccess` in `backend/src/lib/mentorshipModules.ts`, loaded via `lib/memberModuleAccess.ts` (60 s cache — call `invalidateMemberModuleAccess` after writing any of the three inputs or a member's batch). Course content endpoints (detail, enroll, progress, quiz, playback, episode resources/tasks) 403 via `isCourseInMemberModules` in `user/controller.ts` — fail closed. `module_config.is_active=false` withdraws a module from selection and access for members who chose it. Member API: `GET/PUT /api/user/mentorship/modules`. Unrelated to `onboarding_buttons` (free-text welcome CTAs) and to the per-course `course_modules` table.
49. **Support-call booking — quota includes `reserved` slots** — when computing remaining calls (`allocated − used − reserved`), `used` = existing `support_usage` rows (unchanged); `reserved` = the member's active (`status='booked'`) bookings on `scheduled` future sessions in that category. A category with `allocated=0` is never bookable and shows "Not included in your plan". Booking runs in a single Postgres transaction with `SELECT … FOR UPDATE` on the session row + `pg_advisory_xact_lock` on the member+category pair + the `uq_scb_session_member_active` unique index — concurrent double-book or quota over-spend is impossible. Pure business rules (quota, join window, cancel cutoff) live in `backend/src/lib/supportCallLogic.ts` (Vitest-tested, included in `vitest.config.ts`). The `meeting_url` is **never** returned in list responses — only via `GET /api/user/support-calls/bookings/:id/join` inside the ±10 min window. Marking a booking `attended` or `no_show` (both consume the call) inserts one `support_usage` row and links it via `usage_id`. Admin/mentor access is scoped: `mentor` role can only manage sessions where `host_admin_id` = their own admin id; determined by `getActingAdmin()` (same helper as helpdesk). See `SUPPORT_CALLS_SPECKIT.md` for the full spec.
50. **Support-call availability = admin-published slots** — each time the admin publishes on `/support-calls` (Publish Availability → `POST /api/support-entitlements/sessions/bulk`, all-or-nothing, max 60) is one `support_call_sessions` row; nothing is generated from office hours. Overlap with the host's live slots (or, with no host account, the category's) is refused under a per-host advisory lock. A slot with active bookings can't change time/duration (`canChangeSlotTime`) — the admin cancels it (members notified, call/coins returned) and publishes a new time. `DELETE /sessions/:id` only removes a slot that was never booked (`canDeleteSlot`); otherwise cancel, so history is kept. Admin handlers that lock a session must take the `FOR UPDATE` in its own statement and read booking counts in a later one — under READ COMMITTED a combined `SELECT …, (count subquery) … FOR UPDATE` that waited on a booking still sees the old count (this lost bookings; fixed in `loadManagedSession`). Members book with `expectedStartsAt`; a slot moved since is refused (`slot_changed`). The admin list takes `?from=&to=` (IST dates, ≤ 93 days) and returns `slotStatus`, `totalBookings`, `canDelete`. All times are IST (`Asia/Kolkata`, fixed +05:30).
51. **Chat location messages** — `location JSONB` (startup DDL) on `chat_group_messages` and `direct_messages`; rules in `lib/chatLocationLogic.ts`, live update/stop handlers in `lib/chatLocationHandlers.ts`. Send with the normal POST `…/messages` (`{ location: { kind: "current"|"live", latitude, longitude, accuracy, durationSeconds? } }`); `PATCH …/messages/:messageId/location` moves a live one, `POST …/location/stop` ends it. Always build responses with `locationJson()`: it withholds coordinates once a live location has expired, been stopped or been deleted. Coordinates never go in the message body. Location messages cannot be edited; live ones cannot be forwarded. Clients aim for 5 m, search up to 30 s, then show the real accuracy and let the sender share anyway. `lib/chat/location.ts` (user-web), `lib/utils/chatLocation.ts` (admin) and `lib/features/chat_location/chat_location.dart` (Flutter) hold the same rules — change them together. Web live sharing runs only while a page is open; Flutter continues in the background (foreground service / iOS background mode). Map previews are OpenStreetMap tiles.
52. **Scheduled jobs run from Postgres, each behind a switch** — expiry reminder, batch/course reports, Saturday report reminder, disappearing messages, helpdesk escalation and lifeline reconcile are listed in `backend/src/jobs/scheduledJobs.ts` and run by `scheduledJobRunner.ts` (no BullMQ; `UPSTASH_REDIS_URL` uses a dead port). A job with no `scheduled_job_settings` row is off; admins switch it at `/scheduled-jobs`. Each run is claimed once per slot in `scheduled_job_runs` and never repeated for that slot; each message is claimed in `scheduled_message_sends` before sending. Jobs with `messagesMembers` run only on `K_SERVICE=tbt-backend` (staging has production's WhatsApp credentials). Sender loops must check `shouldStop()`. The `/api/cron/*` endpoints follow the same switch, schedule and claim.
53. **Batch course report over chat** — `/api/course-reports/admin/batch/:batchId/last-week` (preview) and `/send` message each member their last IST week's course report in a "Weekly Course Report" conversation (`lib/batchCourseReports.ts`). Claimed once per member and week in `scheduled_message_sends`, in the message's transaction. The `monday_course_report` job sends it at Monday 9:00 AM IST to active batches whose name says number 55 or above (`getsMondayReport`). A `direct_messages` row without a `conversation_id` (`POST /api/messages/send`) is not shown in the member apps.
54. **Admin role + Account Manager** — `admins.role` sets the access level (super_admin/admin: everything; account_manager/mentor: only their own members and slots). An Admin or Super Admin can **also** be an Account Manager via `admins.is_account_manager` (Prisma `isAccountManager`, plus startup DDL). They keep full access and also get the Account Manager duties: publishing Account Manager Calls (`one_to_one`), and members see them as "Account Manager". Always decide with `isAccountManager()` in `backend/src/lib/accountManagerRole.ts` (admin panel: `components/admins/AlsoAccountManagerToggle.tsx`), never with `role === 'account_manager'`. The flag is cleared for mentor/moderator and is always true for the account_manager role (`accountManagerFlagFor`). Member ↔ Account Manager assignment is `members.account_manager_id`, whatever the admin's role. My Workspace is keyed on that assignment, so it already works for any role.
55. **Helpdesk ticket alarm + assignment** — `components/support/HelpdeskAlarmProvider.tsx` plays a loud alarm by itself, but only for a ticket that is still `status='new'` **and unassigned** (`ticketRingsAlarm` in `backend/src/lib/helpdeskTicketRules.ts`). A shared AudioContext unlocks on the first click or key press anywhere in the admin panel; there is no per-browser localStorage flag any more. Assigning a ticket silences the alarm for every admin at once; it needs no acknowledgement for that. Each popup row depends on the viewer (`alarmViewerMode`) and shows the raising member's account manager (`member.accountManager` in `ticketInclude`). An unassigned ticket shows an **Assign to** dropdown. The assignee gets a silent row with **Reassign to…** (anyone) and **Acknowledge**. Everyone else gets a slim "assigned to X" line. The server enforces acknowledgement with `canActorAcknowledge`: once a ticket is assigned, only the assignee or a Super Admin can acknowledge it, either via `POST /tickets/:id/acknowledge` (403 `not_assignee`) or via the implicit acknowledge when they reply. The Topbar's red ticket badge blinks (`.helpdesk-blink` in `globals.css`) while any ticket is still new.
56. **Support calls per member: plan duration + own numbers** — a member's included calls per call type come from three layers, each replacing the one before for that type: the plan (`plan_entitlements`), the plan + duration cell (`plan_duration_entitlements`, durations 30/60/90/365 days, used when `members.plan_duration_days` is set; NULL cell = plan number), and the member's own numbers (`members.support_call_overrides` JSONB, NULL = none). All raw SQL (startup DDL). Every quota read must go through `loadEffectiveEntitlementRows` in `backend/src/lib/memberCallAllocationData.ts` — never `SELECT ... FROM plan_entitlements WHERE plan = $1` directly, or members and bookings would disagree. Rules (incl. `canEditMemberCallAllocation`: Admin/Super Admin any member, a Business Coach only members assigned to them, everyone else read-only) are pure in `lib/memberCallAllocation.ts`. Admin API under `/api/support-entitlements`: `GET/PUT /member/:memberId/allocation`, `GET /durations`, `PUT /durations/:plan/:days` (Admin, Super Admin, Business Coach). UI: section "06. Support Calls" in the member edit modal (`components/members/MemberCallAllocationSection.tsx`, saved with the form's Save) and the "Plan Durations" tab on `/settings/entitlements`. Picking a duration also fills the subscription end date (today + days).
57. **Onboarding submit is checked on the server, and Approve no longer fills in for the form** — `checkOnboardingReadyToSubmit` (`backend/src/lib/onboardingLogic.ts`) mirrors the web wizard (`tbt-user-web/lib/onboarding/profileValidation.ts`): the full field list, the same formats (`invalidProfileFields`: date of birth 16–100 and not in the future, 6-digit Indian pincode or a postal code, business start date not in the future), website URL + domain/hosting details when `hasWebsite` is true, and — via `SubmitGates` from `submitOnboardingHandler` — the mentorship-module choice (`mentorshipChoiceMissing`) and a password. A client that never sends `hasGst` (mobile app ≤ 1.1.1) gets the same list minus GST, Instagram, Facebook, website, mentorship and password, which it has no way to answer; it no longer gets the old 5-field minimum. Change a rule in both files. Approving a self-registered member still `awaiting_kyc` (`approvalKeepsOnboardingOpen`) only sets `status='active'`: onboarding stays open, they are reminded to fill it, and `canApproveMember` lets an admin approve an `active` + `under_review` member once they submit. Members approved without a form before this change were left as they are.

## Socket Events

Admin panel uses `getAdminSocket()` from `admin-panel/lib/socket/client.ts` (singleton, lazy-connects).
User web uses `getSocket()` (async/lazy) from `tbt-user-web/lib/socket/client.ts` and the `useSocket()` hook.

Socket.IO rooms and the events each room receives:

| Room | Events emitted |
|---|---|
| `'admin'` | `admin:member_joined`, `admin:member_pending`, `admin:member_approved`, `admin:product_inquiry`, `admin:workshop_access_request`, `admin:course_access_request`, `chat:conversation_new`, `chat:unread_ping`, `admin:day_submitted` (`{ memberId, batchId, dayNumber }`), `admin:helpdesk_ticket` (new ticket/reply — alarm starts), `admin:helpdesk_ticket_acknowledged` (`{ ticketId, acknowledgedBy, acknowledgedAt }` — alarm stops for that ticket only), `admin:helpdesk_ticket_escalated` (unacknowledged past `escalationMinutes`), `admin:helpdesk_ticket_updated` (assign/status/priority — list refresh only), `admin:credit_purchase` (`{ memberId, creditType, quantity, amountInr, purchaseId }` — MG-05), `admin:course_weekly_feedback` (`{ feedbackId, memberName, courseId }`), `admin:course_episode_feedback` (`{ feedbackId, memberName, episodeId }`), `admin:support_call_booked` (`{ sessionId, bookingId, category, title, startsAt, memberName, hostAdminId }` — member booked a support/1:1 call; routes to `/support-calls`) |
| `user:{memberId}` | `notification`, `message:new`, `workshop:enrolled`, `workshop:removed`, `live_call:lock`, `live_call:admitted`, `live_call:poll`, `live:reminder`, `batch:day_approved` (`{ dayNumber, batchId, xpAwarded }`), `batch:stage_unlocked` (`{ processTitle, nextStageTitle }` — MG-03), `course:access_granted` (`{ courseId }`), `credit_approved` (`{ creditType, quantity }` — MG-05), `credit_rejected` (MG-05) |
| `workshop:{slug}` | `qa:new_question`, `qa:new_reply` |
| `live:{webinarId}` | `live:started`, `live:ended`, `live:attendee_count` |
| `conversation:{id}` | `chat:message`, `chat:typing`, `chat:conversation_closed`, `chat:conversation_reopened`, `chat:location` (`{ conversationId, messageId, location }` — a live location moved or ended). Join with `chat:join`; the server checks membership |
| `chat-group:{groupId}` | `chat-group:message`, `chat-group:typing`, `chat-group:reaction`, `chat-group:read`, `chat-group:member_update` |
| `group:{groupId}` | `group:poll` (`{ groupId, messageId, poll }` — a group-chat poll's full new result after a vote), `group:location` (`{ groupId, messageId, location }` — a live location moved or ended). Join with `join:chat_group`; the server checks membership |
| broadcast | `notification:broadcast`, `ads:campaign_invalidated` (`{ campaignId, reason }`), `support_calls:changed` (`{ category }` — a support-call slot was published/edited/cancelled/removed/booked/freed; member booking calendars refetch) |

Client joins workshop/live rooms by emitting `join:workshop` / `leave:workshop` and `join:live` / `leave:live`. Redis pub/sub adapter is attached to Socket.IO for cross-instance broadcast (commit `c5187846`).

**Presence (`presence:update`)** — emitted globally on connect/disconnect. Payload: `{ memberId, online: boolean, lastSeenAt: ISO string }`. `last_seen_at` is also persisted to the `members` table (raw SQL column added at startup) on disconnect and at cold-start bulk-load. In-memory map tracks socket count per member so a second tab opening does not flip presence to offline.

## Key Services
| Service | Purpose |
|---|---|
| Supabase (PostgreSQL) | Primary DB via Prisma ORM |
| Upstash Redis | BullMQ job queues |
| Cloudflare R2 | File/image/video storage (presigned URL uploads) |
| Bunny Stream | Video hosting (HLS + iframe embed) |
| LiveKit | Workshop live calls (`LIVEKIT_API_KEY/SECRET/WS_URL/WEBHOOK_SECRET`) |
| Clerk | Admin panel auth (API + frontend). Also installed in user-web for `(auth)/` pages and middleware auth-state; main user login uses JWT cookies |
| Firebase | Push notifications |
| Resend / Twilio | Email / SMS |
| MSG91 | SMS OTP fallback (`MSG91_AUTH_KEY/SENDER_ID/TEMPLATE_ID` in env; `backend/src/lib/msg91.ts`) |
| Anthropic Claude | AI quiz generation in workshops + live call summary generation (`claude-haiku-4-5`, requires `ANTHROPIC_API_KEY`) |
| pdfkit | Server-side PDF generation |
| Sentry | Error tracking |
| Better Stack | Log aggregation |

## Environment Setup

Copy and fill both env files before starting:
- `backend/.env.example` → `backend/.env` (required: `DATABASE_URL`, `DIRECT_URL`, Supabase keys, Clerk keys, `CLOUDFLARE_R2_*`, `JWT_ACCESS_SECRET`)
- `admin-panel/.env.example` → `admin-panel/.env.local`

Optional vars (plugins skip gracefully if absent): `UPSTASH_REDIS_*`, `BUNNY_STREAM_*`, `LIVEKIT_*`, `FIREBASE_*`, `RESEND_API_KEY`, `TWILIO_*`, `SENTRY_DSN`, `ANTHROPIC_API_KEY` (required only for AI quiz generation in workshops).

## Initial Super Admin Seed

`npx prisma db seed` (from `backend/`). Idempotent — updates Clerk user password on re-run.
- Credentials are never stored in the repo (it is public). Run with `SEED_ADMIN_USERNAME`, `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` set; it exits without them.

## Deployment

Two separate Cloud Run services per app (backend and user-web), two separate branches:

| Branch | Backend service | User-web service | Notes |
|---|---|---|---|
| `main` | `tbt-backend-staging` | `tbt-user-web-staging` | Staging; auto-deploy on push when the respective `tbt-admin/backend/**` / `tbt-user-web/**` paths change |
| `production` | `tbt-backend` | `tbt-user-web` (`--min-instances=1`) | Production; auto-deploy on push to `production` |

- **Admin Frontend → Google Cloud Run** (`tbt-admin` service, `asia-south1`; URL `https://tbt-admin-464464507912.asia-south1.run.app`). Deployed by the `deploy-admin-production` CI job on every push to `main`. Dockerfile in `tbt-admin/admin-panel/Dockerfile`; `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is baked in at build time via `--set-build-env-vars` from GCP Secret Manager (`prod-CLERK_PUBLISHABLE_KEY`). Vercel was the previous host; the project still exists but is no longer the primary host.
- **User Web → Google Cloud Run** (primary; custom domain `https://app.tamilbusinesstribe.com`). Built via `tbt-user-web/Dockerfile` (multi-stage Node 24 Alpine, Next.js `output: "standalone"`). CI also deploys to Vercel after each Cloud Run deploy (both staging and production), keeping the Vercel URL in sync as a mirror. CI jobs: `build-user-web` (typecheck + path-filter gate) → `deploy-user-web-staging` / `deploy-user-web-production` in `.github/workflows/ci-cd.yml`.
- **To promote staging → production:** `git push origin main:production`, or one click: Actions → **Deploy to production (one click)** → Run workflow → type `deploy` (`.github/workflows/deploy-production.yml` fast-forwards `production` to `main`, then starts CI/CD on `production`; it refuses if `production` has commits not on `main`).
- **One-click redeploy of a branch:** Actions → **CI/CD** → Run workflow → pick `main` (staging) or `production`. A manual run deploys backend + user-web regardless of which paths changed; build/typecheck/test gates still run first.
- **`prisma db push`** runs against `PROD_DATABASE_URL` in **both** CI jobs (staging and production) — so the production DB schema always tracks `main` even before a production backend deploy.
- CORS: `USER_WEB_URL` + `ADMIN_WEB_URL` + `CORS_EXTRA_ORIGINS` (comma-separated). Adding a new domain → add to `CORS_EXTRA_ORIGINS` in ci-cd.yml `--set-env-vars`.

**Recommended one-time setup for faster JWT verification:** Add `CLERK_JWT_PUBLIC_KEY` to GCP Secret Manager (`prod-CLERK_JWT_PUBLIC_KEY`) and include it in `--set-secrets` in ci-cd.yml. Without it, Clerk SDK fetches JWKS from the internet on first startup (cached after that, so it's a cold-start cost only). With it, all JWT verification is local crypto.

## PRD Implementation Status

### Admin PRD (`EiFlix_Admin_PRD.md`, repo root) — All 18 sections ✅ Complete + Security Logs + Course Platform
See `tbt-admin/PROJECT_STATUS.md` for section-by-section detail.
See `tbt-admin/ARCHITECTURE.md` for full directory/route/hook/DB map.

### User Web PRD (`EiFlix_PRD.md` / `EiFlix_PRD_Dynamic.md`, repo root) — All sections ✅ Complete
Sections 1–12 implemented in `tbt-user-web/`. Includes: marketing landing, platform dashboard, TBT (content catalog), workshops (detail + flow + Q&A + assignments + live calls), products, resources, notifications, messages, profile, full-screen + embedded video player.

### Course Platform (`TBT_Course_Platform_Spec.md`) — ✅ Complete (2026-06-24)
VOD course platform with pricing/access control, XP gamification, episode quizzes, DRM, badges, certificates, upsell/cross-sell, leaderboards, and analytics. See `TBT_Course_Platform_Spec.md` for the full spec.

### Batch Program Improvements (`TASK_FEATURE_SPEC.md`) — ✅ Complete (2026-06-30)
All 25 items implemented: attendance marking, break requests (admin approve/reject), per-day categories, calendar view, bulk approve, task proofs, configurable XP per batch (`xp_per_day`), extended days per member, UI-string driven labels, and socket notifications.

### Self-Onboarding KYC Wizard (`SELF_ONBOARDING_SPECKIT.md`) — 🔄 In Progress (started 2026-08-18)
Backend `onboarding` and `onboarding-meetings` modules merged. Frontend wizard (user-web `/onboarding/`, Flutter `onboarding_screen.dart`) and admin review UI (members page extensions) are under active implementation. Check `tbt_app/ONBOARDING_SPECKIT.md` for Flutter sprint status. `WEB_MOBILE_PARITY_2026-07-14.md` at repo root documents the overall web ↔ mobile feature gap baseline.

### Additional Verticals Shipped (2026-Q3)
- **Ebooks** — full library with series, authors, publisher metadata, ratings + moderation, reviews, reading streak, per-batch access, per-book analytics, CSV import, pin scheduling, share/public preview, highlights + notes
- **Podcasts** — home, series, player with persistent mini-player at platform layout level
- **Community feed** — feed, composer, comments, follow (ported to user-web from mobile)
- **Support/Helpdesk** — tickets, chat, feedback (`/support`)
- **Chat Groups (WhatsApp parity Phase 5)** — voice notes, forward, pin, star, mute, DM media, reply-jump, @mentions, presence, in-group search, FCM push, read receipts, media, replies. Web + Flutter parity.
- **Activity log unification** — all member points now flow through `tbt_activity_log` ledger
- **Advertisement campaign system** — admin CRUD + analytics (`/api/ads/admin/*`); client eligibility + tracking (`/api/ads/*`, optional-auth). Web + mobile clients. Campaigns broadcast `ads:campaign_invalidated` on pause/archive/delete.
- **Presence tracking** — `last_seen_at` persisted to DB on disconnect; bulk cold-start restore on server boot. Emits global `presence:update` events.
- **Helpdesk improvements** — priority field, preferred contact, member replies in ticket chat, multi-attachment support.
- **No auto-logout** — sessions persist until manual sign-out on web and mobile
- **Batch reports** — weekly/monthly WhatsApp progress reports for batch members. Backend: pure logic in `backend/src/lib/batchReportLogic.ts` (28 unit tests); orchestration in `batchReports.ts`; BullMQ cron queue `tbt-batch-reports` (weekly Sun 21:30 IST = `0 16 * * 0` UTC; monthly fires daily at `30 15 * * *` UTC and no-ops on non-last days). Admin Clerk routes: `GET /api/batches/reports/history`, `GET /api/batches/reports/preview`, `POST /api/batches/reports/send-test`. Admin hooks in `useTbt.ts`: `useReportDeliveryHistory`, `usePreviewBatchReport`, `useSendTestBatchReport`. Admin page: `admin-panel/app/batch-reports/`. Optional env vars: `WABA_WEEKLY_REPORT_TEMPLATE_NAME`, `WABA_MONTHLY_REPORT_TEMPLATE_NAME` (both optional; falls back to plain-text WhatsApp message). `WhatsappMessage` Prisma model gained four startup-ALTER columns: `reportType`, `reportPeriod`, `providerMessageId`, `failureReason`.
- **Mentorship gamification (MG-01–MG-05)** — plan entitlement system (`/api/support-entitlements`, admin page `/settings/entitlements`), program-wide lifeline ledger (`member_batch_settings.lifelines_total/used`, `POST /api/user-batch/lifeline/use`), multi-stage process tasks (`task_processes` table, `/api/batches/:id/processes`), early completion bonus XP (`site_configs.early_completion_bonus_xp`), buy extra support credits (`/api/credits`, admin page `/credits`, user profile "Your Mentorship Benefits" section). See `MENTORSHIP_GAMIFICATION_SPECKIT.md`.
- **Course modules (Product / Service / Coach)** — course-level categorisation replacing the earlier episode-level module tagging; `/courses` catalog tabs filter by module, only showing tabs with ≥1 published course. See `COURSE_MODULES_SPECKIT.md`.
- **User-web moved from Vercel to Google Cloud Run (2026-09-10)** — see Deployment section.
- **Video feedback** — post-episode rating/yes-no questions module (`/api/video-feedback`). See Video Feedback section above.
- **Weekly course reports** — sibling to Batch reports, but for the VOD Course Platform (`CourseEnrollment`/`CourseEpisode`, not the Batch day-task program) and two-directional: admin → member weekly progress report AND member → admin weekly feedback, both over WhatsApp, continuing every week until `CourseEnrollment.completedAt` is set. New Prisma models `CourseWeeklyReport` / `CourseWeeklyFeedback` (`@@unique([memberId, courseId, weekNumber])`, WhatsApp delivery status stored inline). Backend: pure logic in `backend/src/lib/courseReportLogic.ts` (unit-tested); orchestration in `courseReports.ts` (`generateMemberCourseReport`, `deliverMemberCourseReport` — same function used by both the cron and the admin manual-send endpoint, `runWeeklyCourseReports`, `deliverMemberFeedbackToAdmin`); BullMQ cron queue `tbt-course-reports` (weekly Sun 20:30 IST = `0 15 * * 0` UTC, offset from `tbt-batch-reports` to avoid contention); HTTP fallback `POST /api/cron/weekly-course-report`. Module `backend/src/modules/course-reports/` follows the Helpdesk two-subscope pattern: `/api/course-reports/admin/*` (Clerk) for admin list/filter/send/remarks/feedback-status, `/api/course-reports/*` (JWT cookie, `req.memberId`-scoped) for the member's own current report, report history, feedback submission (upsert by member+course+week), and feedback history. Admin page: `admin-panel/app/course-weekly-reports/` (Reports + Feedback tabs). Admin hooks in `useTbt.ts`: `useListCourseWeeklyReports`, `useCreateOrSendCourseReport`, `useUpdateCourseReportRemarks`, `useListCourseWeeklyFeedback`, `useUpdateCourseFeedbackStatus`. User-web: `tbt-user-web/lib/hooks/useCourseReports.ts` + `lib/api/services/courseReports.service.ts`, surfaced at `/learning/[courseId]/weekly` (linked from the course detail page). Optional env var: `ADMIN_WHATSAPP_NUMBER` (member → admin feedback WhatsApp destination; if unset, feedback still saves + raises an in-app `admin_notifications`/`admin:course_weekly_feedback` socket alert, just isn't WhatsApp'd). Socket event `admin:course_weekly_feedback` added to the `'admin'` room table below; `resolveNotificationRoute` routes it to `/course-weekly-reports?tab=feedback&open=<id>`.

  **Per-episode feedback (1–10 rating + free-text)** — a parallel feedback track on the same `course-reports` module but scoped to individual episodes rather than weekly course-level feedback. Member routes: `POST /api/course-reports/episode-feedback` (upsert by member+episode), `GET /api/course-reports/episode-feedback/mine`. Admin routes: `GET/PATCH /api/course-reports/admin/episode-feedback[/:id]/status` (status: `new|reviewed`). Admin hooks: `useListCourseEpisodeFeedback`, `useUpdateCourseEpisodeFeedbackStatus` in `useTbt.ts`. User-web hooks: `useMyEpisodeFeedback(episodeId)`, `useSubmitEpisodeFeedback()` in `lib/hooks/useCourseReports.ts`. Socket event: `admin:course_episode_feedback` → `'admin'` room. Admin page: `admin-panel/app/course-weekly-reports/` — new "Video Feedback" tab (alongside Reports and Feedback). `resolveNotificationRoute` maps `course_episode_feedback` → `/course-weekly-reports?tab=video-feedback&open=<id>`.
- **Razorpay payment integration** — Course purchase (`POST /api/user/courses/:id/razorpay/create-order` + verify) and TBT Coin purchase (`POST /api/user/coins/razorpay/create-order` + verify). Unauthenticated webhook at `POST /api/user/courses/razorpay/webhook` (raw body required for HMAC). See pitfall #45.
- **Server-side episode timer + per-episode lifelines** — `lesson_timer_sessions` table enforces timers server-side via heartbeat API; `episode_lifeline_state` table tracks per-episode free/paid lifelines (configured by `site_configs.free_lifelines_per_session`). See pitfalls #43, #44.
- **Streak points** — `course_episodes.streak_points` column; awarded async on completion; member totals at `GET /api/user/streak-points`. See pitfall #46.
- **Psychometric Assessment** — member-facing quiz at `/api/user/psychometric` (`GET /questions`, `POST /submit`, `GET /result`). Five default questions seeded at startup. Raw SQL tables: `psychometric_questions`, `psychometric_responses`.
- **Mentorship Profile (stats/revenue/social)** — member-facing at `/api/user/mentorship/*` (`GET/POST /stats`, `GET/PUT /revenue`, `GET/PUT /social`). Tracks member's own business stats and social metrics; distinct from admin-facing MG mentorship gamification.
- **Legal Pages** — T&C and Privacy Policy via `GET /api/pub/legal/:slug` (unauthenticated). Backed by `legal_pages` raw SQL table (slug PK). Default rows seeded at startup.
- **AI Content Buddy (member-facing)** — member AI chat (text/voice/image) at `/api/user/ai/*`. Rate-limited 30/day + 10/min per member. Raw SQL tables: `ai_conversations`, `ai_messages`, `saved_ai_content`, `ai_usage_counters`. Distinct from admin-only AI generation (`/api/ai`).
- **Extended member profile** — multiple new raw SQL columns on `members` table: `business_type`, `role`, `team_size`, `registered_office`, `target_network_description` (Business tab); `has_website`, `weekly_website_orders`, skill ratings (`skill_business_foundation`, `skill_content`, `skill_funnels`, `skill_ads`, `skill_sales`, `skill_overall_marketing`), `weekly_learning_hours`; `business_started_from`, `instagram_stats`, `facebook_stats`, `website_url`, `revenue_goal_after_tbt`; `watched_video_steps JSONB DEFAULT '[]'` (onboarding video tracking).
- **Master data** — `cities`, `states`, `business_types` raw SQL tables for admin-managed autocomplete data. Members store values as plain strings (no FK referential integrity). Admin-managed via `/api/masters`; used in member profile editing.
- **Support-call slot booking** — expert call booking for all 6 support categories (Sales/Tech/Content/Marketing/Mentor 1-On-1/Group Q&A). 1:1 calls use `category='one_to_one'` + `capacity=1` (backend enforced). New raw SQL tables `support_call_sessions` + `support_call_bookings`. Member routes: `GET/POST/cancel/join` at `/api/user/support-calls`; admin/mentor routes extend `/api/support-entitlements/sessions` (CRUD, cancel-session, bookings, mark attended/no-show). Admin page: `admin-panel/app/support-calls/` — includes call-type filter (All / 1:1 only / Group only) and "1:1" badge on session cards. User-web: `SupportCallPanel` modal/sheet on all 6 `SupportCallTile` buttons. Pure quota+booking rules in `backend/src/lib/supportCallLogic.ts` (Vitest-tested; includes `one_to_one rules` test suite). Booking is concurrency-safe (transaction + advisory lock + unique index). Meeting URL only returned inside the join window. Marking attended/no-show inserts a `support_usage` row (consuming the call). On booking, emits `admin:support_call_booked` socket event + `createAdminNotification` so the admin bell lights up. `resolveNotificationRoute` maps `support_call_booked` → `/support-calls`. Implemented 2026-10-15 — see `SUPPORT_CALLS_SPECKIT.md` and `SUPPORT_CALLS_ONE_TO_ONE_SPECKIT.md`.
- **Admin-configurable Weekly Activity Graph** — per-program visual timeline showing member progress against admin-defined weeks and milestones. Backend: `weekly-graph` module at `/api/weekly-graph/admin` (Clerk). New raw SQL tables: `graph_weeks` (X-axis labels + day ranges), `graph_milestones` (Y-axis labels), `member_graph_milestone_records` (admin-recorded member progress). Optional raw SQL FK columns on `tasks`: `graph_week_id`, `graph_milestone_id`. Graph config and rendering logic: `backend/src/lib/weeklyGraphConfig.ts`, `weeklyGraphLogic.ts`, `weeklyGraphConfigData.ts`. Admin page: `admin-panel/app/weekly-graph/` (initialize, manage weeks/milestones/activities, record member milestones). Member-facing: graph on `/batch-program` and the mentorship dashboard reads live config from `GET /api/user-batch` (includes `weeklyGraphConfig` in batch response). Hooks in `useTbt.ts` (~102 new exports). Committed 2026-10-17.
  **Revenue milestones (2026-10-23):**
  - **Threshold.** `graph_milestones.threshold_amount` (NUMERIC, startup DDL) holds a revenue milestone's admin-set threshold. It is never hardcoded: the built-in defaults have none.
  - **When reached.** A revenue milestone is reached when the member's **cumulative self-reported revenue** reaches the threshold, or when an admin/mentor records it. The revenue is `member_revenue_reports.revenue_generated`, the same figure "Your Revenue Stats" shows. Tasks never reach a revenue milestone.
  - **Placement.** Revenue is placed on the program-day axis by IST calendar date in `lib/weeklyGraphRevenue.ts`: each ISO week counts from its Monday.
  - **X axis.** It is **exactly** the configured weeks. No week is auto-generated past them.
  - **Member graph.** `GET /api/user-batch/weekly-graph` adds per-activity `milestoneId/milestoneLabel/level`, `weeks[].revenue/cumulativeRevenue`, `config.milestones[].threshold/reachedBy/reachedWeek`, and `revenue.totalToDate`. The graph draws one clickable, keyboard-accessible marker per activity.
  **Milestone Map (admin Tasks → Milestone Map tab):** `GET /api/weekly-graph/admin/programs/:programId/milestone-map?batchId=` — one row per active member, one column per active graph milestone, built from `loadMemberWeeklyGraph` so it always matches the member's own graph; level = highest milestone reached (pure logic `lib/milestoneMap.ts`). `PUT …/milestones/count { count }` (Admin/Super Admin, 1–20) sets how many milestones a program maps — lowers by disabling trailing milestones, raises by re-enabling then adding "Milestone k"; never deletes. The Tasks tab's filters/group-by are client-side (`app/tasks/taskPivot.ts`). Each cell has a status `completed | in_progress | not_started`, set from a dropdown via `PUT /api/weekly-graph/admin/members/:memberId/milestones/:milestoneId/status { status }` (Admin/Super Admin/Mentor): Completed writes a `member_graph_milestone_records` row (week NULL, so the member's graph shows it), In progress a row in raw-SQL `member_milestone_progress` (PK member+milestone), Not started removes both. A milestone reached by an approved task or reported revenue stays Completed (409) — rules in `planCellStatus`.
- **Voice Broadcasts (Support → Voice Broadcasts, `/support-calls/voice-broadcasts`)** — admin uploads an MP3/WAV recording (≤5 min, R2 via presigned URL), picks a batch and an IST time (9 AM–9 PM, ≥5 min ahead); at that time the call **rings inside the web and mobile app** of every active member of the batch who has it open (60 s ringtone + Answer/Decline); answering plays the recording and the call ends with it. No phone call and no push: a member without the app open is recorded as `not_open`.
  - **Channel:** `activeVoiceChannel()` in `lib/voiceBroadcastLogic.ts` is `'in_app'`. The Twilio path (`'phone'`: `voiceBroadcastDispatch.ts`, `voiceBroadcastData.ts`, `voiceCallProvider.ts`) is kept but unused; `voice_broadcasts.channel` keeps the two apart.
  - **Start:** only the `voice_broadcasts` scheduled job (every minute, production-only, off until switched on at `/scheduled-jobs`) starts calls, in `lib/inAppVoiceCalls.ts`: broadcast + call rows are claimed in one SQL statement. More than 60 min late → `missed`.
  - **Delivery:** the `voice_broadcast_calls` row is the truth. Socket `voice_call:changed` → `user:{memberId}` (no payload) is only a hint, since it may not cross Cloud Run instances; apps poll `GET /api/user/voice-calls/incoming` at the returned `checkInSeconds`, which is timed to the member's next broadcast. `IDLE_CHECK_SECONDS` must stay below `MIN_LEAD_MINUTES`.
  - **Member API** `/api/user/voice-calls` (`modules/voice-broadcasts/memberRoutes.ts`): `incoming`, `:id/ringing|answer|decline|end`; 409 = no longer ringing (first device to answer wins).
  - **Clients (keep in step):** web `components/features/voice-calls/IncomingVoiceCall.tsx` (mounted in the three platform/player layouts), Flutter `lib/features/voice_calls/` (`VoiceCallHost` above the router).
  - Admin API `/api/voice-broadcasts` (Admin/Super Admin). SQL tests: `inAppVoiceCalls.pg.test.ts` (opt-in, `VOICE_CALL_PG_TEST_URL`).
- **Mentorship demo mode** — server-side demo for a single configured member (identified in `MentorshipDemoRequest`). Demo requests return controlled data (consistent streaks, tier access, weekly graph) without writing to the DB. Logic in `backend/src/lib/mentorshipDemoRequest.ts`; handler tests in `src/modules/user/mentorshipDemo.handlers.test.ts`.
