import { FastifyInstance, FastifyPluginOptions } from 'fastify';
import fp from 'fastify-plugin';
import { PrismaClient } from '@prisma/client';
import { isRetryableOperation, withDbRetry } from '../lib/dbResilience.js';
import { env } from '../config/env.js';
import { AI_CREDITS_DDL } from '../lib/aiCredits.js';
import { MEMBER_OVERVIEW_DDL } from '../lib/memberOverviewDdl.js';
import { PLANNER_DDL } from '../lib/plannerLogic.js';
import { buildFreeForApprovedSeedSql, grantFreeCoursesToApprovedMembers } from '../lib/approvedMemberCourses.js';

// lifeline_razorpay_orders — DDL for Extra Lifeline Razorpay orders (raw SQL, no Prisma model).
//
// Kept literally in THIS file on purpose: the CI schema guard
// (scripts/schema-guard.ts → schemaGuardLogic.extractStartupManagedObjects)
// only reads src/plugins/prisma.ts to learn which raw-SQL objects startup owns.
// Defined anywhere else, the guard would treat this table as an orphan and
// block the deploy.
//
// Run idempotently at startup (below), and by the real-Postgres
// integration test (lifelineCredit.pg.test.ts) so both use the same schema.
//
//   status: 'created' → 'paid' (credited once; payment_id UNIQUE)
//           'created' → 'expired' (reconciliation: unpaid for 7 days; a late
//                                 captured payment can still credit it)
//   last_checked_at: reconciliation lease/backoff — a run claims an order by
//                    setting it, so overlapping runs never check the same order.
export const LIFELINE_ORDERS_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS lifeline_razorpay_orders (
    order_id     TEXT PRIMARY KEY,
    member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    batch_id     UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    amount_paise INT NOT NULL,
    currency     VARCHAR(10) NOT NULL DEFAULT 'INR',
    status       VARCHAR(20) NOT NULL DEFAULT 'created',
    payment_id   TEXT UNIQUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at      TIMESTAMPTZ
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lifeline_rzp_orders_member ON lifeline_razorpay_orders(member_id)`,
  `ALTER TABLE lifeline_razorpay_orders ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_lifeline_rzp_orders_unpaid ON lifeline_razorpay_orders(created_at) WHERE status = 'created'`,
];

// Scheduled jobs (jobs/scheduledJobRunner.ts): on/off per job (no row = off), one
// row per run, and one row per message a job must send only once. Also run by
// scheduledJobRunner.pg.test.ts.
export const SCHEDULED_JOBS_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS scheduled_job_settings (
    job_key    VARCHAR(60) PRIMARY KEY,
    enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    enabled_at TIMESTAMPTZ,
    updated_by UUID REFERENCES admins(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS scheduled_job_runs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_key      VARCHAR(60) NOT NULL,
    slot_key     VARCHAR(40) NOT NULL,
    status       VARCHAR(20) NOT NULL DEFAULT 'running',
    started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at  TIMESTAMPTZ,
    summary      JSONB,
    error        TEXT,
    UNIQUE (job_key, slot_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_scheduled_job_runs_recent ON scheduled_job_runs (job_key, started_at DESC)`,
  `CREATE TABLE IF NOT EXISTS scheduled_message_sends (
    job_key    VARCHAR(60) NOT NULL,
    dedupe_key TEXT NOT NULL,
    sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (job_key, dedupe_key)
  )`,
];

