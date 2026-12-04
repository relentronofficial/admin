/** Tables for the admin Member 360 panel (MEMBER_CALL_PROFILE_SPECKIT.md); run at startup by plugins/prisma.ts. */
export const MEMBER_OVERVIEW_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS member_profile_views (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_id   UUID REFERENCES admins(id) ON DELETE SET NULL,
    member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    context    VARCHAR(120) NOT NULL DEFAULT 'page',
    action     VARCHAR(30)  NOT NULL DEFAULT 'view',
    viewed_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_member_profile_views_member ON member_profile_views(member_id, viewed_at DESC)`,
  `CREATE TABLE IF NOT EXISTS member_call_notes (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    admin_id   UUID REFERENCES admins(id) ON DELETE SET NULL,
    context    VARCHAR(120) NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_member_call_notes_ctx ON member_call_notes(member_id, admin_id, context)`,
  `CREATE TABLE IF NOT EXISTS member_follow_ups (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    admin_id   UUID REFERENCES admins(id) ON DELETE SET NULL,
    context    VARCHAR(120),
    text       VARCHAR(500) NOT NULL,
    due_date   DATE,
    done_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_member_follow_ups_admin ON member_follow_ups(admin_id, done_at, due_date)`,
  `CREATE INDEX IF NOT EXISTS idx_member_follow_ups_member ON member_follow_ups(member_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS member_call_briefs (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id  UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    admin_id   UUID REFERENCES admins(id) ON DELETE SET NULL,
    brief      TEXT NOT NULL,
    cost_usd   NUMERIC(10,6),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_member_call_briefs_admin ON member_call_briefs(admin_id, created_at DESC)`,
];