// Trym → ZRM course unlock (modules/pub/trymZrm.ts, lib/trymZrm.ts): every payment
// notice Trym sends, unique per transaction (dedupe_key), and the Trym contact id
// remembered on the member. status: 'granted' | 'pending' (no member yet) |
// 'held_product' (not the ZRM product — stored, never unlocked).
export const TRYM_ZRM_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS trym_zrm_payments (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dedupe_key     TEXT NOT NULL UNIQUE,
    transaction_id TEXT,
    order_id       TEXT,
    contact_id     TEXT,
    first_name     TEXT,
    last_name      TEXT,
    email          TEXT,
    phone_raw      TEXT,
    phone_e164     TEXT,
    product_name   TEXT,
    product_ok     BOOLEAN NOT NULL,
    amount_raw     TEXT,
    amount         NUMERIC(12,2),
    currency       VARCHAR(10),
    paid_at_raw    TEXT,
    paid_at        TIMESTAMPTZ NOT NULL,
    needs_review   BOOLEAN NOT NULL DEFAULT FALSE,
    warnings       JSONB NOT NULL DEFAULT '[]'::jsonb,
    raw            JSONB NOT NULL,
    status         VARCHAR(20) NOT NULL,
    member_id      UUID REFERENCES members(id) ON DELETE SET NULL,
    granted_at     TIMESTAMPTZ,
    received_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trym_zrm_pending_email ON trym_zrm_payments (email) WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS idx_trym_zrm_pending_phone ON trym_zrm_payments (phone_e164) WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS idx_trym_zrm_pending_contact ON trym_zrm_payments (contact_id) WHERE status = 'pending'`,
  `ALTER TABLE members ADD COLUMN IF NOT EXISTS trym_contact_id TEXT`,
  // Admin actions (Trym payments tab on /zrm-workshop).
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES admins(id) ON DELETE SET NULL`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS granted_by UUID REFERENCES admins(id) ON DELETE SET NULL`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS admin_note TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_trym_zrm_paid_at ON trym_zrm_payments (paid_at DESC)`,
  // Refused webhook calls: reason + time + caller, never the secret or body.
  `CREATE TABLE IF NOT EXISTS trym_webhook_rejections (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reason      VARCHAR(40) NOT NULL,
    detail      TEXT,
    ip          TEXT,
    user_agent  TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trym_webhook_rejections_at ON trym_webhook_rejections (received_at DESC)`,
  // Trym tab improvements: where a payment came from, other ids, undo, alerts, history, settings.
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'webhook'`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS alt_ids TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS blocked_member_ids UUID[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS ageing_alerted_at TIMESTAMPTZ`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS unlock_notified_at TIMESTAMPTZ`,
  `ALTER TABLE trym_zrm_payments ADD COLUMN IF NOT EXISTS signup_notified_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_trym_zrm_alt_ids ON trym_zrm_payments USING GIN (alt_ids)`,
  `CREATE TABLE IF NOT EXISTS trym_payment_events (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES trym_zrm_payments(id) ON DELETE CASCADE,
    at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    kind       VARCHAR(30) NOT NULL,
    admin_id   UUID REFERENCES admins(id) ON DELETE SET NULL,
    detail     JSONB NOT NULL DEFAULT '{}'::jsonb
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trym_payment_events_payment ON trym_payment_events (payment_id, at)`,
  `ALTER TABLE zrm_settings ADD COLUMN IF NOT EXISTS trym_expected_amount NUMERIC(12,2)`,
  `ALTER TABLE zrm_settings ADD COLUMN IF NOT EXISTS trym_whatsapp_enabled BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE zrm_settings ADD COLUMN IF NOT EXISTS trym_check_last_at TIMESTAMPTZ`,
  `ALTER TABLE zrm_settings ADD COLUMN IF NOT EXISTS trym_check_last_result JSONB`,
  // Trym sent the word "null" for empty fields before cleanValue caught it.
  `UPDATE trym_zrm_payments SET order_id = NULL WHERE LOWER(order_id) IN ('null', 'undefined')`,
  `UPDATE trym_zrm_payments SET transaction_id = NULL WHERE LOWER(transaction_id) IN ('null', 'undefined')`,
  `UPDATE trym_zrm_payments SET contact_id = NULL WHERE LOWER(contact_id) IN ('null', 'undefined')`,
];

// ZRM workshop on /home (modules/home/zrm.controller.ts, lib/zrmLogic.ts):
// runs of 3 days, bonus videos, and each /home person's answers and attendance
// (keyed by the /home sign-in phone). Also run by zrm.pg.test.ts.
export const ZRM_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS zrm_runs (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title      TEXT NOT NULL,
    subtitle   TEXT,
    is_live    BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_zrm_runs_live ON zrm_runs ((true)) WHERE is_live`,
  `CREATE TABLE IF NOT EXISTS zrm_days (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id              UUID NOT NULL REFERENCES zrm_runs(id) ON DELETE CASCADE,
    day_number          INT NOT NULL CHECK (day_number BETWEEN 1 AND 3),
    title               TEXT NOT NULL,
    description         TEXT,
    starts_at           TIMESTAMPTZ NOT NULL,
    ends_at             TIMESTAMPTZ NOT NULL,
    zoom_join_url       TEXT,
    zoom_recording_url  TEXT,
    recording_bunny_id  TEXT,
    recording_embed_url TEXT,
    UNIQUE (run_id, day_number)
  )`,
  `CREATE TABLE IF NOT EXISTS zrm_bonus_videos (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    day_id         UUID NOT NULL REFERENCES zrm_days(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    bunny_video_id TEXT,
    embed_url      TEXT NOT NULL,
    thumbnail_url  TEXT,
    sort_order     INT NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_zrm_bonus_day ON zrm_bonus_videos(day_id, sort_order)`,
  // 3-day completion bonus: ZRM-wide (every run), shown once a person attended all 3 days.
  `CREATE TABLE IF NOT EXISTS zrm_completion_bonus_videos (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title          TEXT NOT NULL,
    bunny_video_id TEXT,
    embed_url      TEXT NOT NULL,
    thumbnail_url  TEXT,
    sort_order     INT NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // The day's task list: [{ title, detail }], shown to people who attended (no submission).
  `ALTER TABLE zrm_days ADD COLUMN IF NOT EXISTS tasks JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `CREATE TABLE IF NOT EXISTS zrm_progress (
    phone_e164           VARCHAR(20) NOT NULL,
    day_id               UUID NOT NULL REFERENCES zrm_days(id) ON DELETE CASCADE,
    answer               VARCHAR(3) CHECK (answer IN ('yes', 'no')),
    answered_at          TIMESTAMPTZ,
    completed_at         TIMESTAMPTZ,
    verified             BOOLEAN NOT NULL DEFAULT false,
    verified_at          TIMESTAMPTZ,
    verified_by_admin_id UUID,
    PRIMARY KEY (phone_e164, day_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_zrm_progress_day ON zrm_progress(day_id)`,
  // No longer used (the /home hero image was removed in #263). Kept so the
  // production schema guard sees the table as startup-managed and never drops it.
  `CREATE TABLE IF NOT EXISTS zrm_settings (
    id             INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    hero_image_url TEXT,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // The paid course that sells the workshop (₹499 "Zero Rupee Marketing"). Its
  // /courses/:id page shows the workshop; buying it unlocks the days.
  `ALTER TABLE zrm_settings ADD COLUMN IF NOT EXISTS course_id UUID`,
  // 'home' = account created by the /home sign-in: Courses and Community only
  // until it becomes a platform member (lib/homeMember.ts isCourseOnlyMember).
  `ALTER TABLE members ADD COLUMN IF NOT EXISTS signup_source VARCHAR(20)`,
  // Tasks a person ticked off, by task title (titles are unique enough within a
  // day and survive the admin reordering the list).
  `CREATE TABLE IF NOT EXISTS zrm_task_done (
    phone_e164 VARCHAR(20) NOT NULL,
    day_id     UUID NOT NULL REFERENCES zrm_days(id) ON DELETE CASCADE,
    task_title TEXT NOT NULL,
    done_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (phone_e164, day_id, task_title)
  )`,
  // The "Get ready for Day 1" ticks, kept with the person instead of one browser.
  `CREATE TABLE IF NOT EXISTS zrm_prep (
    phone_e164 VARCHAR(20) PRIMARY KEY,
    items      JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // The page before paying: a short preview video and real member quotes.
  `ALTER TABLE zrm_settings ADD COLUMN IF NOT EXISTS preview_video_url TEXT`,
  `ALTER TABLE zrm_settings ADD COLUMN IF NOT EXISTS testimonials JSONB NOT NULL DEFAULT '[]'::jsonb`,
];

// WhatsApp copies of a group's scheduled messages (jobs/whatsappGroupCopy.ts).
// A group can also send each scheduled message to every member on WhatsApp, as
// a template made from the message (one per wording), with the member's name as
// the only variable. Also run by whatsappGroupCopy.pg.test.ts.
export const WHATSAPP_GROUP_COPY_DDL: readonly string[] = [
  `ALTER TABLE chat_groups ADD COLUMN IF NOT EXISTS whatsapp_copy BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS whatsapp_group_templates (
    schedule_id   UUID PRIMARY KEY,
    template_name TEXT NOT NULL,
    status        VARCHAR(12) NOT NULL,
    reason        TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    checked_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS whatsapp_group_sends (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    schedule_id   UUID NOT NULL,
    group_id      UUID NOT NULL,
    run_date      DATE NOT NULL,
    member_id     UUID NOT NULL,
    phone         TEXT NOT NULL,
    first_name    TEXT,
    status        VARCHAR(10) NOT NULL DEFAULT 'queued',
    template_name TEXT,
    message_id    TEXT,
    error         TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    sent_at       TIMESTAMPTZ,
    UNIQUE (schedule_id, run_date, member_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wa_group_sends_queued ON whatsapp_group_sends(created_at) WHERE status = 'queued'`,
  `CREATE INDEX IF NOT EXISTS idx_wa_group_sends_schedule ON whatsapp_group_sends(schedule_id, run_date DESC)`,
  // What WhatsApp reports after zacx accepted a send: queued | sent | delivered | read | failed.
  `ALTER TABLE whatsapp_group_sends ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(12)`,
  `ALTER TABLE whatsapp_group_sends ADD COLUMN IF NOT EXISTS delivery_checked_at TIMESTAMPTZ`,
  // WhatsApp's category for the template (it may move a UTILITY one to MARKETING).
  `ALTER TABLE whatsapp_group_templates ADD COLUMN IF NOT EXISTS category VARCHAR(20)`,
];

// Group-chat polls (lib/chatPollLogic.ts). The poll itself is on its message;
// one row per option a member chose. Also run by chatPolls.pg.test.ts.
export const CHAT_POLL_DDL: readonly string[] = [
  `ALTER TABLE chat_group_messages ADD COLUMN IF NOT EXISTS poll JSONB`,
  `CREATE TABLE IF NOT EXISTS chat_group_poll_votes (
    message_id UUID NOT NULL REFERENCES chat_group_messages(id) ON DELETE CASCADE,
    member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    option_id  TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, member_id, option_id)
  )`,
];

// Voice Broadcasts (lib/voiceBroadcastLogic.ts): a recorded message called to
// every active member of a batch at a scheduled time. One row per broadcast,
// one per member called (a snapshot taken when the broadcast starts).
export const VOICE_BROADCAST_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS voice_broadcasts (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title         VARCHAR(150) NOT NULL,
    batch_id      UUID REFERENCES batches(id) ON DELETE SET NULL,
    audio_url     TEXT NOT NULL,
    audio_name    TEXT,
    audio_seconds INT NOT NULL,
    scheduled_at  TIMESTAMPTZ NOT NULL,
    status        VARCHAR(20) NOT NULL DEFAULT 'scheduled',
    created_by    UUID REFERENCES admins(id) ON DELETE SET NULL,
    cancelled_by  UUID REFERENCES admins(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at    TIMESTAMPTZ,
    finished_at   TIMESTAMPTZ,
    cancelled_at  TIMESTAMPTZ,
    last_error    TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_voice_broadcasts_due ON voice_broadcasts (status, scheduled_at)`,
  `CREATE TABLE IF NOT EXISTS voice_broadcast_calls (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    broadcast_id     UUID NOT NULL REFERENCES voice_broadcasts(id) ON DELETE CASCADE,
    member_id        UUID REFERENCES members(id) ON DELETE SET NULL,
    member_name      TEXT,
    phone            VARCHAR(20) NOT NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'queued',
    provider_call_id VARCHAR(64),
    duration_seconds INT,
    error            TEXT,
    placed_at        TIMESTAMPTZ,
    ended_at         TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (broadcast_id, phone)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_voice_broadcast_calls_status ON voice_broadcast_calls (status, broadcast_id)`,
  // In-app calls (lib/inAppVoiceCalls.ts): they have no phone number.
  `ALTER TABLE voice_broadcasts ADD COLUMN IF NOT EXISTS channel VARCHAR(10) NOT NULL DEFAULT 'in_app'`,
  `ALTER TABLE voice_broadcast_calls ALTER COLUMN phone DROP NOT NULL`,
  `ALTER TABLE voice_broadcast_calls ADD COLUMN IF NOT EXISTS rang_at TIMESTAMPTZ`,
  `ALTER TABLE voice_broadcast_calls ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_voice_broadcast_calls_member ON voice_broadcast_calls (member_id, status)`,
];

// Location messages (lib/chatLocationLogic.ts). Also run by chatLocation.pg.test.ts.
export const CHAT_LOCATION_DDL: readonly string[] = [
  `ALTER TABLE chat_group_messages ADD COLUMN IF NOT EXISTS location JSONB`,
  `ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS location JSONB`,
];

function buildDatasourceUrl(raw: string): string {
  try {
    const url = new URL(raw);
    // 20 connections: Cloud SQL via Unix socket (direct, not PgBouncer).
    // Each connection is persistent. Safety ceiling: 5 instances × 20 = 100,
    // well within Cloud SQL max_connections ≈ 187 for db-custom-2-7680 (7.5 GB RAM).
    if (!url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', '20');
    if (!url.searchParams.has('pool_timeout')) url.searchParams.set('pool_timeout', '15');
    return url.toString();
  } catch {
    return raw;
  }
}


async function prismaPlugin(fastify: FastifyInstance, opts: FastifyPluginOptions) {
  // Reads (model finds/counts and SELECT-only raw queries) are retried briefly
  // when the database connection drops, e.g. during a Cloud SQL restart. Writes
  // are never retried: they may already have been applied. See lib/dbResilience.ts.
  const prisma = new PrismaClient({
    datasources: { db: { url: buildDatasourceUrl(env.DATABASE_URL) } },
  }).$extends({
    query: {
      $allOperations({ model, operation, args, query }) {
        if (!isRetryableOperation(model, operation, args)) return query(args);
        return withDbRetry(() => query(args), {
          onRetry: (err, attempt) => fastify.log.warn({ err, model, operation, attempt }, 'database read failed — retrying'),
        });
      },
    },
  }) as unknown as PrismaClient;

  try {
    await prisma.$connect();
    fastify.log.info('✅ Database connected');
    // Enum migrations must run sequentially before table changes that use them
    await prisma.$executeRawUnsafe(`ALTER TYPE "MemberStatus" ADD VALUE IF NOT EXISTS 'pending'`);
    await prisma.$executeRawUnsafe(`ALTER TYPE "CoursePaymentMethod" ADD VALUE IF NOT EXISTS 'external'`);
    await prisma.$executeRawUnsafe(`ALTER TYPE "VerificationStatus" ADD VALUE IF NOT EXISTS 'changes_requested'`);

    // Parallelize all table mutations — grouped per table so each table gets one ALTER statement
    await Promise.all([
      // courses — combine all ADD COLUMN into one statement (avoids 6 round-trips)
      // require_sequential + completion_threshold_percent added 2026-07-16 for
      // sequential-unlock feature. Default `true`/95 means every existing
      // course opts into the new behaviour automatically — historical progress
      // rows are preserved, but locked/unlocked status is recomputed live from
      // the completion history on the next lesson-list read.
      prisma.$executeRawUnsafe(`
        ALTER TABLE courses
          ADD COLUMN IF NOT EXISTS payment_link_url TEXT,
          ADD COLUMN IF NOT EXISTS access_duration_days INTEGER,
          ADD COLUMN IF NOT EXISTS max_enrollments INTEGER,
          ADD COLUMN IF NOT EXISTS upsell_course_ids TEXT[] DEFAULT '{}',
          ADD COLUMN IF NOT EXISTS cross_sell_course_ids TEXT[] DEFAULT '{}',
          ADD COLUMN IF NOT EXISTS xp_per_episode INTEGER NOT NULL DEFAULT 10,
          ADD COLUMN IF NOT EXISTS passing_score_percent INTEGER NOT NULL DEFAULT 70,
          ADD COLUMN IF NOT EXISTS require_sequential BOOLEAN NOT NULL DEFAULT true,
          ADD COLUMN IF NOT EXISTS completion_threshold_percent INTEGER NOT NULL DEFAULT 95,
          ADD COLUMN IF NOT EXISTS module VARCHAR(100),
          ADD COLUMN IF NOT EXISTS applicable_business_types TEXT[]
      `),
      // Seed course module assignments (idempotent — only sets when null)
      prisma.$executeRawUnsafe(`UPDATE courses SET module = 'Product' WHERE id IN ('010b7a95-151a-4f50-9b24-e89aa061c44d','975c4829-0071-4fdd-ab15-4852390e05e5','a09beb11-32e1-4843-97d7-486cfcd3961b') AND module IS NULL`),
      prisma.$executeRawUnsafe(`UPDATE courses SET module = 'Service' WHERE id = '507a0171-7669-4428-a27c-7ee1abbc869f' AND module IS NULL`),
      prisma.$executeRawUnsafe(`UPDATE courses SET module = 'Coach'   WHERE id = '4544919c-7c4f-477f-9841-3b7497d43bde' AND module IS NULL`),
      // course_episode_progress — interaction response for yes/no and agree/disagree lessons
      prisma.$executeRawUnsafe(`ALTER TABLE course_episode_progress ADD COLUMN IF NOT EXISTS interaction_response TEXT`),
      // course_episodes
      prisma.$executeRawUnsafe(`
        ALTER TABLE course_episodes
          ADD COLUMN IF NOT EXISTS quiz_data JSONB,
          ADD COLUMN IF NOT EXISTS quiz_unlock_percent INTEGER NOT NULL DEFAULT 80,
          ADD COLUMN IF NOT EXISTS drm_enabled BOOLEAN NOT NULL DEFAULT false,
          ADD COLUMN IF NOT EXISTS bunny_drm_token TEXT,
          ADD COLUMN IF NOT EXISTS timer_seconds INT,
          ADD COLUMN IF NOT EXISTS description TEXT
      `),
      // member_sessions — token_hash links the DB record to the Redis refresh token
      prisma.$executeRawUnsafe(`
        ALTER TABLE member_sessions
          ADD COLUMN IF NOT EXISTS token_hash TEXT
      `),
      // products
      prisma.$executeRawUnsafe(`
        ALTER TABLE products
          ADD COLUMN IF NOT EXISTS price DECIMAL(10,2),
          ADD COLUMN IF NOT EXISTS currency VARCHAR(10) NOT NULL DEFAULT 'INR',
          ADD COLUMN IF NOT EXISTS category VARCHAR(100),
          ADD COLUMN IF NOT EXISTS stock_status VARCHAR(50) NOT NULL DEFAULT 'in_stock'
      `),
      // assignments
      prisma.$executeRawUnsafe(`
        ALTER TABLE assignments
          ADD COLUMN IF NOT EXISTS assignment_type VARCHAR(50) NOT NULL DEFAULT 'qa'
      `).then(() => Promise.all([
        prisma.$executeRawUnsafe(`ALTER TABLE assignments ALTER COLUMN question_text DROP NOT NULL`).catch(() => {}),
        prisma.$executeRawUnsafe(`ALTER TABLE assignment_submissions ALTER COLUMN answer_text DROP NOT NULL`).catch(() => {}),
        prisma.$executeRawUnsafe(`ALTER TABLE assignment_submissions ADD COLUMN IF NOT EXISTS image_url TEXT`),
      ])),
      // ui_strings — single statement for all 40+ string columns
      prisma.$executeRawUnsafe(`
        ALTER TABLE ui_strings
          ADD COLUMN IF NOT EXISTS reflect_title TEXT NOT NULL DEFAULT 'Reflect & Retain',
          ADD COLUMN IF NOT EXISTS reflect_prompt_prefix TEXT NOT NULL DEFAULT 'What''s one thing from',
          ADD COLUMN IF NOT EXISTS reflect_prompt_suffix TEXT NOT NULL DEFAULT 'you''ll actually apply?',
          ADD COLUMN IF NOT EXISTS reflect_placeholder TEXT NOT NULL DEFAULT 'Write in your own words — 2-3 sentences is enough…',
          ADD COLUMN IF NOT EXISTS reflect_skip_label TEXT NOT NULL DEFAULT 'Skip',
          ADD COLUMN IF NOT EXISTS reflect_save_label TEXT NOT NULL DEFAULT 'Save Reflection',
          ADD COLUMN IF NOT EXISTS reflect_saved_label TEXT NOT NULL DEFAULT '✓ Saved!',
          ADD COLUMN IF NOT EXISTS batch_program_label TEXT NOT NULL DEFAULT 'Program',
          ADD COLUMN IF NOT EXISTS batch_not_assigned_msg TEXT NOT NULL DEFAULT 'You haven''t been assigned to a batch yet.',
          ADD COLUMN IF NOT EXISTS batch_contact_msg TEXT NOT NULL DEFAULT 'Contact your account manager to get assigned.',
          ADD COLUMN IF NOT EXISTS batch_days_approved_label TEXT NOT NULL DEFAULT 'days approved',
          ADD COLUMN IF NOT EXISTS batch_all_days_label TEXT NOT NULL DEFAULT 'All Days',
          ADD COLUMN IF NOT EXISTS batch_status_not_started TEXT NOT NULL DEFAULT 'Not started',
          ADD COLUMN IF NOT EXISTS batch_status_in_progress TEXT NOT NULL DEFAULT 'In progress',
          ADD COLUMN IF NOT EXISTS batch_status_pending_review TEXT NOT NULL DEFAULT 'Pending review',
          ADD COLUMN IF NOT EXISTS batch_status_approved TEXT NOT NULL DEFAULT 'Approved',
          ADD COLUMN IF NOT EXISTS batch_status_needs_revision TEXT NOT NULL DEFAULT 'Needs revision',
          ADD COLUMN IF NOT EXISTS batch_status_approved_check TEXT NOT NULL DEFAULT 'Approved ✓',
          ADD COLUMN IF NOT EXISTS batch_approved_pill_label TEXT NOT NULL DEFAULT 'Approved',
          ADD COLUMN IF NOT EXISTS batch_pending_pill_label TEXT NOT NULL DEFAULT 'Pending',
          ADD COLUMN IF NOT EXISTS batch_needs_revision_pill_label TEXT NOT NULL DEFAULT 'Needs Revision',
          ADD COLUMN IF NOT EXISTS batch_in_progress_pill_label TEXT NOT NULL DEFAULT 'In Progress',
          ADD COLUMN IF NOT EXISTS batch_today_label TEXT NOT NULL DEFAULT 'Today',
          ADD COLUMN IF NOT EXISTS batch_not_assigned_note TEXT NOT NULL DEFAULT 'You are not currently assigned to a batch.',
          ADD COLUMN IF NOT EXISTS batch_revision_label TEXT NOT NULL DEFAULT 'Revision requested',
          ADD COLUMN IF NOT EXISTS batch_future_note TEXT NOT NULL DEFAULT 'This day hasn''t started yet. You can view but not submit.',
          ADD COLUMN IF NOT EXISTS batch_pending_note TEXT NOT NULL DEFAULT 'Submitted for review — waiting for account manager approval',
          ADD COLUMN IF NOT EXISTS batch_approved_note TEXT NOT NULL DEFAULT 'Day approved by your account manager',
          ADD COLUMN IF NOT EXISTS batch_open_resource_label TEXT NOT NULL DEFAULT 'Open Resource',
          ADD COLUMN IF NOT EXISTS batch_checklist_label TEXT NOT NULL DEFAULT 'Checklist',
          ADD COLUMN IF NOT EXISTS batch_done_label TEXT NOT NULL DEFAULT 'done',
          ADD COLUMN IF NOT EXISTS batch_journal_label TEXT NOT NULL DEFAULT 'Daily Journal',
          ADD COLUMN IF NOT EXISTS batch_journal_placeholder TEXT NOT NULL DEFAULT 'What did you do today? What did you learn? Any challenges?',
          ADD COLUMN IF NOT EXISTS batch_save_draft_label TEXT NOT NULL DEFAULT 'Save Draft',
          ADD COLUMN IF NOT EXISTS batch_submit_label TEXT NOT NULL DEFAULT 'Submit for Review',
          ADD COLUMN IF NOT EXISTS batch_progress_saved TEXT NOT NULL DEFAULT 'Progress saved',
          ADD COLUMN IF NOT EXISTS batch_progress_save_error TEXT NOT NULL DEFAULT 'Failed to save progress',
          ADD COLUMN IF NOT EXISTS batch_submit_success TEXT NOT NULL DEFAULT 'Submitted for review!',
          ADD COLUMN IF NOT EXISTS batch_attendance_label TEXT NOT NULL DEFAULT 'Attendance',
          ADD COLUMN IF NOT EXISTS batch_mark_present_label TEXT NOT NULL DEFAULT 'Mark Present',
          ADD COLUMN IF NOT EXISTS batch_present_label TEXT NOT NULL DEFAULT 'Present',
          ADD COLUMN IF NOT EXISTS batch_absent_label TEXT NOT NULL DEFAULT 'Absent',
          ADD COLUMN IF NOT EXISTS batch_break_label TEXT NOT NULL DEFAULT 'Break',
          ADD COLUMN IF NOT EXISTS batch_attendance_rate_label TEXT NOT NULL DEFAULT 'Attendance Rate',
          ADD COLUMN IF NOT EXISTS batch_request_break_label TEXT NOT NULL DEFAULT 'Request Break',
          ADD COLUMN IF NOT EXISTS batch_break_reason_placeholder TEXT NOT NULL DEFAULT 'Reason for taking a break...',
          ADD COLUMN IF NOT EXISTS batch_break_submitted_msg TEXT NOT NULL DEFAULT 'Break request submitted',
          ADD COLUMN IF NOT EXISTS batch_break_approved_label TEXT NOT NULL DEFAULT 'Break approved',
          ADD COLUMN IF NOT EXISTS batch_break_pending_label TEXT NOT NULL DEFAULT 'Break pending approval',
          ADD COLUMN IF NOT EXISTS batch_category_label TEXT NOT NULL DEFAULT 'Category',
          ADD COLUMN IF NOT EXISTS batch_not_marked_label TEXT NOT NULL DEFAULT 'Not marked',
          ADD COLUMN IF NOT EXISTS batch_extended_days_label TEXT NOT NULL DEFAULT 'Extended days',
          ADD COLUMN IF NOT EXISTS batch_break_start_label TEXT NOT NULL DEFAULT 'Start day',
          ADD COLUMN IF NOT EXISTS batch_break_end_label TEXT NOT NULL DEFAULT 'End day',
          ADD COLUMN IF NOT EXISTS batch_break_reason_label TEXT NOT NULL DEFAULT 'Reason',
          ADD COLUMN IF NOT EXISTS batch_break_rejected_label TEXT NOT NULL DEFAULT 'Rejected',
          ADD COLUMN IF NOT EXISTS batch_break_submit_label TEXT NOT NULL DEFAULT 'Submit Request',
          ADD COLUMN IF NOT EXISTS batch_required_label TEXT NOT NULL DEFAULT 'Required',
          ADD COLUMN IF NOT EXISTS batch_optional_label TEXT NOT NULL DEFAULT 'Optional',
          ADD COLUMN IF NOT EXISTS batch_week_label TEXT NOT NULL DEFAULT 'Week',
          ADD COLUMN IF NOT EXISTS ad_sponsored_label TEXT NOT NULL DEFAULT 'Sponsored',
          ADD COLUMN IF NOT EXISTS ad_skip_label TEXT NOT NULL DEFAULT 'Skip',
          ADD COLUMN IF NOT EXISTS ad_skip_in_label TEXT NOT NULL DEFAULT 'Skip in',
          ADD COLUMN IF NOT EXISTS ad_close_label TEXT NOT NULL DEFAULT 'Close',
          ADD COLUMN IF NOT EXISTS ad_unmute_label TEXT NOT NULL DEFAULT 'Tap for sound'
      `),
      // miscellaneous single-column additions (different tables, fully parallel)
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS login_bg_images JSONB`).catch(() => {}),
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS task_timer_seconds INT NOT NULL DEFAULT 300`).catch(() => {}),
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS free_lifelines_per_session INT NOT NULL DEFAULT 5`).catch(() => {}),
      prisma.$executeRawUnsafe(`UPDATE site_configs SET free_lifelines_per_session = 5 WHERE free_lifelines_per_session = 3`).catch(() => {}),
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS hidden_menu_keys JSONB DEFAULT '[]'::jsonb`).catch(() => {}),
      // Combined web nav order (Admin → Navigation drag list): nav_items ids mixed with
      // "section:<key>" tokens for Community / Ebooks / Podcasts. NULL = default order.
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS nav_order JSONB`).catch(() => {}),
      // Admin-controlled light/dark mode for web + mobile (Admin → Navigation)
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS theme_mode VARCHAR(10) NOT NULL DEFAULT 'light'`).catch(() => {}),
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS courses_banner_url TEXT`).catch((err) => fastify.log.error({ err }, "[startup] failed to add site_configs.courses_banner_url")),
      // Global "All Packages" price (every published mini course). courses.all_access_price overrides it per course.
      prisma.$executeRawUnsafe(`ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS all_packages_price DECIMAL(10,2)`).catch((err) => fastify.log.error({ err }, "[startup] failed to add site_configs.all_packages_price")),
      prisma.$executeRawUnsafe(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS timer_seconds INT`).catch(() => {}),
      // Archived (soft-deleted) program activity: set when an admin deletes an
      // activity that has member submissions — the row and its submissions are kept.
      prisma.$executeRawUnsafe(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`).catch(() => {}),
      // is_active before archiving, so restoring a task puts it back (lib/taskArchive.ts).
      prisma.$executeRawUnsafe(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS archived_was_active BOOLEAN`).catch((err) => fastify.log.error({ err }, "[startup] failed to add tasks.archived_was_active")),
      prisma.$executeRawUnsafe(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS member_id UUID REFERENCES members(id) ON DELETE SET NULL`).catch(() => {}),
      prisma.$executeRawUnsafe(`ALTER TABLE member_episode_progress ADD COLUMN IF NOT EXISTS watched_segments TEXT`),
      prisma.$executeRawUnsafe(`ALTER TABLE member_xp ADD COLUMN IF NOT EXISTS episode_id UUID`),
      prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS member_xp_episode_dedup ON member_xp (member_id, episode_id) WHERE episode_id IS NOT NULL`),
      prisma.$executeRawUnsafe(`ALTER TABLE workshops ADD COLUMN IF NOT EXISTS batch_ids JSONB`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS batch_ids JSONB`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS pinned_until TIMESTAMPTZ`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS series_id UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS series_number INT`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS author_id UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS view_count INT NOT NULL DEFAULT 0`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS isbn VARCHAR(32)`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS language VARCHAR(16) DEFAULT 'en'`),
      prisma.$executeRawUnsafe(`ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS publisher_id UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE app_resources ADD COLUMN IF NOT EXISTS visibility JSONB`),
      prisma.$executeRawUnsafe(`ALTER TABLE app_resources ADD COLUMN IF NOT EXISTS description TEXT`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS admin_reply TEXT`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS admin_replied_at TIMESTAMPTZ`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'medium'`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS preferred_contact VARCHAR(20)`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS attachment_urls JSONB`),
      // Auto-numbering — sequence starts at 1001 so ticket IDs look like
      // #TBT-1001 instead of #TBT-1 from day one.
      prisma.$executeRawUnsafe(`CREATE SEQUENCE IF NOT EXISTS helpdesk_ticket_display_seq START 1001`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS display_number INT`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ALTER COLUMN display_number SET DEFAULT nextval('helpdesk_ticket_display_seq')`),
      // Backfill display_number for pre-existing rows so every historical
      // ticket also gets a printable ID.
      prisma.$executeRawUnsafe(`UPDATE helpdesk_tickets SET display_number = nextval('helpdesk_ticket_display_seq') WHERE display_number IS NULL`),
      // "Raise Ticket from a group-chat message" (2026-08-28). No FK
      // constraints — a deleted group/message must not cascade-delete the
      // ticket; chat_message_snapshot keeps the historical record instead.
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS chat_group_id UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS chat_message_id UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS chat_message_sender_member_id UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS chat_message_snapshot TEXT`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS raised_by_admin_id UUID`),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_chat_message ON helpdesk_tickets(chat_message_id)`),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS helpdesk_ticket_replies (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          ticket_id UUID NOT NULL REFERENCES helpdesk_tickets(id) ON DELETE CASCADE,
          body TEXT NOT NULL,
          is_from_admin BOOLEAN NOT NULL DEFAULT false,
          author_name VARCHAR(255),
          member_id UUID,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS helpdesk_ticket_replies_ticket_id_created_at_idx ON helpdesk_ticket_replies(ticket_id, created_at)`),
      // Support alarm system (2026-08-29) — `status` gains 'acknowledged' and
      // 'waiting_for_user'. status === 'new' IS "alarm active, unacknowledged"
      // (no separate boolean column). See helpdeskTicketRules.ts.
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS acknowledged_by UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS assigned_to UUID`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_tickets ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_assigned_to ON helpdesk_tickets(assigned_to)`),
      // Widen the original CREATE TABLE's inline, unnamed CHECK. Postgres's
      // default naming convention for an unnamed column constraint is
      // `<table>_<column>_check`, but we don't rely on that guess — this
      // looks up whatever CHECK constraint actually exists on the `status`
      // column via the catalog and drops it by its real name, then adds our
      // own (named) constraint back. Idempotent: on every subsequent
      // startup this finds and re-drops the constraint it added last time
      // (by column, not by name) before re-adding it — safe even if a
      // future edit changes the allowed value list again.
      prisma.$executeRawUnsafe(`
        DO $$
        DECLARE
          cname text;
        BEGIN
          SELECT con.conname INTO cname
            FROM pg_constraint con
            JOIN pg_class rel ON rel.oid = con.conrelid
            JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY(con.conkey)
           WHERE rel.relname = 'helpdesk_tickets'
             AND att.attname = 'status'
             AND con.contype = 'c'
           LIMIT 1;
          IF cname IS NOT NULL THEN
            EXECUTE format('ALTER TABLE helpdesk_tickets DROP CONSTRAINT %I', cname);
          END IF;
        END $$;
      `),
      prisma.$executeRawUnsafe(`
        ALTER TABLE helpdesk_tickets ADD CONSTRAINT helpdesk_tickets_status_check
          CHECK (status IN ('new', 'acknowledged', 'in_progress', 'waiting_for_user', 'resolved', 'closed'))
      `),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_ticket_replies ADD COLUMN IF NOT EXISTS is_internal BOOLEAN NOT NULL DEFAULT false`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_settings ADD COLUMN IF NOT EXISTS alarm_repeat_interval_seconds INT NOT NULL DEFAULT 30`),
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_settings ADD COLUMN IF NOT EXISTS escalation_minutes INT NOT NULL DEFAULT 10`),
      // Immutable audit trail — raw SQL only (no Prisma model), same
      // convention as admin_notifications. Written via helpdeskActivityLog.ts.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS helpdesk_ticket_activity_log (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          ticket_id UUID NOT NULL REFERENCES helpdesk_tickets(id) ON DELETE CASCADE,
          actor_type VARCHAR(20) NOT NULL,
          actor_id UUID,
          action VARCHAR(50) NOT NULL,
          previous_value TEXT,
          new_value TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_helpdesk_ticket_activity_log_ticket ON helpdesk_ticket_activity_log(ticket_id, created_at)`),
      prisma.$executeRawUnsafe(`ALTER TABLE batch_days ADD COLUMN IF NOT EXISTS category VARCHAR(100)`),
      prisma.$executeRawUnsafe(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active'`),
      prisma.$executeRawUnsafe(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS snapshot_days INT`),
      prisma.$executeRawUnsafe(`ALTER TABLE chat_groups ADD COLUMN IF NOT EXISTS disappearing_duration_seconds INT`),
      // whatsapp_messages table so weekly/monthly report sends can be looked
      // up and deduplicated per (member, reportType, reportPeriod).
      prisma.$executeRawUnsafe(`
        ALTER TABLE whatsapp_messages
          ADD COLUMN IF NOT EXISTS report_type VARCHAR(20),
          ADD COLUMN IF NOT EXISTS report_period VARCHAR(20),
          ADD COLUMN IF NOT EXISTS provider_message_id TEXT,
          ADD COLUMN IF NOT EXISTS failure_reason TEXT
      `),
      prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_report_lookup
        ON whatsapp_messages(member_id, report_type, report_period)
        WHERE report_type IS NOT NULL
      `),
      // Self-onboarding — submission/review tracking columns on members,
      // plus a small table for admin-authored onboarding step content
      // (text/video/audio). See SELF_ONBOARDING_SPECKIT.md §3.
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS onboarding_submitted_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS onboarding_reviewed_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS onboarding_reviewed_by UUID,
          ADD COLUMN IF NOT EXISTS onboarding_review_note TEXT
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS onboarding_content (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          step_key VARCHAR(50) NOT NULL,
          title TEXT NOT NULL,
          text_body TEXT,
          video_url TEXT,
          audio_url TEXT,
          sort_order INT NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        ALTER TABLE onboarding_content
          ADD COLUMN IF NOT EXISTS image_url TEXT,
          ADD COLUMN IF NOT EXISTS lottie_url TEXT,
          ADD COLUMN IF NOT EXISTS quiz_data JSONB
      `),
      prisma.$executeRawUnsafe(`
        ALTER TABLE onboarding_content
          ADD COLUMN IF NOT EXISTS cta_label TEXT
      `),
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS watched_video_steps JSONB DEFAULT '[]'::jsonb
      `),
      // Onboarding CTA buttons — admin-managed, simple name + active/inactive
      // toggle shown in the onboarding wizard's welcome step.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS onboarding_buttons (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name TEXT NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      // Virtual Self Onboarding — LiveKit verification meetings
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS onboarding_meetings (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          host_admin_id UUID REFERENCES admins(id),
          created_by UUID REFERENCES admins(id),
          title TEXT NOT NULL DEFAULT 'Onboarding Verification Call',
          description TEXT,
          status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
          scheduled_at TIMESTAMPTZ NOT NULL,
          duration_minutes INT NOT NULL DEFAULT 30,
          started_at TIMESTAMPTZ,
          ended_at TIMESTAMPTZ,
          cancelled_at TIMESTAMPTZ,
          cancel_reason TEXT,
          recording_url TEXT,
          egress_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_onboarding_meetings_member ON onboarding_meetings(member_id)`),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_onboarding_meetings_status ON onboarding_meetings(status, scheduled_at)`),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS onboarding_meeting_participants (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          meeting_id UUID NOT NULL REFERENCES onboarding_meetings(id) ON DELETE CASCADE,
          member_id UUID REFERENCES members(id) ON DELETE CASCADE,
          admin_id UUID REFERENCES admins(id),
          role VARCHAR(20) NOT NULL DEFAULT 'participant',
          status VARCHAR(20) NOT NULL DEFAULT 'invited',
          identity TEXT,
          invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          joined_at TIMESTAMPTZ,
          left_at TIMESTAMPTZ,
          duration_sec INT
        )
      `),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_onboarding_meeting_participants_meeting ON onboarding_meeting_participants(meeting_id)`),
      // Task unification — Phase 1 migrations
      prisma.$executeRawUnsafe(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES batches(id) ON DELETE CASCADE`),
      prisma.$executeRawUnsafe(`ALTER TABLE tasks ALTER COLUMN program_id DROP NOT NULL`).catch(() => {}),
      prisma.$executeRawUnsafe(`
        ALTER TABLE task_submissions
          ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES batches(id),
          ADD COLUMN IF NOT EXISTS day_progress_id UUID REFERENCES member_day_progress(id) ON DELETE CASCADE,
          ADD COLUMN IF NOT EXISTS day_number INT
      `),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_task_sub_day_progress ON task_submissions(day_progress_id)`),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_task_sub_batch_member ON task_submissions(batch_id, member_id)`),
      // FIX-05: replace global unique(member_id, task_id) with day-scoped partial indexes
      // so the same task can appear on different days without collision
      prisma.$executeRawUnsafe(`
        DO $$ BEGIN
          DROP INDEX IF EXISTS idx_task_sub_unique;
          DROP INDEX IF EXISTS "task_submissions_member_id_task_id_key";
        END $$
      `).catch(() => {}),
      prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_task_sub_batch_scoped
        ON task_submissions(member_id, task_id, batch_id, day_number)
        WHERE batch_id IS NOT NULL AND day_number IS NOT NULL
      `),
      prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_task_sub_program_scoped
        ON task_submissions(member_id, task_id)
        WHERE batch_id IS NULL AND day_number IS NULL
      `),
      // Server-side timer enforcement — tracks when a member first opens a task
      // and flags submissions that arrive after the task's timer_seconds elapsed.
      prisma.$executeRawUnsafe(`
        ALTER TABLE task_submissions
          ADD COLUMN IF NOT EXISTS timer_started_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS submitted_after_expiry BOOLEAN NOT NULL DEFAULT FALSE
      `),
      // Lesson task proofs: any number of uploaded files and links
      // ([{ kind, url, name, mimeType, size }], lib/taskProofItems.ts). proof_url
      // keeps the first item's URL for older readers.
      prisma.$executeRawUnsafe(`ALTER TABLE task_submissions ADD COLUMN IF NOT EXISTS proof_items JSONB`),
      // Voice note an admin attaches to a task review comment (lib/taskReviewVoiceNote.ts).
      prisma.$executeRawUnsafe(`ALTER TABLE task_submissions ADD COLUMN IF NOT EXISTS feedback_voice_url TEXT`),
      prisma.$executeRawUnsafe(`ALTER TABLE task_submissions ADD COLUMN IF NOT EXISTS feedback_edited_at TIMESTAMPTZ`),
      // The same on a batch day review (lib/dayReviewVoice.ts).
      prisma.$executeRawUnsafe(`ALTER TABLE member_day_progress ADD COLUMN IF NOT EXISTS review_voice_url TEXT`),
      // CREATE TABLE statements (idempotent)
      // Lifeline audit trail — each row records one lifeline spend with task context.
      // Separate from tbt_activity_log (coin balance) so admins can query:
      //   "how many lifelines did this member use on Day 5?"
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS lifeline_usages (
          id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          batch_id     UUID REFERENCES batches(id) ON DELETE SET NULL,
          task_id      UUID REFERENCES tasks(id) ON DELETE SET NULL,
          day_number   INT,
          coins_spent  INT NOT NULL DEFAULT 50,
          used_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_lifeline_usages_member ON lifeline_usages(member_id)`),
      prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_lifeline_usages_batch_day ON lifeline_usages(batch_id, day_number)`),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS product_inquiries (
          id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          message    TEXT,
          status     VARCHAR(50) NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS member_attendance (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
          day_number INT NOT NULL,
          status VARCHAR(50) NOT NULL DEFAULT 'present',
          notes TEXT,
          marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(member_id, batch_id, day_number)
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS batch_break_requests (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
          start_day INT NOT NULL,
          end_day INT NOT NULL,
          reason TEXT,
          status VARCHAR(50) NOT NULL DEFAULT 'pending',
          admin_note TEXT,
          reviewed_by TEXT,
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS member_batch_settings (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
          extended_days INT NOT NULL DEFAULT 0,
          notes TEXT,
          updated_by TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(member_id, batch_id)
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS admin_notifications (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          type VARCHAR(50) NOT NULL DEFAULT 'info',
          metadata JSONB,
          is_read BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      // ── Master data tables (2026-07-16) ───────────────────────────
      // Cities / states / business types shared across members. Each
      // has a unique index on lower(name) for case-insensitive dedup
      // ("Chennai", "chennai", "CHENNAI" collapse to one entry).
      // Names are stored in canonical title-cased form via the create
      // handlers, but the unique index makes the dedup guarantee
      // enforced at the DB level regardless of what upstream code
      // does. Members store city/state/businessType as plain strings
      // (not FK) — the master tables are for autocomplete + admin
      // visibility, not referential integrity. See
      // backend/src/modules/masters/ for the API.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS cities (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS cities_name_lower_uniq ON cities (lower(name));
        CREATE INDEX IF NOT EXISTS cities_name_lower_search ON cities (lower(name) text_pattern_ops);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS states (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS states_name_lower_uniq ON states (lower(name));
        CREATE INDEX IF NOT EXISTS states_name_lower_search ON states (lower(name) text_pattern_ops);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS business_types (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS business_types_name_lower_uniq ON business_types (lower(name));
        CREATE INDEX IF NOT EXISTS business_types_name_lower_search ON business_types (lower(name) text_pattern_ops);
      `),
      // Add business_type as a plain string on members (matches the
      // existing city/state pattern — no FK, just a value the master
      // list mirrors for autocomplete).
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS business_type TEXT
      `),
      // Extended profile fields (2026-07-28) — role, team_size,
      // registered_office, target_network_description power the
      // Business tab of the enriched profile page.
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS role TEXT,
          ADD COLUMN IF NOT EXISTS team_size TEXT,
          ADD COLUMN IF NOT EXISTS registered_office TEXT,
          ADD COLUMN IF NOT EXISTS target_network_description TEXT
      `),
      // Skills & growth profile fields (2026-08-25)
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS has_website BOOLEAN,
          ADD COLUMN IF NOT EXISTS weekly_website_orders INTEGER,
          ADD COLUMN IF NOT EXISTS skill_business_foundation INTEGER,
          ADD COLUMN IF NOT EXISTS skill_content INTEGER,
          ADD COLUMN IF NOT EXISTS skill_funnels INTEGER,
          ADD COLUMN IF NOT EXISTS skill_ads INTEGER,
          ADD COLUMN IF NOT EXISTS skill_sales INTEGER,
          ADD COLUMN IF NOT EXISTS skill_overall_marketing INTEGER,
          ADD COLUMN IF NOT EXISTS weekly_learning_hours INTEGER
      `),
      // Onboarding profile completeness fields (2026-08-25)
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS business_started_from TEXT,
          ADD COLUMN IF NOT EXISTS instagram_stats TEXT,
          ADD COLUMN IF NOT EXISTS facebook_stats TEXT,
          ADD COLUMN IF NOT EXISTS website_url TEXT,
          ADD COLUMN IF NOT EXISTS revenue_goal_after_tbt TEXT
      `),
      // Legal pages (2026-07-28) — Terms & Conditions / Privacy Policy
      // markdown bodies. Slug-based lookup via /api/pub/legal/:slug.
      // Sequenced with .then(...) so the INSERT doesn't race the CREATE
      // TABLE (both would run in parallel inside this Promise.all).
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS legal_pages (
          slug VARCHAR(50) PRIMARY KEY,
          title TEXT NOT NULL,
          body_markdown TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `).then(() => prisma.$executeRawUnsafe(`
        INSERT INTO legal_pages (slug, title, body_markdown) VALUES
          ('terms', 'Terms & Conditions', 'By using Tamil Business Tribe you agree to our terms. Full terms will appear here.'),
          ('privacy', 'Privacy Policy', 'We respect your privacy. Full privacy policy will appear here.')
        ON CONFLICT (slug) DO NOTHING
      `)),
      // ── AI Content Buddy (2026-07-18) ─────────────────────────────
      // Claude-backed chat assistant for members (text/voice/image →
      // generated content). Ported from co-worker's admin-app but
      // adapted for our stack: `member_id UUID` (FK to members) instead
      // of `user_id TEXT` (anon UUID), matches our JWT-cookie auth
      // model. Rate limits (30/day + 10/min) enforced in-app via the
      // ai_usage_counters composite-PK table. See modules/ai/.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ai_conversations (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          title TEXT NOT NULL DEFAULT 'New Conversation',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_ai_conversations_member ON ai_conversations(member_id, updated_at DESC);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ai_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          conversation_id UUID NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          sender TEXT NOT NULL CHECK (sender IN ('user', 'assistant')),
          message TEXT NOT NULL,
          input_type TEXT NOT NULL CHECK (input_type IN ('text', 'voice', 'image')),
          image_url TEXT,
          content_type TEXT,
          language TEXT,
          tone TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation ON ai_messages(conversation_id, created_at);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS saved_ai_content (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          conversation_id UUID REFERENCES ai_conversations(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'other'
            CHECK (category IN ('social_media', 'advertisement', 'business', 'personal', 'video_script', 'email', 'other')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_saved_ai_content_member ON saved_ai_content(member_id, created_at DESC);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ai_usage_counters (
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          window_type TEXT NOT NULL CHECK (window_type IN ('day', 'minute')),
          window_start TIMESTAMPTZ NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (member_id, window_type, window_start)
        )
      `),
      // ── Podcasts (2026-07-18) ─────────────────────────────────────
      // Ported from co-worker's FULL_MIGRATION.sql lines 106-193.
      // Adapted for our stack: `member_id UUID` FK to members (was
      // `user_id TEXT` anon UUID). Slugs kept unique per table; sort
      // order + status VARCHAR match the admin CRUD contract; tags
      // stored as TEXT[] (native Postgres array) for cheap ANY() filters.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS podcast_categories (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS podcast_series (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          description TEXT,
          cover_image TEXT,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS podcast_episodes (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          description TEXT,
          category_id UUID REFERENCES podcast_categories(id) ON DELETE SET NULL,
          series_id UUID REFERENCES podcast_series(id) ON DELETE SET NULL,
          cover_image TEXT,
          audio_url TEXT NOT NULL,
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          speaker VARCHAR(255),
          tags TEXT[] NOT NULL DEFAULT '{}',
          is_featured BOOLEAN NOT NULL DEFAULT false,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          publish_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_podcast_episodes_category ON podcast_episodes(category_id);
        CREATE INDEX IF NOT EXISTS idx_podcast_episodes_series ON podcast_episodes(series_id);
        CREATE INDEX IF NOT EXISTS idx_podcast_episodes_status ON podcast_episodes(status);
      `),
      // NOTE: named `podcast_episode_progress` (not `podcast_progress`)
      // because the primary schema has an older, unused `podcast_progress`
      // table + Prisma model dating back to a scaffolded-but-never-wired
      // podcast attempt (FK to `podcasts`, no episodes). Renaming here
      // avoids a destructive DROP of that legacy table and keeps the
      // old Prisma model compiling untouched.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS podcast_episode_progress (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          episode_id UUID NOT NULL REFERENCES podcast_episodes(id) ON DELETE CASCADE,
          current_position_seconds INTEGER NOT NULL DEFAULT 0,
          total_duration_seconds INTEGER NOT NULL DEFAULT 0,
          completed BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (member_id, episode_id)
        );
        CREATE INDEX IF NOT EXISTS idx_podcast_episode_progress_member ON podcast_episode_progress(member_id, updated_at DESC);
      `),
      // Seed default categories — matches co-worker's FULL_MIGRATION.sql
      // line 188. Idempotent via slug ON CONFLICT. First-time admins
      // see a populated dropdown instead of an empty one; existing
      // slugs are preserved untouched.
      prisma.$executeRawUnsafe(`
        INSERT INTO podcast_categories (name, slug, status, sort_order) VALUES
          ('Mindset', 'mindset', 'active', 1),
          ('Business', 'business', 'active', 2),
          ('Growth', 'growth', 'active', 3),
          ('Leadership', 'leadership', 'active', 4)
        ON CONFLICT (slug) DO NOTHING
      `),
      // ── E-books (2026-07-18) ──────────────────────────────────────
      // Ported from co-worker's FULL_MIGRATION.sql lines 206-266.
      // Same adaptations as podcasts: member_id UUID FK to members,
      // no RLS (backend enforces auth). Book PDFs live in R2 via the
      // shared upload flow.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_categories (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebooks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          description TEXT,
          author VARCHAR(255),
          category_id UUID REFERENCES ebook_categories(id) ON DELETE SET NULL,
          cover_image TEXT,
          pdf_url TEXT,
          content_url TEXT,
          total_pages INTEGER NOT NULL DEFAULT 0,
          reading_time VARCHAR(50),
          is_featured BOOLEAN NOT NULL DEFAULT false,
          sort_order INTEGER NOT NULL DEFAULT 0,
          publish_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_ebooks_category ON ebooks(category_id);
        CREATE INDEX IF NOT EXISTS idx_ebooks_status ON ebooks(status);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_banners (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL,
          subtitle TEXT,
          background_image TEXT,
          button_text VARCHAR(100),
          button_link TEXT,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_bookmarks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          book_id UUID NOT NULL REFERENCES ebooks(id) ON DELETE CASCADE,
          page_number INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (member_id, book_id)
        );
        CREATE INDEX IF NOT EXISTS idx_ebook_bookmarks_member ON ebook_bookmarks(member_id, created_at DESC);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_progress (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          book_id UUID NOT NULL REFERENCES ebooks(id) ON DELETE CASCADE,
          current_page INTEGER NOT NULL DEFAULT 0,
          total_pages INTEGER NOT NULL DEFAULT 0,
          progress_percentage NUMERIC(5,2) NOT NULL DEFAULT 0,
          completed BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (member_id, book_id)
        );
        CREATE INDEX IF NOT EXISTS idx_ebook_progress_member ON ebook_progress(member_id, updated_at DESC);
      `),
      // Extended ebook tables — series, authors, publishers, reviews,
      // streaks, highlights. These are Prisma-schema models that were
      // added after the initial ebook startup SQL block; adding them
      // here makes fresh and existing deployments self-heal without
      // needing a separate prisma db push.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_series (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          description TEXT,
          cover_url TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_authors (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          bio TEXT,
          photo_url TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_publishers (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          logo_url TEXT,
          country VARCHAR(64),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_reviews (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          book_id UUID NOT NULL REFERENCES ebooks(id) ON DELETE CASCADE,
          rating INTEGER NOT NULL,
          review_text TEXT,
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (member_id, book_id)
        );
        CREATE INDEX IF NOT EXISTS idx_ebook_reviews_book_status ON ebook_reviews(book_id, status);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_reading_streaks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
          current_streak INTEGER NOT NULL DEFAULT 0,
          longest_streak INTEGER NOT NULL DEFAULT 0,
          last_read_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ebook_highlights (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          book_id UUID NOT NULL REFERENCES ebooks(id) ON DELETE CASCADE,
          page_number INTEGER NOT NULL,
          selected_text TEXT NOT NULL,
          highlight_color VARCHAR(32) DEFAULT 'yellow',
          notes TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_ebook_highlights_member_book ON ebook_highlights(member_id, book_id);
        CREATE INDEX IF NOT EXISTS idx_ebook_highlights_member_updated ON ebook_highlights(member_id, updated_at DESC);
      `),
      // ── Helpdesk / Support Center (2026-07-20) ────────────────────
      // Ported from co-worker's FULL_MIGRATION.sql lines 432-495.
      // Named `helpdesk_*` (not `support_*`) because the primary has a
      // scaffolded SupportTicket + SupportMessage model with a totally
      // different shape (member-only, priority enum, message thread).
      // Renaming avoids the collision non-destructively.
      // Tickets now include an optional member_id FK — when submitted
      // by an authenticated member the row remembers who, but the
      // name/email/phone fields survive for anonymous submissions from
      // future public help center pages.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS helpdesk_settings (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          title VARCHAR(255) NOT NULL DEFAULT 'Support Center',
          subtitle TEXT,
          whatsapp_number VARCHAR(50),
          phone_number VARCHAR(50),
          email VARCHAR(255),
          website_url TEXT,
          support_timing VARCHAR(255),
          address TEXT,
          button_text VARCHAR(100) NOT NULL DEFAULT 'Contact Us',
          banner_image TEXT,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS helpdesk_categories (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name VARCHAR(255) NOT NULL,
          slug VARCHAR(255) NOT NULL UNIQUE,
          description TEXT,
          icon TEXT,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS helpdesk_faqs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          question VARCHAR(500) NOT NULL,
          answer TEXT NOT NULL,
          category_id UUID REFERENCES helpdesk_categories(id) ON DELETE SET NULL,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_helpdesk_faqs_category ON helpdesk_faqs(category_id);
        CREATE INDEX IF NOT EXISTS idx_helpdesk_faqs_status ON helpdesk_faqs(status);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS helpdesk_tickets (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID REFERENCES members(id) ON DELETE SET NULL,
          name VARCHAR(255) NOT NULL,
          email VARCHAR(255) NOT NULL,
          phone VARCHAR(50),
          subject VARCHAR(255) NOT NULL,
          category_id UUID REFERENCES helpdesk_categories(id) ON DELETE SET NULL,
          message TEXT NOT NULL,
          attachment_url TEXT,
          admin_notes TEXT,
          status VARCHAR(50) NOT NULL DEFAULT 'new'
            CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_status ON helpdesk_tickets(status);
        CREATE INDEX IF NOT EXISTS idx_helpdesk_tickets_member ON helpdesk_tickets(member_id, created_at DESC);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS helpdesk_feedback (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID REFERENCES members(id) ON DELETE SET NULL,
          name VARCHAR(255),
          email VARCHAR(255),
          rating INTEGER CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5)),
          message TEXT NOT NULL,
          status VARCHAR(50) NOT NULL DEFAULT 'new'
            CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_helpdesk_feedback_status ON helpdesk_feedback(status);
      `),
      // Backfill columns added to helpdesk_settings after initial deploy —
      // CREATE TABLE IF NOT EXISTS won't add them to an existing table.
      prisma.$executeRawUnsafe(`ALTER TABLE helpdesk_settings ADD COLUMN IF NOT EXISTS website_url TEXT`),
      // Seed default helpdesk settings row so first-time admins see a
      // populated form. Idempotent — only inserts if the table is empty.
      prisma.$executeRawUnsafe(`
        INSERT INTO helpdesk_settings (title, subtitle, button_text, status)
        SELECT 'Support Center', 'We are here to help.', 'Contact Us', 'active'
        WHERE NOT EXISTS (SELECT 1 FROM helpdesk_settings)
      `),
      // ── TBT Gamification (2026-07-20) ─────────────────────────────
      // Ported from co-worker's FULL_MIGRATION.sql lines 551-654.
      // Adapted: user_id TEXT → member_id UUID FK. Table names kept
      // as-is (`tbt_*` namespace) — no collision with primary's
      // generic `tasks` / `points_ledger` / `badges` tables since
      // these are TBT-90day-journey specific.
      // Prisma's $executeRawUnsafe runs each call as a single prepared
      // statement — statements after the first `;` are silently dropped.
      // Split every DDL into its own call so all of them actually run.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS tbt_activity_log (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          points INTEGER NOT NULL DEFAULT 0,
          source VARCHAR(50) NOT NULL DEFAULT 'task_completion',
          activity_date DATE NOT NULL DEFAULT (NOW() AT TIME ZONE 'utc')::DATE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS idx_tbt_activity_log_member ON tbt_activity_log(member_id)`,
      ),
      prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS idx_tbt_activity_log_member_date ON tbt_activity_log(member_id, activity_date)`,
      ),
      // reference_id: enables idempotent backfill of legacy point sources
      // (workshop episodes / challenges / assignments / course XP). Partial
      // unique index means task_completion rows (which set no ref) are
      // unaffected and can still stack multiple entries per member.
      prisma.$executeRawUnsafe(
        `ALTER TABLE tbt_activity_log ADD COLUMN IF NOT EXISTS reference_id UUID`,
      ),
      prisma.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS uniq_tbt_activity_log_member_source_ref
           ON tbt_activity_log(member_id, source, reference_id)
           WHERE reference_id IS NOT NULL`,
      ),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS tbt_levels (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          level_number INTEGER NOT NULL UNIQUE,
          name VARCHAR(255) NOT NULL,
          description TEXT,
          required_points INTEGER NOT NULL,
          reward VARCHAR(255),
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS tbt_tasks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          task_order INTEGER NOT NULL UNIQUE,
          title VARCHAR(255) NOT NULL,
          description TEXT,
          required_action VARCHAR(255),
          reward_points INTEGER NOT NULL DEFAULT 0,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_tbt_tasks_order ON tbt_tasks(task_order);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS tbt_task_completions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          task_id UUID NOT NULL REFERENCES tbt_tasks(id) ON DELETE CASCADE,
          completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (member_id, task_id)
        );
        CREATE INDEX IF NOT EXISTS idx_tbt_task_completions_member ON tbt_task_completions(member_id);
      `),
      // Seed levels + tasks — matches co-worker's FULL_MIGRATION.sql
      // seeds exactly. ON CONFLICT keeps admin-edited values intact.
      prisma.$executeRawUnsafe(`
        INSERT INTO tbt_levels (level_number, name, description, required_points, reward, sort_order) VALUES
          (1, 'Starter', 'Complete your first tasks and get the ball rolling.', 200, 'Bronze Badge', 1),
          (2, 'Builder', 'Keep the momentum going with consistent daily progress.', 300, 'Silver Badge', 2),
          (3, 'Achiever', 'Turn consistency into real, visible business results.', 500, 'Gold Badge', 3),
          (4, 'Momentum Maker', 'Push through the mid-program grind and compound your gains.', 800, 'Platinum Badge', 4),
          (5, 'Elite Performer', 'Join the top tier of consistently high-performing members.', 1200, 'Elite Badge', 5),
          (6, 'Legend', 'Complete the full journey and cement your status as a TBT Legend.', 2000, 'Legend Trophy', 6)
        ON CONFLICT (level_number) DO NOTHING
      `),
      prisma.$executeRawUnsafe(`
        INSERT INTO tbt_tasks (task_order, title, description, required_action, reward_points, status, sort_order) VALUES
          (1, 'Attend Onboarding Call',
            'Attend the live onboarding kick-off session or watch the video replay to align on the core 90-day execution framework.',
            'Complete your onboarding profile and join the community groups.', 250, 'active', 1),
          (2, 'Define Your Customer Segment',
            'Define the high-value target audience for your product. Focus on psychological triggers, spending capacity, and pain points that align with your unique value proposition.',
            'Fill in the Customer Segment section of your Business Model Canvas.', 500, 'active', 2),
          (3, 'Conduct 5 Customer Interviews',
            'Validate the core problem statement with potential target clients and record feedback. Gather qualitative data regarding their constraints.',
            'Complete 5 customer interviews and summarize the feedback.', 300, 'active', 3),
          (4, 'Launch Landing Page MVP',
            'Create a simple landing page showcasing the offer value proposition and signup form. Collect early subscriber signups.',
            'Publish your landing page and share the link.', 400, 'active', 4),
          (5, 'Submit Step 4 Milestone',
            'Consolidate all learnings, customer interviews, and MVP landing page analytics into the final execution summary.',
            'Submit your consolidated milestone summary.', 500, 'active', 5)
        ON CONFLICT (task_order) DO NOTHING
      `),
      // ── Community posts extensions (Module 9A) ─────────────────────
      // Two flags the co-worker's home-page composer needs:
      //   is_mentor   → post authored by a mentor (visual badge)
      //   is_approved → moderation flag; only approved posts show in feed
      prisma.$executeRawUnsafe(`
        ALTER TABLE community_posts
          ADD COLUMN IF NOT EXISTS is_mentor BOOLEAN NOT NULL DEFAULT false,
          ADD COLUMN IF NOT EXISTS is_approved BOOLEAN NOT NULL DEFAULT true
      `),
      // Moderation audit trail (2026-11): stored as raw SQL to avoid a
      // Prisma migration file. All three columns are nullable.
      prisma.$executeRawUnsafe(`
        ALTER TABLE community_posts
          ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
          ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(255)
      `),
      // ── Morning Ritual (2026-07-20, Module 8B) ─────────────────────
      // Ported from co-worker's FULL_MIGRATION.sql lines 305-342.
      // No member FK — habits are global; each member's daily yes/no
      // answers stay client-side (not persisted).
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS habits (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          icon VARCHAR(100) NOT NULL DEFAULT 'fa-sun',
          raw_question TEXT NOT NULL,
          highlight_word VARCHAR(255) NOT NULL DEFAULT '',
          subtitle VARCHAR(255) NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          status VARCHAR(50) NOT NULL DEFAULT 'active',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS buttons_config (
          id VARCHAR(50) PRIMARY KEY DEFAULT 'default',
          yes_label VARCHAR(100) NOT NULL DEFAULT 'Yes',
          not_yet_label VARCHAR(100) NOT NULL DEFAULT 'Not Yet',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      // Seed 5 default habits so first-run mobile users see the ritual.
      prisma.$executeRawUnsafe(`
        INSERT INTO habits (icon, raw_question, highlight_word, subtitle, sort_order)
        SELECT * FROM (VALUES
          ('fa-sun', 'Did you write your morning pages?', 'morning pages', 'Build clarity. Boost focus. Start your day right.', 1),
          ('fa-spa', 'Did you meditate for 10 minutes?', 'for 10 minutes', 'Calm your mind. Find presence. Center yourself.', 2),
          ('fa-bullseye', 'Did you plan your daily goals?', 'daily goals', 'Prioritize tasks. Direct your energy. Stay productive.', 3),
          ('fa-dumbbell', 'Did you exercise or stretch today?', 'stretch today', 'Activate your body. Boost energy. Stay healthy.', 4),
          ('fa-coffee', 'Did you eat a healthy breakfast?', 'healthy breakfast', 'Nourish your body. Fuel your mind for the day.', 5)
        ) AS seed(icon, raw_question, highlight_word, subtitle, sort_order)
        WHERE NOT EXISTS (SELECT 1 FROM habits)
      `),
      prisma.$executeRawUnsafe(`
        INSERT INTO buttons_config (id, yes_label, not_yet_label)
        VALUES ('default', 'Yes', 'Not Yet')
        ON CONFLICT (id) DO NOTHING
      `),
      // ── Group chat (2026-08-05) — WhatsApp-inspired ─────────────────
      // Admin-created group conversations for members. Real-time via
      // Socket.IO room `group:{id}`. Access exclusively via
      // $queryRawUnsafe/$executeRawUnsafe — NOT in schema.prisma
      // (same pattern as admin_notifications, member_attendance, etc.).
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS chat_groups (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name TEXT NOT NULL,
          avatar_url TEXT,
          description TEXT,
          created_by_admin UUID,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          is_deleted BOOLEAN NOT NULL DEFAULT false
        );
        CREATE INDEX IF NOT EXISTS idx_chat_groups_last_msg ON chat_groups(last_message_at DESC) WHERE is_deleted = false;
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS chat_group_members (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          group_id UUID NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
          joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          left_at TIMESTAMPTZ,
          unread_count INTEGER NOT NULL DEFAULT 0,
          last_read_message_id UUID,
          last_read_at TIMESTAMPTZ,
          muted_until TIMESTAMPTZ,
          UNIQUE (group_id, member_id)
        );
        CREATE INDEX IF NOT EXISTS idx_chat_group_members_member ON chat_group_members(member_id) WHERE left_at IS NULL;
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS chat_group_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          group_id UUID NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
          sender_member_id UUID REFERENCES members(id) ON DELETE SET NULL,
          sender_admin_id UUID,
          body TEXT,
          media_url TEXT,
          media_type TEXT CHECK (media_type IS NULL OR media_type IN ('image', 'video', 'document', 'audio')),
          reply_to_id UUID REFERENCES chat_group_messages(id) ON DELETE SET NULL,
          is_system BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          edited_at TIMESTAMPTZ,
          deleted_at TIMESTAMPTZ,
          deleted_for_everyone BOOLEAN NOT NULL DEFAULT false
        );
        CREATE INDEX IF NOT EXISTS idx_chat_group_messages_group_time ON chat_group_messages(group_id, created_at DESC);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS chat_group_reactions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          message_id UUID NOT NULL REFERENCES chat_group_messages(id) ON DELETE CASCADE,
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          emoji TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (message_id, member_id, emoji)
        );
        CREATE INDEX IF NOT EXISTS idx_chat_group_reactions_message ON chat_group_reactions(message_id);
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS chat_group_message_reads (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          message_id UUID NOT NULL REFERENCES chat_group_messages(id) ON DELETE CASCADE,
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (message_id, member_id)
        );
        CREATE INDEX IF NOT EXISTS idx_chat_group_reads_member ON chat_group_message_reads(member_id);
      `),
      // Phase 3 (2026-08-05) — @mention support. Store the memberIds the
      // sender explicitly picked from the composer autocomplete so we can
      // fan-out mention pings + render highlighted spans on the client.
      prisma.$executeRawUnsafe(`
        ALTER TABLE chat_group_messages
          ADD COLUMN IF NOT EXISTS mentioned_member_ids UUID[] NOT NULL DEFAULT '{}'
      `),
      // WhatsApp-parity Phase 5 (2026-08-06) — pin/star/forward/announcement-only + DM parity.
      prisma.$executeRawUnsafe(`
        ALTER TABLE chat_groups
          ADD COLUMN IF NOT EXISTS announcement_only BOOLEAN NOT NULL DEFAULT false
      `),
      prisma.$executeRawUnsafe(`
        ALTER TABLE chat_group_messages
          ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT false,
          ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS pinned_by_admin_id UUID,
          ADD COLUMN IF NOT EXISTS forwarded_from_message_id UUID
      `),
      prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_chat_group_messages_pinned
          ON chat_group_messages(group_id, pinned_at DESC)
          WHERE is_pinned = true AND deleted_for_everyone = false
      `),
      // Per-member starred messages ("bookmarks"). Composite PK — one star
      // per (member, message) pair.
      // NOTE: CREATE INDEX runs sequentially AFTER the parallel block (see below)
      // to avoid the Promise.all race condition where the INDEX fires before the
      // TABLE exists (same pattern as course_sections lines 1587-1603).
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS chat_group_starred_messages (
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          message_id UUID NOT NULL REFERENCES chat_group_messages(id) ON DELETE CASCADE,
          starred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (member_id, message_id)
        )
      `),
      // Sprint 3 (2026-08-19) — Link preview card stored alongside the message.
      prisma.$executeRawUnsafe(`
        ALTER TABLE chat_group_messages
          ADD COLUMN IF NOT EXISTS link_preview JSONB
      `),
      // DM parity — media, reply, edit, delete, per-message read receipts.
      // body was NOT NULL — must allow media-only messages now.
      prisma.$executeRawUnsafe(`
        ALTER TABLE direct_messages
          ALTER COLUMN body DROP NOT NULL,
          ADD COLUMN IF NOT EXISTS media_url TEXT,
          ADD COLUMN IF NOT EXISTS media_type VARCHAR(20),
          ADD COLUMN IF NOT EXISTS reply_to_id UUID,
          ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS deleted_for_everyone BOOLEAN NOT NULL DEFAULT false,
          ADD COLUMN IF NOT EXISTS read_by_admin_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS read_by_member_at TIMESTAMPTZ,
          ADD COLUMN IF NOT EXISTS forwarded_from_message_id UUID
      `),
      // DM reactions — mirrors chat_group_reactions but keys on
      // (message, sender_type, sender_id) since senders can be admins or
      // members.
      // One statement per call: a multi-statement call fails as a prepared
      // statement, which left this table uncreated.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS direct_message_reactions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          message_id UUID NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,
          sender_type VARCHAR(20) NOT NULL CHECK (sender_type IN ('admin', 'member')),
          sender_id UUID NOT NULL,
          emoji TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (message_id, sender_type, sender_id, emoji)
        )
      `).then(() => prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS idx_direct_message_reactions_message ON direct_message_reactions(message_id)`
      )),
      // Presence — "last seen at" per member. Written on socket disconnect;
      // exposed by chat-groups/presence + DM headers.
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ
      `),
      // Test accounts: unlock every course/mentorship video (lib/unlockAllVideos.ts).
      prisma.$executeRawUnsafe(`
        ALTER TABLE members
          ADD COLUMN IF NOT EXISTS unlock_all_videos BOOLEAN NOT NULL DEFAULT FALSE
      `),
      // ── Advertisement campaigns (2026-08-06) — TBT_ADS_SPECKIT.md §3 ──
      // These DO have Prisma models (see schema.prisma); this block is the
      // belt-and-braces bootstrap plus the CHECK constraints Prisma can't
      // express. All four tables live in ONE statement because the child
      // tables carry FKs to ad_campaigns — separate entries in this
      // Promise.all would race.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS ad_campaigns (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          campaign_code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT,
          status TEXT NOT NULL DEFAULT 'draft',
          priority INTEGER NOT NULL DEFAULT 0,
          media_type TEXT NOT NULL,
          media_url TEXT,
          bunny_video_id TEXT,
          hls_url TEXT,
          thumbnail_url TEXT,
          fallback_media_url TEXT,
          media_duration_seconds INTEGER,
          object_fit TEXT NOT NULL DEFAULT 'contain',
          background_color TEXT,
          autoplay BOOLEAN NOT NULL DEFAULT true,
          muted BOOLEAN NOT NULL DEFAULT true,
          loop BOOLEAN NOT NULL DEFAULT false,
          start_at TIMESTAMPTZ NOT NULL,
          end_at TIMESTAMPTZ NOT NULL,
          timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
          daily_start_time TEXT,
          daily_end_time TEXT,
          active_days JSONB,
          target_platforms JSONB NOT NULL,
          target_os JSONB,
          placements JSONB NOT NULL,
          target_routes JSONB,
          audience_config JSONB NOT NULL,
          batch_ids JSONB,
          trigger_type TEXT NOT NULL,
          trigger_config JSONB NOT NULL,
          frequency_config JSONB NOT NULL,
          skip_config JSONB NOT NULL,
          close_config JSONB NOT NULL,
          cta_config JSONB,
          analytics_config JSONB,
          max_total_impressions BIGINT,
          current_impression_count BIGINT NOT NULL DEFAULT 0,
          created_by UUID,
          updated_by UUID,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS "ad_campaigns_status_start_at_end_at_idx" ON ad_campaigns(status, start_at, end_at);
        CREATE INDEX IF NOT EXISTS "ad_campaigns_status_priority_start_at_idx" ON ad_campaigns(status, priority DESC, start_at);

        CREATE TABLE IF NOT EXISTS ad_impressions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          campaign_id UUID NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
          member_id UUID,
          anonymous_id TEXT,
          display_token TEXT NOT NULL UNIQUE,
          session_id TEXT NOT NULL,
          platform TEXT NOT NULL,
          placement TEXT NOT NULL,
          route TEXT,
          displayed_at TIMESTAMPTZ,
          playback_started_at TIMESTAMPTZ,
          completed_at TIMESTAMPTZ,
          skipped_at TIMESTAMPTZ,
          closed_at TIMESTAMPTZ,
          clicked_at TIMESTAMPTZ,
          watched_seconds NUMERIC(10,2) NOT NULL DEFAULT 0,
          completion_percentage NUMERIC(5,2) NOT NULL DEFAULT 0,
          skip_available_after_seconds NUMERIC(10,2),
          user_agent TEXT,
          device_info JSONB,
          metadata JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS "ad_impressions_campaign_id_created_at_idx" ON ad_impressions(campaign_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS "ad_impressions_member_id_campaign_id_idx" ON ad_impressions(member_id, campaign_id);
        CREATE INDEX IF NOT EXISTS "ad_impressions_anonymous_id_campaign_id_idx" ON ad_impressions(anonymous_id, campaign_id);
        CREATE INDEX IF NOT EXISTS "ad_impressions_session_id_campaign_id_idx" ON ad_impressions(session_id, campaign_id);

        CREATE TABLE IF NOT EXISTS ad_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          campaign_id UUID NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
          impression_id UUID,
          member_id UUID,
          event_type TEXT NOT NULL,
          event_timestamp TIMESTAMPTZ NOT NULL,
          elapsed_seconds NUMERIC(10,2),
          completion_percentage NUMERIC(5,2),
          platform TEXT,
          placement TEXT,
          metadata JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS "ad_events_campaign_id_event_type_created_at_idx" ON ad_events(campaign_id, event_type, created_at DESC);
        CREATE INDEX IF NOT EXISTS "ad_events_impression_id_idx" ON ad_events(impression_id);

        CREATE TABLE IF NOT EXISTS ad_user_frequency (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          campaign_id UUID NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
          subject_key TEXT NOT NULL,
          member_id UUID,
          anonymous_id TEXT,
          session_id TEXT NOT NULL,
          day_bucket TEXT NOT NULL,
          impression_count INTEGER NOT NULL DEFAULT 0,
          last_impression_at TIMESTAMPTZ,
          last_completed_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS "ad_user_frequency_campaign_id_subject_key_idx" ON ad_user_frequency(campaign_id, subject_key);
        -- Named explicitly to match Prisma's generated identifier. An inline
        -- UNIQUE(...) would get a Postgres auto-name that truncates differently
        -- from Prisma's, so prisma db push would add a SECOND unique index on
        -- the same columns. Index names are the contract here, not just the
        -- column list. (No backticks in this comment: it lives inside a JS
        -- template literal and an unescaped backtick terminates it.)
        CREATE UNIQUE INDEX IF NOT EXISTS "ad_user_frequency_campaign_id_subject_key_session_id_day_bu_key" ON ad_user_frequency(campaign_id, subject_key, session_id, day_bucket);
      `),
      // Weekly checklist (2026-08) — required/active/creator on tasks, plus a
      // multi-device FCM registration table. Week number is deliberately not
      // stored anywhere; it's always ceil(dayNumber/7). See TASK_FEATURE_SPEC.md.
      prisma.$executeRawUnsafe(`
        ALTER TABLE tasks
          ADD COLUMN IF NOT EXISTS is_required BOOLEAN NOT NULL DEFAULT true,
          ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
          ADD COLUMN IF NOT EXISTS created_by TEXT
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS notification_devices (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          fcm_token TEXT NOT NULL,
          platform VARCHAR(20),
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS notification_devices_fcm_token_key ON notification_devices(fcm_token);
        CREATE INDEX IF NOT EXISTS idx_notification_devices_member ON notification_devices(member_id);
      `),
      // Course reflections — member's written reflections per lesson, synced to DB
      // so they persist across devices (localStorage is the offline fallback only).
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS course_reflections (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          course_id TEXT NOT NULL,
          lesson_id TEXT NOT NULL,
          text TEXT NOT NULL,
          saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(member_id, course_id, lesson_id)
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_course_reflections_member_course
          ON course_reflections(member_id, course_id)
      `),
      // Lesson feedback — member's 1-10 rating + optional written feedback per
      // lesson, shown inline below the video once the lesson is completed.
      // Distinct from video_feedback_* (admin-authored per-episode questions).
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS lesson_feedback (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          course_id TEXT NOT NULL,
          lesson_id TEXT NOT NULL,
          rating INT NOT NULL,
          feedback_text TEXT,
          liked BOOLEAN,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(member_id, course_id, lesson_id)
        )
      `),
      prisma.$executeRawUnsafe(`
        ALTER TABLE lesson_feedback ADD COLUMN IF NOT EXISTS liked BOOLEAN
      `),
      prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_lesson_feedback_member_course
          ON lesson_feedback(member_id, course_id)
      `),
      // Belt-and-suspenders: extend course_episode_feedback
      // with rating + liked columns if not already present.
      prisma.$executeRawUnsafe(`ALTER TABLE course_episode_feedback ADD COLUMN IF NOT EXISTS rating INT CHECK (rating >= 1 AND rating <= 10)`).catch(() => {}),
      prisma.$executeRawUnsafe(`ALTER TABLE course_episode_feedback ADD COLUMN IF NOT EXISTS liked BOOLEAN`).catch(() => {}),
      // NOTE: lesson_feedback.liked is added in the sequential block below,
      // after CREATE TABLE completes, to avoid the Promise.all race condition.
      // ── Video Feedback (2026-08-28) ────────────────────────────────
      // Admin-configured questions per episode; member responses.
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS video_feedback_questions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          episode_id TEXT NOT NULL,
          episode_type VARCHAR(20) NOT NULL DEFAULT 'course',
          question_text TEXT NOT NULL,
          question_type VARCHAR(10) NOT NULL DEFAULT 'rating',
          sort_order INT NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
      prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_vfq_episode
          ON video_feedback_questions(episode_id, episode_type)
      `),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS video_feedback_responses (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          question_id UUID NOT NULL REFERENCES video_feedback_questions(id) ON DELETE CASCADE,
          episode_id TEXT NOT NULL,
          episode_type VARCHAR(20) NOT NULL DEFAULT 'course',
          rating_value INT CHECK (rating_value >= 1 AND rating_value <= 10),
          yes_no_value BOOLEAN,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE(member_id, question_id)
        )
      `),
    ]).catch((err) => {
      fastify.log.warn('⚠️ Some startup SQL statements failed (non-fatal):', err);
    });

    // ── chat_group_starred_messages index — must run SEQUENTIALLY after the
    // parallel block so the TABLE exists before the INDEX is created.
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_chat_group_starred_member ON chat_group_starred_messages(member_id, starred_at DESC)`
    ).catch(() => {});

    // ── Admin Assistant chats (modules/admin-assistant). Each belongs to one admin.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS admin_assistant_conversations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id UUID NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        title VARCHAR(80) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch((err) => fastify.log.warn({ err }, 'admin_assistant_conversations DDL failed'));
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS admin_assistant_messages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        conversation_id UUID NOT NULL REFERENCES admin_assistant_conversations(id) ON DELETE CASCADE,
        role VARCHAR(10) NOT NULL,
        content TEXT NOT NULL,
        tools JSONB,
        cost_usd NUMERIC(10,6),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch((err) => fastify.log.warn({ err }, 'admin_assistant_messages DDL failed'));
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_admin_assistant_conv ON admin_assistant_conversations(admin_id, updated_at DESC)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_admin_assistant_msg ON admin_assistant_messages(conversation_id, created_at)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_admin_assistant_msg_created ON admin_assistant_messages(created_at)`
    ).catch(() => {});

    // ── Weekly report questions (weeks 1–18) and answers. batch_id has no FK: answers outlive the batch.
    for (const ddl of [
      `CREATE TABLE IF NOT EXISTS weekly_report_forms (
         week_number INT PRIMARY KEY CHECK (week_number BETWEEN 1 AND 18),
         questions JSONB NOT NULL,
         version INT NOT NULL DEFAULT 1,
         updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
      `CREATE TABLE IF NOT EXISTS weekly_report_answers (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
         batch_id UUID NOT NULL,
         week_number INT NOT NULL,
         course_id UUID,
         answers JSONB NOT NULL,
         submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         UNIQUE (member_id, batch_id, week_number)
       )`,
      `CREATE INDEX IF NOT EXISTS idx_weekly_report_answers_week ON weekly_report_answers(week_number, batch_id, submitted_at DESC)`,
    ]) {
      await prisma.$executeRawUnsafe(ddl).catch((err) => fastify.log.warn({ err }, 'weekly_report DDL failed'));
    }

    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_chat_group_messages_sender ON chat_group_messages(sender_member_id, created_at DESC)`,
    ).catch((err) => fastify.log.warn({ err }, 'idx_chat_group_messages_sender DDL failed'));
    // My Workspace → Member Activity: when each admin last opened the log.
    await prisma.$executeRawUnsafe(
      `CREATE TABLE IF NOT EXISTS admin_activity_seen (
         admin_id UUID PRIMARY KEY REFERENCES admins(id) ON DELETE CASCADE,
         seen_at TIMESTAMPTZ NOT NULL
       )`,
    ).catch((err) => fastify.log.warn({ err }, 'admin_activity_seen DDL failed'));

    // ── TBT Assistant for members (modules/help-bot). Off for everyone unless the
    // member is a tester or the audience is 'all' (admin → Member Assistant).
    for (const ddl of [
      `CREATE TABLE IF NOT EXISTS help_bot_settings (
         id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
         audience VARCHAR(10) NOT NULL DEFAULT 'testers',
         daily_limit INT NOT NULL DEFAULT 50,
         updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
      `INSERT INTO help_bot_settings (id) VALUES (TRUE) ON CONFLICT DO NOTHING`,
      `CREATE TABLE IF NOT EXISTS help_bot_testers (
         member_id UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
         added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
      `CREATE TABLE IF NOT EXISTS help_bot_conversations (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
         title VARCHAR(80) NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
      `CREATE TABLE IF NOT EXISTS help_bot_messages (
         id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
         conversation_id UUID NOT NULL REFERENCES help_bot_conversations(id) ON DELETE CASCADE,
         role VARCHAR(10) NOT NULL,
         content TEXT NOT NULL,
         tools JSONB,
         actions JSONB,
         rating SMALLINT,
         cost_usd NUMERIC(10,6),
         created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
      // AI credits charged for an answer (lib/aiCredits.ts); NULL = not charged.
      `ALTER TABLE help_bot_messages ADD COLUMN IF NOT EXISTS credits_charged INT`,
      `CREATE INDEX IF NOT EXISTS idx_help_bot_conv ON help_bot_conversations(member_id, updated_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_help_bot_msg ON help_bot_messages(conversation_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_help_bot_msg_created ON help_bot_messages(created_at)`,
      `CREATE TABLE IF NOT EXISTS member_habit_answers (
         member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
         habit_id UUID NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
         answer_date DATE NOT NULL,
         done BOOLEAN NOT NULL,
         updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         PRIMARY KEY (member_id, habit_id, answer_date)
       )`,
      // Suggested next questions shown under an answer; an admin's review of a poor answer.
      `ALTER TABLE help_bot_messages ADD COLUMN IF NOT EXISTS follow_ups JSONB`,
      `ALTER TABLE help_bot_messages ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ`,
      // Each member's own assistant settings: what it remembers, voice, daily credit cap.
      `CREATE TABLE IF NOT EXISTS help_bot_member_prefs (
         member_id UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
         memory TEXT,
         voice_lang VARCHAR(10) NOT NULL DEFAULT 'tanglish',
         voice_name VARCHAR(20) NOT NULL DEFAULT 'Zephyr',
         voice_pace VARCHAR(10) NOT NULL DEFAULT 'normal',
         daily_credit_cap INT,
         updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
      // Chats are kept for 90 days.
      `DELETE FROM help_bot_conversations WHERE updated_at < NOW() - INTERVAL '90 days'`,
    ]) {
      await prisma.$executeRawUnsafe(ddl).catch((err) => fastify.log.warn({ err }, 'help_bot DDL failed'));
    }

    // ── Admin-scheduled group-chat messages (one-time or daily). Sent by the
    // sweep in jobs/chatScheduledMessages.ts; rules in lib/chatScheduleLogic.ts.
    // Runs after the parallel block so chat_groups exists for the FK.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS chat_group_scheduled_messages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        group_id UUID NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        schedule_type VARCHAR(10) NOT NULL,
        send_at TIMESTAMPTZ,
        start_date DATE,
        time_of_day VARCHAR(5),
        end_date DATE,
        next_run_at TIMESTAMPTZ,
        status VARCHAR(12) NOT NULL DEFAULT 'active',
        created_by_admin_id UUID,
        sent_count INT NOT NULL DEFAULT 0,
        last_sent_at TIMESTAMPTZ,
        last_message_id UUID,
        last_error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch((err) => fastify.log.warn({ err }, 'chat_group_scheduled_messages DDL failed'));
    // weekly/monthly added 2026-11-21 — the first version had a CHECK allowing
    // only once/daily. Valid values are enforced in lib/chatScheduleLogic.ts.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE chat_group_scheduled_messages DROP CONSTRAINT IF EXISTS chat_group_scheduled_messages_schedule_type_check`
    ).catch(() => {});
    // Relative-day messages: the group's start date is its linked batch's
    // starts_at, or a custom date; day_number counts from it (1 = that date).
    await prisma.$executeRawUnsafe(
      `ALTER TABLE chat_groups ADD COLUMN IF NOT EXISTS schedule_batch_id UUID`
    ).catch((err) => fastify.log.warn({ err }, 'chat_groups.schedule_batch_id DDL failed'));
    await prisma.$executeRawUnsafe(
      `ALTER TABLE chat_groups ADD COLUMN IF NOT EXISTS schedule_start_date DATE`
    ).catch((err) => fastify.log.warn({ err }, 'chat_groups.schedule_start_date DDL failed'));
    await prisma.$executeRawUnsafe(
      `ALTER TABLE chat_group_scheduled_messages ADD COLUMN IF NOT EXISTS day_number INT`
    ).catch((err) => fastify.log.warn({ err }, 'chat_group_scheduled_messages.day_number DDL failed'));
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_chat_sched_due ON chat_group_scheduled_messages(next_run_at) WHERE status = 'active'`
    ).catch(() => {});
    for (const ddl of WHATSAPP_GROUP_COPY_DDL) {
      await prisma.$executeRawUnsafe(ddl).catch((err) => fastify.log.warn({ err }, 'whatsapp group copy DDL failed'));
    }
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_chat_sched_group ON chat_group_scheduled_messages(group_id, created_at DESC)`
    ).catch(() => {});

    // Group-chat polls — after the parallel block so chat_group_messages exists.
    for (const ddl of [...CHAT_POLL_DDL, ...CHAT_LOCATION_DDL]) {
      await prisma.$executeRawUnsafe(ddl).catch((err) => fastify.log.warn({ err }, 'chat poll/location DDL failed'));
    }

    // lesson_feedback.liked — must run after the parallel block because the
    // CREATE TABLE and ALTER TABLE ran in parallel, creating a race condition
    // where the ALTER could fire before the table existed (silently failing via
    // .catch). Running sequentially here guarantees the table exists first.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE lesson_feedback ADD COLUMN IF NOT EXISTS liked BOOLEAN`
    ).catch(() => {});

    // ── Course Sections — must run SEQUENTIALLY after the parallel block ──
    // CREATE TABLE must complete before the FK on course_episodes can reference
    // it; running these in the parallel Promise.all above causes a race
    // condition that silently drops the section_id column and the table itself.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS course_sections (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        course_id  UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title      TEXT NOT NULL,
        description TEXT,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch((err) => { fastify.log.warn('⚠️ course_sections CREATE failed:', err); });
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS idx_course_sections_course ON course_sections(course_id)
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      ALTER TABLE course_episodes ADD COLUMN IF NOT EXISTS section_id UUID REFERENCES course_sections(id) ON DELETE SET NULL
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      ALTER TABLE course_sections ADD COLUMN IF NOT EXISTS timer_seconds INT
    `).catch(() => {});
    // Restrict Access (admin-only): mentorship videos released in monthly sets.
    // access_set on a chapter = which set it belongs to (NULL = Set 1). See lib/restrictedAccess.ts.
    await prisma.$executeRawUnsafe(`
      ALTER TABLE course_sections ADD COLUMN IF NOT EXISTS access_set INT
    `).catch(() => {});
    // Shopify Tech Setup Form — filled before the e-commerce course videos (lib/ecommerceSetupForm.ts).
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS ecommerce_setup_forms (
        member_id      UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        full_name      TEXT NOT NULL,
        email          TEXT NOT NULL,
        company_name   TEXT NOT NULL,
        phone          TEXT NOT NULL,
        address        TEXT,
        street_address TEXT,
        country        VARCHAR(2),
        city           TEXT,
        state          TEXT,
        postal_code    VARCHAR(12),
        submitted_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        review_status  VARCHAR(20) NOT NULL DEFAULT 'pending',
        review_note    TEXT,
        reviewed_at    TIMESTAMPTZ,
        reviewed_by    TEXT
      )
    `).catch((err) => { fastify.log.warn({ err }, 'ecommerce_setup_forms CREATE failed'); });
    // "Do you have an existing e-commerce website?" (2026-12-25): a Yes answer
    // stores only the website URL + domain, so the name/email/company/phone
    // columns may now be empty. NULL has_existing_store = submitted before the question.
    for (const sql of [
      `ALTER TABLE ecommerce_setup_forms ADD COLUMN IF NOT EXISTS has_existing_store BOOLEAN`,
      `ALTER TABLE ecommerce_setup_forms ADD COLUMN IF NOT EXISTS website_url TEXT`,
      `ALTER TABLE ecommerce_setup_forms ADD COLUMN IF NOT EXISTS domain_name TEXT`,
      `ALTER TABLE ecommerce_setup_forms ALTER COLUMN full_name DROP NOT NULL`,
      `ALTER TABLE ecommerce_setup_forms ALTER COLUMN email DROP NOT NULL`,
      `ALTER TABLE ecommerce_setup_forms ALTER COLUMN company_name DROP NOT NULL`,
      `ALTER TABLE ecommerce_setup_forms ALTER COLUMN phone DROP NOT NULL`,
    ]) {
      await prisma.$executeRawUnsafe(sql).catch((err) => { fastify.log.warn({ err, sql }, 'ecommerce_setup_forms ALTER failed'); });
    }
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_access_restrictions (
        member_id  UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        enabled    BOOLEAN NOT NULL DEFAULT false,
        enabled_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by TEXT
      )
    `).catch((err) => { fastify.log.warn({ err }, 'member_access_restrictions CREATE failed'); });
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_course_access_sets (
        member_id       UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        course_id       UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        unlocked_set    INT NOT NULL DEFAULT 1,
        set_unlocked_at TIMESTAMPTZ,
        unlocked_by     TEXT,
        PRIMARY KEY (member_id, course_id)
      )
    `).catch((err) => { fastify.log.warn({ err }, 'member_course_access_sets CREATE failed'); });
    // timer_seconds on episodes was added to the parallel block but may have been
    // skipped if the parallel block failed; ensure it exists here too.
    await prisma.$executeRawUnsafe(`
      ALTER TABLE course_episodes ADD COLUMN IF NOT EXISTS timer_seconds INT
    `).catch(() => {});
    // course_episode_id FK columns are now managed by Prisma schema
    // (AppResource.courseEpisodeId and Task.courseEpisodeId added 2026-09-24).
    // Per-task completion mode (2026-09): admin decides, per task, whether a
    // member submission is instantly self-approved (SELF_ASSESSMENT) or held
    // for admin review before it counts as complete (ADMIN_CHECK). Default is
    // ADMIN_CHECK — the conservative choice, since it matches the review UI
    // that already existed for episode tasks before any member-facing submit
    // flow existed, and it never changes behavior for the pre-existing
    // batch/program task review flow (which already always gates on admin
    // approval regardless of this column).
    await prisma.$executeRawUnsafe(`
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completion_mode VARCHAR(20) NOT NULL DEFAULT 'ADMIN_CHECK'
    `).catch(() => {});

    // Streak Points — video side (2026-09). Per-episode point value, admin-set,
    // paid into the existing points_ledger on first-ever completion of that
    // episode. Task-side streak points needed no new column: Task.base_points +
    // the completion_mode flow above already pay into points_ledger exactly once
    // per task per member.
    await prisma.$executeRawUnsafe(`
      ALTER TABLE course_episodes ADD COLUMN IF NOT EXISTS streak_points INT NOT NULL DEFAULT 0
    `).catch(() => {});
    // Belt-and-suspenders DB-level dedup for video streak-point awards. Scoped by
    // reference_type so it can never collide with (or constrain) the pre-existing
    // task_submission/milestone/batch_day points_ledger rows written elsewhere.
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS points_ledger_episode_completion_dedup
      ON points_ledger (member_id, reference_id) WHERE reference_type = 'episode_completion'
    `).catch(() => {});

    // (Removed 2026-10-13) A one-time backfill from 2026-07-14 used to run here on
    // every startup: `UPDATE courses SET is_published = true WHERE is_active =
    // true AND is_published = false`. It completed long ago, and re-running it on
    // each deploy silently re-published every course an admin had unpublished.
    // Do not reintroduce data backfills into startup code — they run on every boot.

    // Master-data seed: harvest distinct city + state values from
    // existing members into the master tables. Idempotent — the
    // ON CONFLICT clause preserves whatever's already there. Runs
    // AFTER the CREATE TABLE block above so the target tables exist
    // and BEFORE any request lands so the first admin who opens the
    // city dropdown sees historical values, not an empty list.
    //
    // Deliberately does NOT touch member.city / member.state — those
    // values remain untouched on the row. The master table is a
    // parallel index of "values that have been used", not a source
    // of truth.
    await Promise.all([
      prisma.$executeRawUnsafe(`
        INSERT INTO cities (name)
        SELECT DISTINCT INITCAP(TRIM(city))
        FROM members
        WHERE city IS NOT NULL AND TRIM(city) <> ''
        ON CONFLICT (lower(name)) DO NOTHING
      `),
      prisma.$executeRawUnsafe(`
        INSERT INTO states (name)
        SELECT DISTINCT INITCAP(TRIM(state))
        FROM members
        WHERE state IS NOT NULL AND TRIM(state) <> ''
        ON CONFLICT (lower(name)) DO NOTHING
      `),
    ]).catch((err) => {
      fastify.log.warn('⚠️ Master-data seed failed (non-fatal):', err);
    });

    // Nav item inserts (run after table locks from above are released)
    await Promise.all([
      prisma.$executeRawUnsafe(`
        INSERT INTO nav_items (id, label, href, "order", is_visible, created_at, updated_at)
        SELECT gen_random_uuid(), 'Task', '/batch-program',
               COALESCE((SELECT MAX("order") FROM nav_items), 0) + 1,
               true, NOW(), NOW()
        WHERE NOT EXISTS (SELECT 1 FROM nav_items WHERE href = '/batch-program')
      `),
      prisma.$executeRawUnsafe(`
        INSERT INTO nav_items (id, label, href, "order", is_visible, created_at, updated_at)
        SELECT gen_random_uuid(), 'Courses', '/courses',
               COALESCE((SELECT MAX("order") FROM nav_items), 0) + 1,
               true, NOW(), NOW()
        WHERE NOT EXISTS (SELECT 1 FROM nav_items WHERE href = '/courses')
      `),
    ]).catch(() => {});

    // Ensure admin_notifications exists even if the main startup batch above partially failed
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS admin_notifications (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        type VARCHAR(50) NOT NULL DEFAULT 'info',
        metadata JSONB,
        is_read BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});

    // Ad campaign CHECK constraints — Prisma cannot express these, and they
    // must run after ad_campaigns exists. ADD CONSTRAINT has no IF NOT EXISTS,
    // so each is wrapped to swallow the duplicate_object error on re-run.
    await prisma.$executeRawUnsafe(`
      DO $$
      BEGIN
        BEGIN
          ALTER TABLE ad_campaigns ADD CONSTRAINT ad_campaigns_status_chk
            CHECK (status IN ('draft','scheduled','active','paused','completed','archived'));
        EXCEPTION WHEN duplicate_object THEN NULL; END;
        BEGIN
          ALTER TABLE ad_campaigns ADD CONSTRAINT ad_campaigns_media_type_chk
            CHECK (media_type IN ('image','video'));
        EXCEPTION WHEN duplicate_object THEN NULL; END;
        BEGIN
          ALTER TABLE ad_campaigns ADD CONSTRAINT ad_campaigns_object_fit_chk
            CHECK (object_fit IN ('contain','cover','fill'));
        EXCEPTION WHEN duplicate_object THEN NULL; END;
        BEGIN
          ALTER TABLE ad_campaigns ADD CONSTRAINT ad_campaigns_dates_chk
            CHECK (end_at > start_at);
        EXCEPTION WHEN duplicate_object THEN NULL; END;
        BEGIN
          ALTER TABLE ad_campaigns ADD CONSTRAINT ad_campaigns_priority_chk
            CHECK (priority BETWEEN 0 AND 1000);
        EXCEPTION WHEN duplicate_object THEN NULL; END;
        BEGIN
          ALTER TABLE ad_campaigns ADD CONSTRAINT ad_campaigns_impressions_chk
            CHECK (max_total_impressions IS NULL OR max_total_impressions >= 0);
        EXCEPTION WHEN duplicate_object THEN NULL; END;
      END $$;
    `).catch(() => {});

    // ── MG-01: Plan Entitlements (2026-09-08) ───────────────────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS plan_entitlements (
        id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        plan               VARCHAR(50) NOT NULL UNIQUE,
        tech_support_days  INT NOT NULL DEFAULT 0,
        ad_support_days    INT NOT NULL DEFAULT 0,
        group_call_count   INT NOT NULL DEFAULT 0,
        call_credit_count  INT NOT NULL DEFAULT 0,
        one_to_one_enabled BOOLEAN NOT NULL DEFAULT false,
        updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS support_usage (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id   UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        batch_id    UUID REFERENCES batches(id) ON DELETE SET NULL,
        type        VARCHAR(50) NOT NULL,
        notes       TEXT,
        recorded_by TEXT,
        used_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_support_usage_member ON support_usage(member_id)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_support_usage_type ON support_usage(member_id, type)`
    ).catch(() => {});
    // Seed default entitlements — ON CONFLICT DO NOTHING so re-runs are safe
    await prisma.$executeRawUnsafe(`
      INSERT INTO plan_entitlements (plan, tech_support_days, ad_support_days, group_call_count, call_credit_count, one_to_one_enabled)
      VALUES
        ('free',       0,  0,  0, 0, false),
        ('starter',    2,  2,  4, 0, false),
        ('premium',    5,  5, 10, 1, true),
        ('vip',       10, 10, 20, 3, true),
        ('enterprise', 0,  0,  0, 0, false)
      ON CONFLICT (plan) DO NOTHING
    `).catch(() => {});

    // ── MG-02: Program-Wide Lifelines (2026-09-08) ──────────────────────────
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_batch_settings ADD COLUMN IF NOT EXISTS lifelines_total INT NOT NULL DEFAULT 3`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_batch_settings ADD COLUMN IF NOT EXISTS lifelines_used INT NOT NULL DEFAULT 0`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE lifeline_usages ADD COLUMN IF NOT EXISTS episode_id UUID REFERENCES course_episodes(id) ON DELETE SET NULL`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE lifeline_usages ADD COLUMN IF NOT EXISTS context VARCHAR(50) DEFAULT 'task'`
    ).catch(() => {});

    // ── MG-03: Multi-Stage Process Tasks (2026-09-08) ───────────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS task_processes (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        batch_id    UUID REFERENCES batches(id) ON DELETE CASCADE,
        program_id  UUID REFERENCES programs(id) ON DELETE CASCADE,
        day_number  INT,
        title       TEXT NOT NULL,
        description TEXT,
        position    INT NOT NULL DEFAULT 0,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_task_processes_batch ON task_processes(batch_id, day_number)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS process_id UUID REFERENCES task_processes(id) ON DELETE SET NULL`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS stage_position INT`
    ).catch(() => {});

    // ── MG-04: Early Completion Bonus (2026-09-08) ───────────────────────────
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_episode_progress ADD COLUMN IF NOT EXISTS timer_started_at TIMESTAMPTZ`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_episode_progress ADD COLUMN IF NOT EXISTS timer_seconds INT`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_episode_progress ADD COLUMN IF NOT EXISTS completed_early BOOLEAN DEFAULT false`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS early_completion_bonus_xp INT NOT NULL DEFAULT 5`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TYPE "XpSource" ADD VALUE IF NOT EXISTS 'early_completion'`
    ).catch(() => {});

    // ── MG-05: Buy Extra Support / Call Credits (2026-09-08) ─────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS credit_purchases (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        credit_type  VARCHAR(50) NOT NULL,
        quantity     INT NOT NULL DEFAULT 1,
        amount_inr   DECIMAL(10,2) NOT NULL,
        status       VARCHAR(50) NOT NULL DEFAULT 'pending',
        payment_ref  TEXT,
        admin_note   TEXT,
        reviewed_by  TEXT,
        reviewed_at  TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_credit_purchases_member ON credit_purchases(member_id)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_credit_purchases_status ON credit_purchases(status)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS credit_pricing (
        credit_type  VARCHAR(50) PRIMARY KEY,
        price_inr    DECIMAL(10,2) NOT NULL,
        label        TEXT NOT NULL,
        description  TEXT,
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      INSERT INTO credit_pricing (credit_type, price_inr, label, description) VALUES
        ('tech_support',   999,  'Tech Support Session',   '45-minute tech support call'),
        ('ad_support',     999,  'Ad Support Session',     '45-minute ad review session'),
        ('group_call_45',  499,  '45-min Group Call',      'Extra group call slot'),
        ('group_call_60',  699,  '60-min Group Call',      'Extra group call slot'),
        ('one_to_one_45', 1999,  'One-to-One (45 min)',    'Personalised call with coach'),
        ('one_to_one_60', 2999,  'One-to-One (60 min)',    'Personalised call with coach'),
        ('lifeline',       199,  'Extra Lifeline',         'One focus-mode lifeline unlock')
      ON CONFLICT (credit_type) DO NOTHING
    `).catch(() => {});
    // Extra Lifeline bought online (modules/user/lifelinePurchase.ts): one row per
    // Razorpay order, so verification, the webhook and the reconciliation job can
    // check ownership/amount and credit at most once (LIFELINE_ORDERS_DDL, top of this file).
    for (const ddl of LIFELINE_ORDERS_DDL) {
      await prisma.$executeRawUnsafe(ddl).catch(() => {});
    }

    // ── Course Modules (2026-09-09) ──────────────────────────────────────────
    // Named topic areas within a course (e.g. E-commerce, Service, Coaching).
    // Episodes can belong to multiple modules via the junction table.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS course_modules (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch((err) => { fastify.log.warn('⚠️ course_modules CREATE failed:', err); });
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_course_modules_course ON course_modules(course_id)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE course_modules ADD COLUMN IF NOT EXISTS thumbnail_url TEXT`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS course_episode_modules (
        episode_id UUID NOT NULL REFERENCES course_episodes(id) ON DELETE CASCADE,
        module_id UUID NOT NULL REFERENCES course_modules(id) ON DELETE CASCADE,
        PRIMARY KEY (episode_id, module_id)
      )
    `).catch((err) => { fastify.log.warn('⚠️ course_episode_modules CREATE failed:', err); });
    // Seed E-commerce, Service, Coaching for every course that has no modules yet.
    // All existing episodes are assigned to all 3 modules so nothing is hidden by default.
    await prisma.$executeRawUnsafe(`
      DO $$
      DECLARE
        c RECORD;
        m_ecom UUID;
        m_svc UUID;
        m_coach UUID;
      BEGIN
        FOR c IN SELECT id FROM courses LOOP
          IF NOT EXISTS (SELECT 1 FROM course_modules WHERE course_id = c.id) THEN
            INSERT INTO course_modules (course_id, title, sort_order)
              VALUES (c.id, 'E-commerce', 0) RETURNING id INTO m_ecom;
            INSERT INTO course_modules (course_id, title, sort_order)
              VALUES (c.id, 'Service', 1) RETURNING id INTO m_svc;
            INSERT INTO course_modules (course_id, title, sort_order)
              VALUES (c.id, 'Coaching', 2) RETURNING id INTO m_coach;
            INSERT INTO course_episode_modules (episode_id, module_id)
              SELECT e.id, m.id
              FROM course_episodes e
              CROSS JOIN (VALUES (m_ecom), (m_svc), (m_coach)) AS m(id)
              WHERE e.course_id = c.id
              ON CONFLICT DO NOTHING;
          END IF;
        END LOOP;
      END $$
    `).catch(() => {});

    // ── Psychometric Assessment (2026-09-22) ────────────────────────────────
    // Standalone test available to all members from the profile page.
    // questions: admin-managed; responses: one per submission (members can retake).
    // Sequential awaits required so the unique index exists before the seed INSERT runs.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psychometric_questions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        question_text TEXT NOT NULL,
        category VARCHAR(100) NOT NULL,
        options JSONB NOT NULL DEFAULT '[]',
        sort_order INT NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psychometric_questions_active ON psychometric_questions(is_active, sort_order)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS idx_psychometric_questions_text ON psychometric_questions (question_text)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psychometric_responses (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        answers JSONB NOT NULL DEFAULT '{}',
        results JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psychometric_responses_member ON psychometric_responses(member_id, created_at DESC)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      INSERT INTO psychometric_questions (question_text, category, options, sort_order) VALUES
        ('How clearly can you describe your business 5 years from now?', 'Vision', '[{"id":"a","text":"I have a specific written vision with clear milestones","score":4},{"id":"b","text":"I have a general idea of where I want to go","score":3},{"id":"c","text":"I think about it sometimes but haven''t defined it clearly","score":2},{"id":"d","text":"I focus on today rather than the future","score":1}]', 1),
        ('When setting goals, how do you approach them?', 'Vision', '[{"id":"a","text":"I set SMART goals with deadlines and track progress weekly","score":4},{"id":"b","text":"I set goals at the start of the year and review occasionally","score":3},{"id":"c","text":"I have loose goals in mind but rarely write them down","score":2},{"id":"d","text":"I prefer to go with the flow rather than set goals","score":1}]', 2),
        ('How aligned is your daily work with your long-term vision?', 'Vision', '[{"id":"a","text":"Every day I can trace my tasks back to my big vision","score":4},{"id":"b","text":"Most weeks my work connects to my long-term plan","score":3},{"id":"c","text":"Sometimes I lose track of the bigger picture in daily tasks","score":2},{"id":"d","text":"Day-to-day survival takes priority over long-term thinking","score":1}]', 3),
        ('How consistently do you complete what you start?', 'Execution', '[{"id":"a","text":"I finish almost everything I commit to","score":4},{"id":"b","text":"I complete most things but sometimes lose momentum","score":3},{"id":"c","text":"I start many things but struggle to see them through","score":2},{"id":"d","text":"I often get distracted and leave things incomplete","score":1}]', 4),
        ('How do you handle a large, complex task?', 'Execution', '[{"id":"a","text":"I break it into small steps, schedule them, and execute systematically","score":4},{"id":"b","text":"I plan a bit and then dive in, adjusting as I go","score":3},{"id":"c","text":"I tend to procrastinate until the deadline is close","score":2},{"id":"d","text":"I feel overwhelmed and find it hard to start","score":1}]', 5),
        ('How disciplined is your daily work routine?', 'Execution', '[{"id":"a","text":"I have a structured routine I stick to 5+ days a week","score":4},{"id":"b","text":"I have a loose routine that works most days","score":3},{"id":"c","text":"My routine varies a lot depending on how I feel","score":2},{"id":"d","text":"I don''t have a regular work routine","score":1}]', 6),
        ('How do you handle disagreements within your team or business?', 'Leadership', '[{"id":"a","text":"I address conflicts directly and find win-win resolutions","score":4},{"id":"b","text":"I try to resolve things but sometimes avoid tough conversations","score":3},{"id":"c","text":"I tend to let things settle on their own","score":2},{"id":"d","text":"Conflicts make me uncomfortable and I don''t handle them well","score":1}]', 7),
        ('How do people typically respond to your ideas and direction?', 'Leadership', '[{"id":"a","text":"People are motivated and energized when I share my vision","score":4},{"id":"b","text":"Most people are supportive, a few are skeptical","score":3},{"id":"c","text":"Mixed responses — I''m still developing my communication skills","score":2},{"id":"d","text":"I find it hard to get others aligned with my ideas","score":1}]', 8),
        ('How do you develop the people around you?', 'Leadership', '[{"id":"a","text":"I actively mentor, delegate, and invest in others'' growth","score":4},{"id":"b","text":"I support growth when asked but don''t proactively push it","score":3},{"id":"c","text":"I haven''t thought much about developing others yet","score":2},{"id":"d","text":"I prefer doing things myself rather than trusting others","score":1}]', 9),
        ('When you face a business problem, what do you typically do?', 'Innovation', '[{"id":"a","text":"I research, brainstorm multiple solutions, and test quickly","score":4},{"id":"b","text":"I think it through and come up with a solution I believe in","score":3},{"id":"c","text":"I look for how others solved similar problems","score":2},{"id":"d","text":"I wait to see if the problem resolves itself","score":1}]', 10),
        ('How do you stay updated on industry trends?', 'Innovation', '[{"id":"a","text":"I actively follow trends, attend events, and apply learnings regularly","score":4},{"id":"b","text":"I read or watch content when I can and apply some learnings","score":3},{"id":"c","text":"I am aware of trends but don''t actively keep up","score":2},{"id":"d","text":"I focus on my current work more than industry trends","score":1}]', 11),
        ('How often do you experiment with new ideas in your business?', 'Innovation', '[{"id":"a","text":"I run small experiments every month","score":4},{"id":"b","text":"I try new things a few times a year","score":3},{"id":"c","text":"I try new things occasionally when pushed","score":2},{"id":"d","text":"I prefer to stick with what already works","score":1}]', 12),
        ('How do you respond when a business plan fails?', 'Resilience', '[{"id":"a","text":"I analyze what went wrong, learn from it, and pivot quickly","score":4},{"id":"b","text":"I take some time to recover, then replan with new learnings","score":3},{"id":"c","text":"Setbacks discourage me for a significant period","score":2},{"id":"d","text":"Failures make me question if I should continue","score":1}]', 13),
        ('How do you manage stress during challenging business periods?', 'Resilience', '[{"id":"a","text":"I have healthy coping strategies and stay productive under pressure","score":4},{"id":"b","text":"I manage stress reasonably well most of the time","score":3},{"id":"c","text":"Stress affects my focus and decision-making more than I''d like","score":2},{"id":"d","text":"I struggle significantly with stress and pressure","score":1}]', 14),
        ('What is your attitude toward criticism and feedback?', 'Resilience', '[{"id":"a","text":"I actively seek feedback and use it to improve consistently","score":4},{"id":"b","text":"I accept feedback well even when it stings","score":3},{"id":"c","text":"I accept feedback but find it hard to act on sometimes","score":2},{"id":"d","text":"Criticism feels personal and discourages me","score":1}]', 15)
      ON CONFLICT (question_text) DO NOTHING
    `).catch(() => {});

    // ── Episode Timer Sessions (2026-09-16) ─────────────────────────────────
    // Server-side timer tracking so focus timers survive page refresh.
    // One row per (member, episode) — UPSERT resets/restarts the timer.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS lesson_timer_sessions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        episode_id UUID NOT NULL REFERENCES course_episodes(id) ON DELETE CASCADE,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        duration_seconds INT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL,
        completed_at TIMESTAMPTZ,
        last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(member_id, episode_id)
      )
    `).catch((err) => { fastify.log.warn('⚠️ lesson_timer_sessions CREATE failed:', err); });
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_lesson_timer_sessions_member ON lesson_timer_sessions(member_id)`
    ).catch(() => {});

    // ── Per-Episode Lifeline State (2026-09-16) ──────────────────────────────
    // Persists free/purchased lifeline usage per member per episode across refreshes.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS episode_lifeline_state (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        episode_id UUID NOT NULL REFERENCES course_episodes(id) ON DELETE CASCADE,
        free_used INT NOT NULL DEFAULT 0,
        purchased_used INT NOT NULL DEFAULT 0,
        total_used INT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(member_id, episode_id)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_episode_lifeline_state_member ON episode_lifeline_state(member_id)`
    ).catch(() => {});

    // Per-episode lifeline config (admin-configurable overrides)
    await prisma.$executeRawUnsafe(`
      ALTER TABLE course_episodes
        ADD COLUMN IF NOT EXISTS lifeline_enabled BOOLEAN NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS lifeline_count INT NOT NULL DEFAULT 3,
        ADD COLUMN IF NOT EXISTS lifeline_coin_cost INT NOT NULL DEFAULT 50,
        ADD COLUMN IF NOT EXISTS max_purchased_lifelines INT NOT NULL DEFAULT 5
    `).catch(() => {});

    // ── Course-scoped Lifeline Pool (2026-10-24) ─────────────────────────────
    // Replaces per-episode lifeline state with a single pool per member per course.
    // 3 free lifelines are available by default; purchased lifelines extend the pool.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_course_lifelines (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        free_used INT NOT NULL DEFAULT 0,
        purchased_total INT NOT NULL DEFAULT 0,
        purchased_used INT NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_mcl_member_course UNIQUE (member_id, course_id)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_mcl_member ON member_course_lifelines(member_id)`
    ).catch(() => {});
    // Global coin cost for purchasing one extra course lifeline
    await prisma.$executeRawUnsafe(
      `ALTER TABLE site_configs ADD COLUMN IF NOT EXISTS lifeline_coin_cost INT NOT NULL DEFAULT 50`
    ).catch(() => {});

    // ── Razorpay course payments (2026-09-23) ────────────────────────────────
    // Three separate calls — see CLAUDE.md pitfall #32 (multi-statement fails).
    await prisma.$executeRawUnsafe(
      `ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS razorpay_signature TEXT`
    ).catch(() => {});
    // RZ-01 — refund-tracking columns (2026-09-28)
    await prisma.$executeRawUnsafe(
      `ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS razorpay_refund_id TEXT`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS refunded_amount DECIMAL(10,2)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS refund_note TEXT`
    ).catch(() => {});
    // Backfill: any completed payment that has razorpay_payment_id set but
    // method != 'razorpay' was created before grantCourseAccessAfterPayment
    // stamped the method. Correct them in place — idempotent.
    await prisma.$executeRawUnsafe(
      `UPDATE course_payments
       SET method = 'razorpay', updated_at = NOW()
       WHERE razorpay_payment_id IS NOT NULL
         AND status = 'completed'
         AND method::text != 'razorpay'`
    ).catch(() => {});

    // Performance indexes for high-traffic endpoints
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_app_notifications_created_at ON app_notifications(created_at DESC)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_podcast_episodes_status_sort ON podcast_episodes(status, sort_order ASC, publish_date DESC)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_products_visible_order ON products(is_visible, "order" ASC)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_courses_module ON courses(module) WHERE module IS NOT NULL`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_workshops_title_fts ON workshops USING GIN(to_tsvector('english', coalesce(title,'')))`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_courses_title_fts ON courses USING GIN(to_tsvector('english', coalesce(title,'')))`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_course_episodes_title_fts ON course_episodes USING GIN(to_tsvector('english', coalesce(title,'')))`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_app_resources_title_fts ON app_resources USING GIN(to_tsvector('english', coalesce(title,'')))`
    ).catch(() => {});
    // Leaderboard range aggregate — ORDER BY / GROUP BY across date-filtered rows
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_tbt_activity_log_date ON tbt_activity_log(activity_date)`
    ).catch(() => {});
    // Courses catalog ORDER BY: filter on is_published, sort by is_featured + created_at
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_courses_published_featured ON courses(is_published, is_featured DESC, created_at DESC) WHERE is_published = true`
    ).catch(() => {});
    // Categories EXISTS subquery — filter by category_id where published
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_courses_category_published ON courses(category_id, is_published) WHERE is_published = true`
    ).catch(() => {});
    // Notifications list — same-table ORDER BY after switching from cross-table JOIN sort
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_app_notif_recipients_member_created ON app_notification_recipients(member_id, created_at DESC)`
    ).catch(() => {});
    // Fix C: enrollment count GROUP BY course_id in catalog query — avoids full table scan at scale
    await prisma.$executeRawUnsafe(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_course_enrollments_course_id ON course_enrollments(course_id)`
    ).catch(() => {});
    // BT-01: rename legacy "Coach" module value to "Coaching" (idempotent — no-op after first run)
    await prisma.$executeRawUnsafe(
      `UPDATE courses SET module = 'Coaching' WHERE module = 'Coach'`
    ).catch(() => {});

    // ── MP-01: Member Revenue Reports (2026-10-03) ───────────────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_revenue_reports (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id           UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        week_number         INT NOT NULL,
        year                INT NOT NULL,
        revenue_generated   DECIMAL(15,2),
        revenue_prev        DECIMAL(15,2),
        number_of_orders    INT,
        orders_prev         INT,
        ad_budget_spent     DECIMAL(15,2),
        roas                DECIMAL(8,2),
        customer_acq_cost   DECIMAL(10,2),
        organic_leads       INT,
        leads_prev          INT,
        avg_order_value     DECIMAL(10,2),
        created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE(member_id, week_number, year)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_revenue_reports_member ON member_revenue_reports(member_id, year DESC, week_number DESC)`
    ).catch(() => {});

    // ── MP-01b: Extend member_revenue_reports with Part 2 fields ─────────────
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_revenue_reports ADD COLUMN IF NOT EXISTS rto_returns_percent DECIMAL(5,2)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_revenue_reports ADD COLUMN IF NOT EXISTS conversion_rate DECIMAL(5,2)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_revenue_reports ADD COLUMN IF NOT EXISTS platform_badge TEXT`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_revenue_reports ADD COLUMN IF NOT EXISTS daily_revenue JSONB`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE member_revenue_reports ADD COLUMN IF NOT EXISTS daily_orders JSONB`
    ).catch(() => {});

    // ── MP-01c: Social Media Reports ─────────────────────────────────────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_social_reports (
        id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id             UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        week_number           INT NOT NULL,
        year                  INT NOT NULL,
        total_followers       INT,
        followers_prev        INT,
        video_views           INT,
        video_views_prev      INT,
        content_uploads       INT,
        content_upload_target INT DEFAULT 7,
        interactions          INT,
        interactions_prev     INT,
        dm_leads              INT,
        bio_link_clicks       INT,
        bio_link_clicks_prev  INT,
        updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE(member_id, week_number, year)
      )
    `).catch(() => {});

    // ── MP-02: Extend plan_entitlements with sales + content call counts ─────
    await prisma.$executeRawUnsafe(
      `ALTER TABLE plan_entitlements ADD COLUMN IF NOT EXISTS sales_call_count  INT NOT NULL DEFAULT 0`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE plan_entitlements ADD COLUMN IF NOT EXISTS content_call_count INT NOT NULL DEFAULT 0`
    ).catch(() => {});
    // Seed default values for the new columns (only updates rows where column is still 0 to keep admin overrides)
    await prisma.$executeRawUnsafe(`
      UPDATE plan_entitlements SET sales_call_count = 3,  content_call_count = 3  WHERE plan = 'starter'  AND sales_call_count = 0
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      UPDATE plan_entitlements SET sales_call_count = 7,  content_call_count = 7  WHERE plan = 'premium'  AND sales_call_count = 0
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      UPDATE plan_entitlements SET sales_call_count = 15, content_call_count = 15 WHERE plan = 'vip'      AND sales_call_count = 0
    `).catch(() => {});

    // ── Plan durations + per-member support-call numbers (2026-12-25) ───────
    // Calls per plan and duration (30/60/90/365 days). NULL = use the plan's
    // number. Rules: lib/memberCallAllocation.ts.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS plan_duration_entitlements (
        plan               TEXT NOT NULL,
        duration_days      INT  NOT NULL,
        sales_call_count   INT,
        tech_support_days  INT,
        content_call_count INT,
        ad_support_days    INT,
        call_credit_count  INT,
        group_call_count   INT,
        updated_by         UUID,
        updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (plan, duration_days)
      )
    `).catch(() => {});
    // The member's plan duration, and call numbers that replace the plan's
    // ({ "one_to_one": 2, ... }; NULL = none), set in the admin member edit view.
    await prisma.$executeRawUnsafe(`ALTER TABLE members ADD COLUMN IF NOT EXISTS plan_duration_days INT`).catch(() => {});
    await prisma.$executeRawUnsafe(`ALTER TABLE members ADD COLUMN IF NOT EXISTS support_call_overrides JSONB`).catch(() => {});

    // ── Expert Support Call booking (SUPPORT_CALLS_SPECKIT.md) ──────────────
    // Sessions published by admins/mentors per category (support_usage.type
    // values); bookings reserve quota until attendance is marked, which then
    // writes the support_usage row. meeting_url is private (join endpoint only).
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS support_call_sessions (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        category         VARCHAR(30)  NOT NULL,
        title            VARCHAR(200) NOT NULL,
        description      TEXT,
        host_admin_id    UUID REFERENCES admins(id) ON DELETE SET NULL,
        host_name        VARCHAR(120),
        starts_at        TIMESTAMPTZ  NOT NULL,
        duration_minutes INT          NOT NULL DEFAULT 45,
        capacity         INT          NOT NULL DEFAULT 1,
        meeting_url      TEXT,
        status           VARCHAR(20)  NOT NULL DEFAULT 'scheduled',
        created_by       TEXT,
        created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_support_call_sessions_category_start ON support_call_sessions(category, starts_at)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_support_call_sessions_host ON support_call_sessions(host_admin_id)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS support_call_bookings (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        session_id   UUID NOT NULL REFERENCES support_call_sessions(id) ON DELETE CASCADE,
        member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        status       VARCHAR(20) NOT NULL DEFAULT 'booked',
        booked_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        cancelled_at TIMESTAMPTZ,
        usage_id     UUID REFERENCES support_usage(id) ON DELETE SET NULL,
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    // One live booking per member per session — DB-level duplicate guard.
    await prisma.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_support_call_bookings_active ON support_call_bookings(session_id, member_id) WHERE status <> 'cancelled'`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_support_call_bookings_member ON support_call_bookings(member_id)`
    ).catch(() => {});

    // ── Modules page FAQ (2026-10-20) ────────────────────────────────────────
    // Admin-managed questions/answers shown from the FAQ button on /courses.
    // Members only ever receive published rows (GET /api/pub/module-faqs).
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS module_faqs (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        question      VARCHAR(300) NOT NULL,
        answer        TEXT NOT NULL,
        is_published  BOOLEAN NOT NULL DEFAULT FALSE,
        sort_order    INT NOT NULL DEFAULT 0,
        created_by    TEXT,
        updated_by    TEXT,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_module_faqs_published_order ON module_faqs(is_published, sort_order)`
    ).catch(() => {});
    // Optional video per FAQ (Bunny Stream, uploaded from the admin Modules FAQ page).
    await prisma.$executeRawUnsafe(`ALTER TABLE module_faqs ADD COLUMN IF NOT EXISTS video_url TEXT`).catch(() => {});
    await prisma.$executeRawUnsafe(`ALTER TABLE module_faqs ADD COLUMN IF NOT EXISTS bunny_video_id TEXT`).catch(() => {});
    // FAQ category shown as a section in the member FAQ popup (ecommerce | service | coachx); NULL = older FAQ ("General").
    await prisma.$executeRawUnsafe(`ALTER TABLE module_faqs ADD COLUMN IF NOT EXISTS category VARCHAR(20)`).catch(() => {});
    // Optional thumbnail image per FAQ (R2 public URL, uploaded from the admin Modules FAQ page).
    await prisma.$executeRawUnsafe(`ALTER TABLE module_faqs ADD COLUMN IF NOT EXISTS thumbnail_url TEXT`).catch(() => {});

    // ── Psychometric (2026-10-30) ─────────────────────────────────────────────
    // The former standalone Psychometric platform, rebuilt inside TBT (modules/
    // psychometric-platform). Admins are TBT admins, candidates are TBT members
    // (psy_candidates.member_id) or candidates migrated from the old platform
    // (source='standalone'). Ids are TEXT so migrated MongoDB ObjectIds keep their
    // values; the API returns them as `_id`. Order matters: referenced tables first.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_question_types (
        id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        name        VARCHAR(60) NOT NULL,
        description VARCHAR(300) NOT NULL,
        icon        TEXT NOT NULL DEFAULT '',
        color       VARCHAR(30) NOT NULL DEFAULT '#2563EB',
        sort_order  INT NOT NULL,
        is_active   BOOLEAN NOT NULL DEFAULT TRUE,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_question_types_name ON psy_question_types(name)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_question_types_order ON psy_question_types(sort_order)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_questions (
        id                      TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        type_id                 TEXT NOT NULL REFERENCES psy_question_types(id),
        text                    VARCHAR(500) NOT NULL,
        sort_order              INT NOT NULL,
        is_active               BOOLEAN NOT NULL DEFAULT TRUE,
        question_type           VARCHAR(30) NOT NULL DEFAULT 'LIKERT_SCALE',
        language                VARCHAR(2) NOT NULL DEFAULT 'en',
        dimension               VARCHAR(60) NOT NULL,
        sub_dimension           VARCHAR(100) NOT NULL DEFAULT '',
        difficulty              VARCHAR(10) NOT NULL DEFAULT 'medium',
        marks                   DOUBLE PRECISION NOT NULL DEFAULT 5,
        time_limit_seconds      INT,
        has_audio               BOOLEAN NOT NULL DEFAULT FALSE,
        audio_url               TEXT NOT NULL DEFAULT '',
        image_url               TEXT NOT NULL DEFAULT '',
        instruction_text        VARCHAR(500) NOT NULL DEFAULT '',
        is_reverse_scored       BOOLEAN NOT NULL DEFAULT FALSE,
        explanation_audio_text  VARCHAR(1000) NOT NULL DEFAULT '',
        explanation_is_tanglish BOOLEAN NOT NULL DEFAULT FALSE,
        correct_option_id       TEXT,
        explanation             VARCHAR(1000) NOT NULL DEFAULT '',
        ideal_order             JSONB,
        correct_option_ids      JSONB,
        scoring_mode            VARCHAR(10),
        created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_questions_order ON psy_questions(sort_order)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_questions_type_active ON psy_questions(type_id, is_active)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_answer_options (
        id               TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        question_id      TEXT NOT NULL REFERENCES psy_questions(id) ON DELETE CASCADE,
        option_text      VARCHAR(200) NOT NULL,
        option_image_url TEXT NOT NULL DEFAULT '',
        score            DOUBLE PRECISION NOT NULL,
        is_correct       BOOLEAN NOT NULL DEFAULT FALSE,
        dimension_scores JSONB,
        sort_order       INT NOT NULL,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_answer_options_question ON psy_answer_options(question_id, sort_order)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_question_sets (
        id               TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        name             VARCHAR(100) NOT NULL,
        description      VARCHAR(500) NOT NULL DEFAULT '',
        duration_minutes INT NOT NULL,
        question_ids     JSONB NOT NULL DEFAULT '[]',
        is_active        BOOLEAN NOT NULL DEFAULT TRUE,
        created_by       TEXT,
        created_by_email TEXT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_question_sets_name ON psy_question_sets(name)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_access_codes (
        id               TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        code             VARCHAR(20) NOT NULL,
        label            VARCHAR(100) NOT NULL,
        is_active        BOOLEAN NOT NULL DEFAULT TRUE,
        created_by       TEXT,
        created_by_email TEXT,
        usage_count      INT NOT NULL DEFAULT 0,
        question_set_id  TEXT REFERENCES psy_question_sets(id) ON DELETE SET NULL,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_access_codes_code ON psy_access_codes(code)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_settings (
        key        TEXT PRIMARY KEY,
        value      JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_business_matrix (
        id            TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        row_type_id   TEXT NOT NULL REFERENCES psy_question_types(id) ON DELETE CASCADE,
        col_type_id   TEXT NOT NULL REFERENCES psy_question_types(id) ON DELETE CASCADE,
        business_name VARCHAR(80) NOT NULL,
        rating        INT NOT NULL DEFAULT 3,
        is_active     BOOLEAN NOT NULL DEFAULT TRUE,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_business_matrix_cell ON psy_business_matrix(row_type_id, col_type_id)`).catch(() => {});
    // References members: creating the FK locks that busy table, so the wait is capped
    // (a missed create is retried on the next start) instead of stalling startup.
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL lock_timeout = '5s'`),
      prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS psy_candidates (
          id                TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
          member_id         UUID REFERENCES members(id) ON DELETE SET NULL,
          source            VARCHAR(20) NOT NULL DEFAULT 'tbt',
          name              VARCHAR(200) NOT NULL,
          email             TEXT,
          phone             TEXT,
          candidate_code    TEXT,
          batch             TEXT,
          access_code_id    TEXT REFERENCES psy_access_codes(id) ON DELETE SET NULL,
          access_code       TEXT,
          has_completed     BOOLEAN NOT NULL DEFAULT FALSE,
          is_verified       BOOLEAN NOT NULL DEFAULT TRUE,
          access_expiry     TIMESTAMPTZ,
          restricted_access BOOLEAN NOT NULL DEFAULT FALSE,
          created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `),
    ]).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_candidates_member ON psy_candidates(member_id) WHERE member_id IS NOT NULL`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_candidates_code ON psy_candidates(candidate_code) WHERE candidate_code IS NOT NULL`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_sessions (
        id               TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        candidate_id     TEXT NOT NULL REFERENCES psy_candidates(id) ON DELETE CASCADE,
        started_at       TIMESTAMPTZ NOT NULL,
        submitted_at     TIMESTAMPTZ,
        expires_at       TIMESTAMPTZ NOT NULL,
        status           VARCHAR(20) NOT NULL DEFAULT 'in-progress',
        auto_submitted   BOOLEAN NOT NULL DEFAULT FALSE,
        attempt_number   INT NOT NULL DEFAULT 1,
        total_answered   INT NOT NULL DEFAULT 0,
        ip_address       TEXT,
        question_set_id  TEXT,
        question_ids     JSONB NOT NULL DEFAULT '[]',
        duration_minutes INT,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_sessions_candidate_status ON psy_sessions(candidate_id, status)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_answers (
        id                  TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        session_id          TEXT NOT NULL REFERENCES psy_sessions(id) ON DELETE CASCADE,
        candidate_id        TEXT NOT NULL,
        question_id         TEXT NOT NULL,
        answer_option_id    TEXT,
        selected_option_ids JSONB,
        ranking_order       JSONB,
        score               DOUBLE PRECISION NOT NULL,
        max_score           DOUBLE PRECISION NOT NULL,
        is_correct          BOOLEAN,
        dimension           VARCHAR(60) NOT NULL,
        dimension_scores    JSONB,
        question_order      INT NOT NULL,
        answered_at         TIMESTAMPTZ NOT NULL,
        time_taken_seconds  DOUBLE PRECISION,
        status              VARCHAR(10) NOT NULL DEFAULT 'answered'
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_answers_session ON psy_answers(session_id)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_answers_candidate ON psy_answers(candidate_id)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_results (
        id                         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        -- Kept (candidate NULL) when the candidate is deleted, for audit — as on the old platform.
        candidate_id               TEXT REFERENCES psy_candidates(id) ON DELETE SET NULL,
        session_id                 TEXT NOT NULL,
        attempt_number             INT NOT NULL DEFAULT 1,
        total_marks                DOUBLE PRECISION NOT NULL,
        max_score                  DOUBLE PRECISION NOT NULL,
        percentage                 DOUBLE PRECISION NOT NULL,
        level                      VARCHAR(30) NOT NULL,
        category_scores            JSONB NOT NULL DEFAULT '{}',
        category_percentages       JSONB NOT NULL DEFAULT '{}',
        highest_category           JSONB NOT NULL DEFAULT '[]',
        recommended_business       JSONB NOT NULL DEFAULT '[]',
        explanation                TEXT NOT NULL DEFAULT '',
        improvement_areas          JSONB NOT NULL DEFAULT '[]',
        dimension_scores           JSONB,
        dimension_percentages      JSONB,
        correct_count              INT,
        wrong_count                INT,
        skipped_count              INT,
        business_readiness_percent DOUBLE PRECISION,
        recommendations            JSONB,
        strong_dimensions          JSONB,
        weak_dimensions            JSONB,
        aptitude_score             DOUBLE PRECISION,
        personality_score          DOUBLE PRECISION,
        business_mindset_score     DOUBLE PRECISION,
        financial_awareness_score  DOUBLE PRECISION,
        created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_results_session ON psy_results(session_id)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_results_candidate ON psy_results(candidate_id)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_results_created ON psy_results(created_at)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_retest_requests (
        id                 TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        candidate_id       TEXT REFERENCES psy_candidates(id) ON DELETE SET NULL,
        user_name          TEXT,
        user_email         TEXT,
        shared_code        TEXT,
        question_set_id    TEXT,
        attempt_number     INT,
        current_result_id  TEXT,
        current_percentage DOUBLE PRECISION,
        current_level      TEXT,
        status             VARCHAR(10) NOT NULL DEFAULT 'pending',
        reason             TEXT,
        rejection_note     TEXT,
        requested_by_user  BOOLEAN NOT NULL DEFAULT TRUE,
        ip_address         TEXT,
        user_agent         TEXT,
        decided_by         TEXT,
        decided_by_email   TEXT,
        decided_at         TIMESTAMPTZ,
        used_at            TIMESTAMPTZ,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_retest_candidate_status ON psy_retest_requests(candidate_id, status)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_retest_status_created ON psy_retest_requests(status, created_at DESC)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_notifications (
        id                 TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        recipient_admin_id TEXT,
        type               VARCHAR(40) NOT NULL,
        title              TEXT NOT NULL,
        message            TEXT NOT NULL,
        entity_type        VARCHAR(20) NOT NULL,
        entity_id          TEXT NOT NULL,
        candidate_id       TEXT,
        metadata           JSONB NOT NULL DEFAULT '{}',
        is_read            BOOLEAN NOT NULL DEFAULT FALSE,
        read_at            TIMESTAMPTZ,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_notifications_entity ON psy_notifications(type, entity_id)`).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_psy_notifications_read_created ON psy_notifications(is_read, created_at DESC)`).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS psy_question_audio (
        id           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
        question_id  TEXT NOT NULL,
        kind         VARCHAR(12) NOT NULL DEFAULT 'question',
        text_hash    TEXT NOT NULL,
        voice        TEXT NOT NULL,
        lang         TEXT NOT NULL,
        content_type TEXT NOT NULL DEFAULT 'audio/mpeg',
        audio        BYTEA NOT NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_psy_question_audio ON psy_question_audio(question_id, kind)`).catch(() => {});

    // ── Support calls unlocked with TBT coins (2026-10-20) ──────────────────
    // coin_cost on a booking = the coins it was paid with (NULL = free quota).
    // A paid booking adds one call to that category's allocation while it is
    // not cancelled, so it never consumes the member's included calls; a
    // cancellation refunds the coins (tbt_activity_log, reference = booking id).
    await prisma.$executeRawUnsafe(
      `ALTER TABLE support_call_bookings ADD COLUMN IF NOT EXISTS coin_cost INT`
    ).catch(() => {});
    // Admin-set coin price per extra call. No row / NULL = coin unlock is off
    // for that category — there is deliberately no built-in default price.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS support_call_coin_pricing (
        category    VARCHAR(30) PRIMARY KEY,
        coin_cost   INT CHECK (coin_cost IS NULL OR coin_cost > 0),
        updated_by  TEXT,
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    // Admin-managed TBT coin packages. With no active package, coin purchase
    // keeps the original single package (lib/coinOrders.ts LEGACY_COIN_PACKAGE).
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS coin_packages (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        label       VARCHAR(120) NOT NULL,
        coins       INT NOT NULL CHECK (coins > 0),
        price_inr   DECIMAL(10,2) NOT NULL CHECK (price_inr > 0),
        is_active   BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order  INT NOT NULL DEFAULT 0,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    // One row per Razorpay coin order: binds the order to the member and to the
    // coins/amount fixed at order time, and its UUID is the ledger reference
    // that makes crediting idempotent across /verify and the webhook.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS coin_orders (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id           UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        razorpay_order_id   VARCHAR(64) NOT NULL UNIQUE,
        package_id          UUID REFERENCES coin_packages(id) ON DELETE SET NULL,
        coins               INT NOT NULL CHECK (coins > 0),
        amount_paise        INT NOT NULL CHECK (amount_paise > 0),
        currency            VARCHAR(10) NOT NULL DEFAULT 'INR',
        status              VARCHAR(20) NOT NULL DEFAULT 'created',
        razorpay_payment_id VARCHAR(64),
        failure_reason      TEXT,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        paid_at             TIMESTAMPTZ
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_coin_orders_member ON coin_orders(member_id)`
    ).catch(() => {});
    // AI credits wallet (lib/aiCredits.ts): packs, Razorpay orders, ledger.
    for (const sql of AI_CREDITS_DDL) {
      await prisma.$executeRawUnsafe(sql).catch((err) => fastify.log.error({ err }, '[ai-credits] startup DDL failed'));
    }
    // Member 360: profile-view audit, call notes, follow-ups, AI briefs.
    for (const sql of MEMBER_OVERVIEW_DDL) {
      await prisma.$executeRawUnsafe(sql).catch((err) => fastify.log.error({ err }, '[member-overview] startup DDL failed'));
    }
    // Upfront coin purchases of extra support call quota. Member spends coins to
    // pre-purchase N extra calls for a category; the purchased quantity is added
    // to their allocated count so they can book slots without per-slot coin deduction.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS support_call_coin_purchases (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id   UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        category    VARCHAR(50) NOT NULL,
        quantity    INT NOT NULL CHECK (quantity > 0),
        coins_each  INT NOT NULL CHECK (coins_each > 0),
        purchased_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_sccp_member ON support_call_coin_purchases(member_id)`
    ).catch(() => {});

    // In-app support voice calls (2026-12-04): call history, missed-call alerts,
    // recordings and the monthly usage alert. A "leg" is one person's time on a
    // session's call, from joining to hanging up (lib/supportCallHistory.ts).
    for (const sql of [
      `CREATE TABLE IF NOT EXISTS support_call_legs (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        session_id  UUID NOT NULL REFERENCES support_call_sessions(id) ON DELETE CASCADE,
        kind        VARCHAR(10) NOT NULL CHECK (kind IN ('member', 'host')),
        person_id   UUID NOT NULL,
        name        VARCHAR(200),
        joined_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        left_at     TIMESTAMPTZ,
        end_reason  VARCHAR(30)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_scl_session ON support_call_legs(session_id)`,
      `CREATE INDEX IF NOT EXISTS idx_scl_joined ON support_call_legs(joined_at)`,
      `CREATE TABLE IF NOT EXISTS support_call_missed (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        session_id     UUID NOT NULL REFERENCES support_call_sessions(id) ON DELETE CASCADE,
        member_id      UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        waited_seconds INT NOT NULL DEFAULT 0,
        alerted_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (session_id, member_id)
      )`,
      `CREATE TABLE IF NOT EXISTS support_call_recordings (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        session_id  UUID NOT NULL REFERENCES support_call_sessions(id) ON DELETE CASCADE,
        egress_id   VARCHAR(100) UNIQUE,
        object_key  TEXT NOT NULL,
        started_by  UUID,
        started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        stopped_at  TIMESTAMPTZ,
        status      VARCHAR(20) NOT NULL DEFAULT 'recording'
      )`,
      `CREATE INDEX IF NOT EXISTS idx_scr_session ON support_call_recordings(session_id)`,
      `CREATE TABLE IF NOT EXISTS support_call_settings (
        key        VARCHAR(60) PRIMARY KEY,
        value      JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
    ]) {
      await prisma.$executeRawUnsafe(sql).catch((err) => fastify.log.error({ err }, '[support-calls] voice-call DDL failed'));
    }

    // ── Admin-configurable Weekly Activity Graph (2026-10-17) ───────────────
    // Per-program weeks (X axis) and milestones (Y axis), plus admin-recorded
    // member milestone achievements (the only way a revenue milestone is ever
    // reached). A program with no rows uses the built-in defaults (7-day weeks
    // from the program length; Ads → Website → Funnels → 1 lakh → 1 crore), so
    // nothing changes until an admin edits that program. Everything links by id.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS graph_weeks (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        program_id UUID NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
        label      VARCHAR(60) NOT NULL,
        start_day  INT NOT NULL,
        end_day    INT NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        is_active  BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_graph_weeks_program ON graph_weeks(program_id, sort_order)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS graph_milestones (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        program_id UUID NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
        label      VARCHAR(60) NOT NULL,
        kind       VARCHAR(10) NOT NULL DEFAULT 'activity',
        sort_order INT NOT NULL DEFAULT 0,
        is_active  BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_graph_milestones_program ON graph_milestones(program_id, sort_order)`
    ).catch(() => {});
    // Revenue milestones: cumulative member-reported revenue (₹) that reaches them; NULL = no threshold.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE graph_milestones ADD COLUMN IF NOT EXISTS threshold_amount NUMERIC(15,2)`
    ).catch(() => {});
    // Default graph: rows with program_id NULL hold the weeks/milestones used by
    // members whose batch has no program (or who have no batch). Additive and
    // idempotent — existing program rows are unchanged; the FK still applies when set.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE graph_weeks ALTER COLUMN program_id DROP NOT NULL`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE graph_milestones ALTER COLUMN program_id DROP NOT NULL`
    ).catch(() => {});

    // Self-registration waits here until its phone OTP is verified; only then is
    // a member created (lib/registrationLogic.ts). Keyed by the E.164 phone; a
    // retry replaces the row. claim_member_id = an old never-verified member
    // row the verified retry updates instead of creating a new one.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS pending_registrations (
        phone_e164      VARCHAR(20) PRIMARY KEY,
        email           TEXT NOT NULL,
        payload         JSONB NOT NULL,
        claim_member_id UUID,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at      TIMESTAMPTZ NOT NULL
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_pending_registrations_email ON pending_registrations (lower(email))`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_graph_milestone_records (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        milestone_id UUID NOT NULL REFERENCES graph_milestones(id) ON DELETE CASCADE,
        week_id      UUID REFERENCES graph_weeks(id) ON DELETE SET NULL,
        note         TEXT,
        recorded_by  TEXT,
        recorded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (member_id, milestone_id)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_member_graph_records_member ON member_graph_milestone_records(member_id)`
    ).catch(() => {});
    // Milestone Map "In progress" marks (admin/mentor-set). Completed lives in
    // member_graph_milestone_records; no row here = Not started.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_milestone_progress (
        member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        milestone_id UUID NOT NULL REFERENCES graph_milestones(id) ON DELETE CASCADE,
        updated_by   TEXT,
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (member_id, milestone_id)
      )
    `).catch(() => {});
    // Which mark it is: in_progress, yet_to_start or skipped (skipped always has a reason).
    await prisma.$executeRawUnsafe(`ALTER TABLE member_milestone_progress ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'in_progress'`)
      .catch((err) => fastify.log.error({ err }, '[startup] failed to add member_milestone_progress.status'));
    await prisma.$executeRawUnsafe(`ALTER TABLE member_milestone_progress ADD COLUMN IF NOT EXISTS reason TEXT`)
      .catch((err) => fastify.log.error({ err }, '[startup] failed to add member_milestone_progress.reason'));
    await prisma.$executeRawUnsafe(`ALTER TABLE member_milestone_progress ADD COLUMN IF NOT EXISTS reason_voice_url TEXT`)
      .catch((err) => fastify.log.error({ err }, '[startup] failed to add member_milestone_progress.reason_voice_url'));
    // Optional stable links from an activity to a configured week / milestone.
    // NULL = previous behaviour (week from day_number, milestone from milestone_label).
    await prisma.$executeRawUnsafe(
      `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS graph_week_id UUID REFERENCES graph_weeks(id) ON DELETE SET NULL`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS graph_milestone_id UUID REFERENCES graph_milestones(id) ON DELETE SET NULL`
    ).catch(() => {});

    // ── CP-01: Course page personalization — allowed modules per program ──────
    await prisma.$executeRawUnsafe(
      `ALTER TABLE programs ADD COLUMN IF NOT EXISTS allowed_modules JSONB DEFAULT '[]'::jsonb`
    ).catch(() => {});

    // ── CP-11: Per-member course module override (2026-10-09) ─────────────────
    // Lives in member_module_settings (Prisma model MemberModuleSettings,
    // created by the CI schema sync). `members` is at Postgres's 1600-column
    // limit, so no ALTER TABLE members ADD COLUMN can succeed — don't add any.

    // ── CP-12: Module config table — per-module branding (2026-10-09) ─────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS module_config (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        module_name VARCHAR(50) NOT NULL UNIQUE,
        display_name VARCHAR(100),
        tagline VARCHAR(255),
        description TEXT,
        banner_url TEXT,
        icon_url TEXT,
        accent_color VARCHAR(20),
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(`
      INSERT INTO module_config (module_name, display_name, sort_order)
      VALUES ('Introduction', 'Introduction', 0),
             ('Product', 'Product Mastery', 1),
             ('Service', 'Service Excellence', 2),
             ('Coaching', 'Business Coaching', 3)
      ON CONFLICT (module_name) DO NOTHING
    `).catch(() => {});

    // ── Mentorship module selection (2026-10-14) ──────────────────────────────
    // member_module_settings.mentorship_modules — the member's own onboarding
    // choice (NULL = never chosen). Narrows, never widens, the admin override /
    // program ceiling. module_config.is_active — admin can withdraw a module
    // from selection. See lib/mentorshipModules.ts.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE module_config ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`
    ).catch(() => {});
    // Business-type keys mapping (2026-10-23): admin-editable list of members.business_type
    // values that should resolve to each module. Enables businessTypeDerived for members
    // whose business_type string doesn't exactly match the module_name.
    await prisma.$executeRawUnsafe(
      `ALTER TABLE module_config ADD COLUMN IF NOT EXISTS business_type_keys JSONB NOT NULL DEFAULT '[]'`
    ).catch(() => {});
    // Seed default aliases for the three mentorship modules. Only updates rows
    // whose business_type_keys are still empty so admin edits are preserved.
    await prisma.$executeRawUnsafe(`
      UPDATE module_config SET business_type_keys = $2::jsonb
      WHERE module_name = $1 AND (business_type_keys = '[]'::jsonb OR business_type_keys IS NULL)
    `, 'Product', JSON.stringify(['Product', 'E-commerce', 'E Commerce', 'Ecommerce', 'Product Based', 'D2C', 'Physical Product'])).catch(() => {});
    await prisma.$executeRawUnsafe(`
      UPDATE module_config SET business_type_keys = $2::jsonb
      WHERE module_name = $1 AND (business_type_keys = '[]'::jsonb OR business_type_keys IS NULL)
    `, 'Service', JSON.stringify(['Service', 'Service Based', 'Service Business', 'Services', 'Agency', 'Freelancing', 'Consulting'])).catch(() => {});
    await prisma.$executeRawUnsafe(`
      UPDATE module_config SET business_type_keys = $2::jsonb
      WHERE module_name = $1 AND (business_type_keys = '[]'::jsonb OR business_type_keys IS NULL)
    `, 'Coaching', JSON.stringify(['Coaching', 'Coach', 'Coaching Business', 'Training', 'Trainer', 'Mentoring', 'Education'])).catch(() => {});

    // ── Course page FAQs (2026-10-20) ────────────────────────────────────────
    // Global FAQ items shown on /courses. Admin CRUD at /api/courses/faqs;
    // public read at /api/pub/course-faqs (active rows only).
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS course_page_faqs (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        question         TEXT NOT NULL,
        answer_type      VARCHAR(10) NOT NULL DEFAULT 'text'
                           CHECK (answer_type IN ('text', 'video')),
        answer_text      TEXT,
        answer_video_url TEXT,
        sort_order       INT NOT NULL DEFAULT 0,
        is_active        BOOLEAN NOT NULL DEFAULT true,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_course_page_faqs_active ON course_page_faqs(sort_order ASC) WHERE is_active = true`
    ).catch(() => {});

    // ── Member daily activity (Daily Time Spent) ─────────────────────────────
    // One row per member per local day (lib/memberActivity.ts ACTIVITY_TIMEZONE).
    // active_bits / media_bits hold one bit per minute of the day; setting a bit
    // is idempotent, so duplicate heartbeats and multiple devices in the same
    // minute count once. Minutes are taken from the server clock, never the client.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_daily_activity (
        member_id       UUID        NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        activity_date   DATE        NOT NULL,
        active_bits     BIT(1440)   NOT NULL DEFAULT repeat('0', 1440)::bit(1440),
        media_bits      BIT(1440)   NOT NULL DEFAULT repeat('0', 1440)::bit(1440),
        heartbeat_count INT         NOT NULL DEFAULT 0,
        first_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_active_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (member_id, activity_date)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_member_daily_activity_date ON member_daily_activity (activity_date)`
    ).catch(() => {});
    // Admin Insights (2026-11-22): active minutes per member-app section, from the web
    // activity heartbeat's page path (lib/insights/insightsLogic.ts#pageSection).
    // ref_id = course id on course pages / the lesson player, '' elsewhere.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS member_section_minutes (
        member_id     UUID        NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        activity_date DATE        NOT NULL,
        section       VARCHAR(40) NOT NULL,
        ref_id        VARCHAR(64) NOT NULL DEFAULT '',
        minutes       INT         NOT NULL DEFAULT 0,
        PRIMARY KEY (member_id, activity_date, section, ref_id)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_member_section_minutes_date ON member_section_minutes (activity_date, section)`
    ).catch(() => {});
    // One row per weekly Insights digest sent: the claim that stops two Cloud Run
    // instances from both sending it (jobs/insightsDigest.ts).
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS insights_digest_runs (
        week_start DATE PRIMARY KEY,
        sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        summary    TEXT
      )
    `).catch(() => {});
    for (const sql of SCHEDULED_JOBS_DDL) {
      await prisma.$executeRawUnsafe(sql).catch((err: unknown) => fastify.log.warn({ err }, '[scheduled-jobs] DDL failed'));
    }
    for (const sql of VOICE_BROADCAST_DDL) {
      await prisma.$executeRawUnsafe(sql).catch((err: unknown) => fastify.log.warn({ err }, '[voice-broadcasts] DDL failed'));
    }
    // Member calendar / planner (lib/plannerLogic.ts) — in order: requests reference events.
    for (const sql of PLANNER_DDL) {
      await prisma.$executeRawUnsafe(sql).catch((err: unknown) => fastify.log.warn({ err }, '[planner] DDL failed'));
    }
    // Weekly report reminders sent (lib/weeklyReportReminders.ts): one row per member per IST
    // week, claimed before sending so a member is never reminded twice within 20 hours.
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS weekly_report_reminder_sends (
        member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        week_start DATE NOT NULL,
        sent_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (member_id, week_start)
      )
    `).catch(() => {});
    // members.last_active_at was never written before 2026-11-21 (only member_daily_activity
    // was). Backfill it from the newest real activity so analytics, At-Risk and My Workspace
    // see true "last active" dates. Idempotent (only moves dates forward); not awaited so it
    // never slows startup.
    void prisma.$executeRawUnsafe(`
      UPDATE members m SET last_active_at = a.t
        FROM (
          SELECT member_id, MAX(t) AS t FROM (
            SELECT member_id, MAX(last_active_at) AS t FROM member_daily_activity GROUP BY member_id
            UNION ALL SELECT member_id, MAX(updated_at) FROM course_episode_progress GROUP BY member_id
            UNION ALL SELECT member_id, MAX(updated_at) FROM member_episode_progress GROUP BY member_id
          ) x GROUP BY member_id
        ) a
       WHERE m.id = a.member_id AND a.t <= now() AND (m.last_active_at IS NULL OR m.last_active_at < a.t)
    `).catch(() => {});

    // ── Course visibility: business category gates (CV-01/CV-02 2026-10-21) ───
    // CV-01: business_categories stored in a separate table (members hit the 1600-column limit).
    // Uses DIRECT_URL to guarantee DDL reaches Postgres directly.
    await (async () => {
      const cv = new PrismaClient({ datasources: { db: { url: process.env.DIRECT_URL ?? env.DATABASE_URL } } });
      try {
        await cv.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS member_business_profiles (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
            business_categories JSONB NOT NULL DEFAULT '[]',
            CONSTRAINT uq_mbp_member UNIQUE (member_id)
          )
        `);
        await cv.$executeRawUnsafe(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS batch_visibility_ids JSONB DEFAULT '[]'`);
      } catch (e: any) {
        fastify.log.warn('⚠️ CV-01/CV-02 DDL failed:', e);
      } finally {
        await cv.$disconnect().catch(() => {});
      }
    })();

    // ── Saved Videos / Bookmarks (2026-10-23) ───────────────────────────────
    // Members explicitly bookmark individual episodes. One row per (member, episode).
    // episode_type: 'course' | 'workshop'
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS saved_videos (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id    UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        episode_id   TEXT NOT NULL,
        episode_type VARCHAR(20) NOT NULL DEFAULT 'course',
        saved_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(member_id, episode_id)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_saved_videos_member ON saved_videos(member_id, saved_at DESC)`
    ).catch(() => {});

  } catch (err) {
    // Non-fatal: allow instance to start and connect lazily on first query.
    // This prevents deployment deadlocks when the DB connection pool is full
    // (e.g. during rolling deployments where old instances still hold all slots).
    fastify.log.warn('⚠️ DB connect on startup failed — will retry DDL in 15 s:', err as any);
    // Retry only the most recently-added columns that may have been skipped.
    // Wrapped in a long timeout so the old instance has time to release its pool slots.
    setTimeout(async () => {
      const retryPrisma = new PrismaClient({ datasources: { db: { url: process.env.DIRECT_URL ?? env.DATABASE_URL } } });
      try {
        await retryPrisma.$executeRawUnsafe(`ALTER TABLE module_config ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`).catch(() => {});
        await retryPrisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS member_business_profiles (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE, business_categories JSONB NOT NULL DEFAULT '[]', CONSTRAINT uq_mbp_member UNIQUE (member_id))`).catch(() => {});
        await retryPrisma.$executeRawUnsafe(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS batch_visibility_ids JSONB DEFAULT '[]'`).catch(() => {});
        await retryPrisma.$executeRawUnsafe(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS applicable_business_types TEXT[]`).catch(() => {});
        fastify.log.info('✅ Startup DDL retry completed');
      } catch (retryErr) {
        fastify.log.warn('⚠️ Startup DDL retry failed:', retryErr as any);
      } finally {
        await retryPrisma.$disconnect().catch(() => {});
      }
    }, 15_000);
  }

  // ── Column safety net ──────────────────────────────────────────────────────
  // Uses DIRECT_URL (bypasses PgBouncer) — the pooled DATABASE_URL can silently
  // fail ALTER TABLE in transaction-mode pooling, leaving critical columns absent.
  // Each statement is independent — one failure does not block the rest.
  {
    const ddlPrisma = new PrismaClient({
      datasources: { db: { url: process.env.DIRECT_URL ?? env.DATABASE_URL } },
    });
    const safeAlter = async (sql: string) =>
      ddlPrisma.$executeRawUnsafe(sql).catch((e: any) =>
        fastify.log.warn(`⚠️ Safety-net ALTER skipped (${(e as Error).message?.slice(0, 80)}): ${sql.slice(0, 80)}`)
      );
    // members — skill/growth profile (writeSkillFields in members/controller.ts)
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS has_website BOOLEAN`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS weekly_website_orders INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS skill_business_foundation INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS skill_content INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS skill_funnels INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS skill_ads INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS skill_sales INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS skill_overall_marketing INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS weekly_learning_hours INTEGER`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS team_size TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS business_started_from TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS instagram_stats TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS facebook_stats TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS website_url TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS revenue_goal_after_tbt TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS business_type TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS role TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS registered_office TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS target_network_description TEXT`);
    await safeAlter(`CREATE TABLE IF NOT EXISTS member_business_profiles (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE, business_categories JSONB NOT NULL DEFAULT '[]', CONSTRAINT uq_mbp_member UNIQUE (member_id))`);
    // /home sign-in (modules/home): people who signed in there and their sign-ins.
    // Separate from members and member sessions on purpose.
    await safeAlter(`CREATE TABLE IF NOT EXISTS home_signups (
      phone_e164    VARCHAR(20) PRIMARY KEY,
      full_name     TEXT NOT NULL,
      business_name TEXT NOT NULL,
      state         TEXT NOT NULL,
      city          TEXT NOT NULL,
      path          TEXT,
      member_id     UUID,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    // The survey questions after the code (lib/homeSurvey.ts). Business name and
    // state were asked before the survey replaced them; old rows keep them.
    await safeAlter(`ALTER TABLE home_signups ALTER COLUMN business_name DROP NOT NULL`);
    await safeAlter(`ALTER TABLE home_signups ALTER COLUMN state DROP NOT NULL`);
    await safeAlter(`ALTER TABLE home_signups ADD COLUMN IF NOT EXISTS email TEXT`);
    await safeAlter(`ALTER TABLE home_signups ADD COLUMN IF NOT EXISTS current_location TEXT`);
    await safeAlter(`ALTER TABLE home_signups ADD COLUMN IF NOT EXISTS survey JSONB`);
    await safeAlter(`ALTER TABLE home_signups ADD COLUMN IF NOT EXISTS utm JSONB`);
    await safeAlter(`ALTER TABLE home_signups ADD COLUMN IF NOT EXISTS survey_at TIMESTAMPTZ`);
    // Onboarding reminder pop-up (lib/onboardingReminder.ts): how many were
    // shown to a member on each IST day, and when the last one was.
    await safeAlter(`CREATE TABLE IF NOT EXISTS onboarding_reminders (
      member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      day DATE NOT NULL,
      shown_count INT NOT NULL DEFAULT 0,
      last_shown_at TIMESTAMPTZ,
      PRIMARY KEY (member_id, day)
    )`);
    await safeAlter(`CREATE TABLE IF NOT EXISTS home_sessions (
      token_hash TEXT PRIMARY KEY,
      phone_e164 VARCHAR(20) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    )`);
    // Mentorship password gate (lib/mentorshipLock.ts): one row per /home member
    // session (login_id = the tbt_access loginId claim); unlocked_at is set once
    // the member enters their password for that sign-in.
    await safeAlter(`CREATE TABLE IF NOT EXISTS mentorship_locks (
      login_id TEXT PRIMARY KEY,
      member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      unlocked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await safeAlter(`CREATE INDEX IF NOT EXISTS idx_mentorship_locks_member ON mentorship_locks(member_id)`);
    for (const ddl of ZRM_DDL) await safeAlter(ddl);
    for (const ddl of TRYM_ZRM_DDL) await safeAlter(ddl);
    // Skills / growth profile fields — members is at the 1600-column limit, so
    // the members ALTERs above never apply in production. lib/memberProfileExtras.ts.
    await safeAlter(`CREATE TABLE IF NOT EXISTS member_profile_extras (
      member_id UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
      has_website BOOLEAN,
      weekly_website_orders INTEGER,
      skill_business_foundation INTEGER,
      skill_content INTEGER,
      skill_funnels INTEGER,
      skill_ads INTEGER,
      skill_sales INTEGER,
      skill_overall_marketing INTEGER,
      weekly_learning_hours INTEGER,
      business_started_from TEXT,
      instagram_stats TEXT,
      facebook_stats TEXT,
      website_url TEXT,
      revenue_goal_after_tbt TEXT,
      watched_video_steps JSONB,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    // Sign-up answers: country, and "has…" flags (false = the member said they don't have one).
    await safeAlter(`ALTER TABLE member_profile_extras ADD COLUMN IF NOT EXISTS country TEXT`);
    await safeAlter(`ALTER TABLE member_profile_extras ADD COLUMN IF NOT EXISTS has_last_name BOOLEAN`);
    await safeAlter(`ALTER TABLE member_profile_extras ADD COLUMN IF NOT EXISTS has_business BOOLEAN`);
    await safeAlter(`ALTER TABLE member_profile_extras ADD COLUMN IF NOT EXISTS has_gst BOOLEAN`);
    await safeAlter(`ALTER TABLE member_profile_extras ADD COLUMN IF NOT EXISTS has_instagram BOOLEAN`);
    await safeAlter(`ALTER TABLE member_profile_extras ADD COLUMN IF NOT EXISTS has_facebook BOOLEAN`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS mentorship_modules JSONB`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS allowed_modules JSONB`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS watched_video_steps JSONB DEFAULT '[]'`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT false`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS onboarding_review_note TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ`);
    // admins — an Admin / Super Admin can also hold the Account Manager role (lib/accountManagerRole.ts)
    await safeAlter(`ALTER TABLE admins ADD COLUMN IF NOT EXISTS is_account_manager BOOLEAN NOT NULL DEFAULT false`);
    // courses — CV visibility + module fields
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS applicable_business_types TEXT[]`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS batch_visibility_ids JSONB DEFAULT '[]'`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS module VARCHAR(100)`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS courses_banner_url TEXT`);

    // ── Episode dynamic content + form builder (2026-10-23) ──────────────────
    await safeAlter(`ALTER TABLE course_episodes ADD COLUMN IF NOT EXISTS episode_side_content JSONB`);
    await safeAlter(`ALTER TABLE course_episodes ADD COLUMN IF NOT EXISTS episode_form_config JSONB`);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS episode_form_submissions (
        id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        episode_id   UUID NOT NULL REFERENCES course_episodes(id) ON DELETE CASCADE,
        member_id    UUID REFERENCES members(id) ON DELETE SET NULL,
        course_id    TEXT NOT NULL DEFAULT '',
        data         JSONB NOT NULL DEFAULT '{}',
        submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_efs_episode_submitted ON episode_form_submissions(episode_id, submitted_at DESC)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_efs_member_episode ON episode_form_submissions(member_id, episode_id)`
    ).catch(() => {});

    // ── Instagram OAuth integration (2026-10-29) ─────────────────────────────
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS instagram_user_id TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS instagram_username TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS instagram_access_token TEXT`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS instagram_token_expires_at TIMESTAMPTZ`);
    await safeAlter(`ALTER TABLE members ADD COLUMN IF NOT EXISTS instagram_synced_at TIMESTAMPTZ`);
    await safeAlter(`ALTER TABLE member_social_reports ADD COLUMN IF NOT EXISTS instagram_auto_sync BOOLEAN NOT NULL DEFAULT false`);

    // ── DM Star + Pin (WHATSAPP_MSG_ACTIONS_SPECKIT.md 2026-11-03) ───────────
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS direct_message_stars (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        message_id UUID NOT NULL,
        starred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (member_id, message_id)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_dm_stars_member ON direct_message_stars(member_id, starred_at DESC)`
    ).catch(() => {});
    await safeAlter(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS is_pinned          BOOLEAN NOT NULL DEFAULT false`);
    await safeAlter(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS pinned_at          TIMESTAMPTZ`);
    await safeAlter(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS pinned_by          UUID REFERENCES members(id) ON DELETE SET NULL`);
    await safeAlter(`ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS pinned_by_admin_id UUID REFERENCES admins(id)  ON DELETE SET NULL`);

    // Admin-side personal starred messages (separate from member direct_message_stars)
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS dm_admin_stars (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        admin_id   UUID NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        message_id UUID NOT NULL,
        starred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (admin_id, message_id)
      )
    `).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_dm_admin_stars ON dm_admin_stars(admin_id, starred_at DESC)`
    ).catch(() => {});

    // ── DM + Conversation performance indexes (P1 — 2026-11-05) ─────────────
    // Prisma does not auto-create FK indexes in Postgres. Without these,
    // every getAdminConversationMessages call does a full direct_messages
    // scan and every conversation list does a full conversations scan.
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_direct_messages_conv_created
       ON direct_messages(conversation_id, created_at ASC)
       WHERE conversation_id IS NOT NULL`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_direct_messages_member_created
       ON direct_messages(member_id, created_at DESC)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_conversations_member_last_msg
       ON conversations(member_id, last_message_at DESC)`
    ).catch(() => {});
    await prisma.$executeRawUnsafe(
      `CREATE INDEX IF NOT EXISTS idx_conversations_last_message_at
       ON conversations(last_message_at DESC)`
    ).catch(() => {});

    // ── Mini Courses (MINI_COURSES_SPECKIT.md 2026-11-13) ────────────────────
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS course_type VARCHAR(20) NOT NULL DEFAULT 'mentorship'`);
    // Mini Course purchase page & bundle pricing fields (2026-11-13)
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS purchase_headline TEXT`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS video_preview_url TEXT`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS thank_you_note TEXT`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS key_highlights JSONB DEFAULT '[]'::jsonb`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS bundle_course_ids JSONB DEFAULT '[]'::jsonb`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS bundle_price DECIMAL(10,2)`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS all_access_price DECIMAL(10,2)`);
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS original_price DECIMAL(10,2)`);
    await safeAlter(`ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS payment_type VARCHAR(20) NOT NULL DEFAULT 'single'`);
    await safeAlter(`ALTER TABLE course_payments ADD COLUMN IF NOT EXISTS bundle_data JSONB`);

    // ── Nav-item href fix: /courses was the old mentorship page before the rename.
    //    Update any nav_items rows still pointing at /courses → /mentorship so the
    //    logo link and NavAccessGuard fallback resolve correctly after the rename.
    await prisma.$executeRawUnsafe(
      `UPDATE nav_items SET href = '/mentorship' WHERE href = '/courses' AND label != 'Courses'`
    ).catch(() => {});

    // ── Free courses for approved members (lib/approvedMemberCourses.ts, 2026-12-05)
    //    NULL = not decided yet → seeded once (Canva, CapCut, Google My Business on);
    //    then backfill access for members approved before this shipped.
    await safeAlter(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS free_for_approved_members BOOLEAN`);
    await prisma.$executeRawUnsafe(buildFreeForApprovedSeedSql()).catch((err) =>
      fastify.log.warn({ err }, 'free_for_approved_members seed failed'));
    await grantFreeCoursesToApprovedMembers(prisma)
      .then((n) => fastify.log.info(`Free courses for approved members: ${n} access row(s) granted`))
      .catch((err) => fastify.log.warn({ err }, 'free course backfill for approved members failed'));

    fastify.log.info('✅ Column safety net complete');
    await ddlPrisma.$disconnect().catch(() => {});
  }

  fastify.decorate('prisma', prisma);

  fastify.addHook('onClose', async (instance) => {
    await instance.prisma.$disconnect();
  });
}

declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
  }
}

export default fp(prismaPlugin);
