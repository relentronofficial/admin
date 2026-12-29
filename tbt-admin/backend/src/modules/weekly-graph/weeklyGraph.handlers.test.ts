import { beforeEach, describe, expect, it, vi } from 'vitest';

// Real weekly-graph admin handlers + the real member endpoint
// (GET /api/user-batch/weekly-graph) against a small in-memory store that
// answers the SQL those handlers issue. Every request below is a fresh request
// object, so anything read back was persisted server-side — the same thing a
// page refresh or a new login session sees.

vi.mock('../../config/env.js', () => ({ env: { PROGRAM_TIMEZONE: 'Asia/Kolkata', MENTORSHIP_DEMO_MEMBER_ID: '', MENTORSHIP_DEMO_EMAIL: '' } }));

const graph = await import('./controller.js');
const userBatch = await import('../user-batch/controller.js');

const PROGRAM = '10000000-0000-0000-0000-000000000001';
const OTHER_PROGRAM = '10000000-0000-0000-0000-000000000002';
const BATCH = '20000000-0000-0000-0000-000000000001';
const MEMBER = '30000000-0000-0000-0000-000000000001';
const OTHER_MEMBER = '30000000-0000-0000-0000-000000000002';
const NO_PROGRAM_BATCH = '20000000-0000-0000-0000-000000000002';
const UNLINKED_MEMBER = '30000000-0000-0000-0000-000000000003';
const NO_BATCH_MEMBER = '30000000-0000-0000-0000-000000000004';
/** A second member of the program-less batch, to prove records never cross members. */
const UNLINKED_MEMBER_2 = '30000000-0000-0000-0000-000000000005';
const DAY = 86_400_000;
const TASK_ADS = '40000000-0000-4000-8000-000000000001';
const TASK_W2 = '40000000-0000-4000-8000-000000000002';

let seq = 0;
const uuid = () => `9${String(++seq).padStart(7, '0')}-0000-4000-8000-000000000000`;

interface Store {
  admins: Record<string, { id: string; fullName: string; role: string }>;
  programs: Array<{ id: string; name: string; durationDays: number }>;
  weeks: Array<{ id: string; programId: string | null; label: string; startDay: number; endDay: number; sortOrder: number; isActive: boolean }>;
  milestones: Array<{ id: string; programId: string | null; label: string; kind: string; sortOrder: number; isActive: boolean; threshold?: number | null }>;
  tasks: Array<{ id: string; programId: string | null; batchId: string | null; title: string; dayNumber: number; sortOrder: number;
    isRequired: boolean; isActive: boolean; memberId: string | null; weekId: string | null; milestoneId: string | null;
    isMilestone: boolean; milestoneLabel: string | null; deletedAt?: Date | null }>;
  submissions: Array<{ taskId: string; memberId: string; dayNumber: number; status: string }>;
  records: Array<{ id: string; memberId: string; milestoneId: string; weekId: string | null; note: string | null; recordedBy: string; recordedAt: Date }>;
  /** member_milestone_progress: Milestone Map marks. */
  progress: Array<{ memberId: string; milestoneId: string; updatedBy: string; status: string; reason: string | null; voiceUrl?: string | null }>;
  members: Array<{ id: string; firstName: string; lastName: string; batchId: string | null }>;
  batches: Array<{ id: string; name: string; programId: string | null }>;
  /** member_revenue_reports: the member's own weekly figure ("Your Revenue Stats"), per IST ISO week. */
  revenues: Array<{ memberId: string; isoYear: number; isoWeek: number; revenue: number | null; reportedAt?: Date | null }>;
  /** The test batch (of PROGRAM): batches.snapshot_days (null = the program's length) and the member's member_batch_settings.extended_days. */
  batchSnapshotDays: number | null;
  extendedDays: number;
}
let db: Store;
const unhandled: string[] = [];
/** Makes the member-records move fail, to check the week delete is all-or-nothing. */
let failRecordMove = false;

const norm = (s: string | null) => (s ?? '').trim().toLowerCase().replace(/s$/, '');
const weekOut = (w: Store['weeks'][number]) => ({ id: w.id, label: w.label, startDay: w.startDay, endDay: w.endDay, sortOrder: w.sortOrder, isActive: w.isActive });
const msOut = (m: Store['milestones'][number]) => ({ id: m.id, label: m.label, kind: m.kind, sortOrder: m.sortOrder, isActive: m.isActive, threshold: m.threshold ?? null });
const sorted = <T extends { sortOrder: number; label: string }>(xs: T[]) => [...xs].sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));

/** Answers exactly the statements the graph handlers issue. Unknown SQL fails loudly. */
async function sql(text: string, ...a: any[]): Promise<any> {
  const q = text.replace(/\s+/g, ' ').trim();
  // ── milestone map / milestone count ──
  const toggle = q.match(/^UPDATE graph_milestones SET is_active = (true|false), updated_at = NOW\(\) WHERE id = ANY/);
  if (toggle) {
    for (const m of db.milestones) if (m.programId === a[0] && (a[1] as string[]).includes(m.id)) m.isActive = toggle[1] === 'true';
    return 1;
  }
  if (q.startsWith("INSERT INTO graph_milestones (program_id, label, kind, sort_order, is_active) VALUES ($1::uuid, $2, 'activity'")) {
    const order = Math.max(-1, ...db.milestones.filter((m) => m.programId === a[0]).map((m) => m.sortOrder)) + 1;
    db.milestones.push({ id: uuid(), programId: a[0], label: a[1], kind: 'activity', sortOrder: order, isActive: true });
    return 1;
  }
  if (q.startsWith('SELECT m.id::text, m.first_name') && q.includes("m.status = 'active'")) {
    return db.members
      .filter((m) => { const b = db.batches.find((x) => x.id === m.batchId); return !!b && b.programId === a[0] && (!a[1] || m.batchId === a[1]); })
      .map((m) => ({ id: m.id, firstName: m.firstName, lastName: m.lastName, memberCode: `TBT-${m.id.slice(-3)}`, batchId: m.batchId,
        batchName: db.batches.find((x) => x.id === m.batchId)!.name }));
  }
  if (q.startsWith('SELECT id::text, name, duration_days')) return db.programs.filter((p) => p.id === a[0]);
  if (q.startsWith('SELECT duration_days AS "durationDays" FROM programs')) return db.programs.filter((p) => p.id === a[0]);
  if (q.startsWith('SELECT') && /FROM graph_weeks WHERE \(?program_id/.test(q)) return sorted(db.weeks.filter((w) => w.programId === a[0])).map(weekOut);
  if (q.startsWith('SELECT') && /FROM graph_milestones WHERE \(?program_id/.test(q)) return sorted(db.milestones.filter((m) => m.programId === a[0])).map(msOut);
  if (q.startsWith('UPDATE graph_milestones SET sort_order = sort_order + 1')) {
    const lakh = db.milestones.find((m) => m.programId === a[0] && m.label === '1 lakh' && m.kind === 'revenue');
    const has5 = db.milestones.some((m) => m.programId === a[0] && m.label === '5 Lakhs' && m.kind === 'revenue');
    if (!lakh || has5) return 0;
    for (const m of db.milestones) { if (m.programId === a[0] && m.sortOrder > lakh.sortOrder) m.sortOrder += 1; }
    return 1;
  }
  if (q.startsWith('INSERT INTO graph_milestones') && q.includes("'5 Lakhs'")) {
    const lakh = db.milestones.find((m) => m.programId === a[0] && m.label === '1 lakh' && m.kind === 'revenue');
    const has5 = db.milestones.some((m) => m.programId === a[0] && m.label === '5 Lakhs' && m.kind === 'revenue');
    if (!lakh || has5) return 0;
    db.milestones.push({ id: uuid(), programId: a[0], label: '5 Lakhs', kind: 'revenue', sortOrder: lakh.sortOrder + 1, isActive: true });
    return 1;
  }
  if (q.startsWith('INSERT INTO graph_milestones (program_id, label, kind, sort_order) SELECT')) {
    if (db.milestones.some((m) => m.programId === a[0])) return 0;
    for (let i = 1; i < a.length; i += 3) db.milestones.push({ id: uuid(), programId: a[0], label: a[i], kind: a[i + 1], sortOrder: a[i + 2], isActive: true });
    return 1;
  }
  if (q.startsWith('INSERT INTO graph_weeks (program_id, label, start_day, end_day, sort_order) SELECT')) {
    if (db.weeks.some((w) => w.programId === a[0])) return 0;
    for (let i = 1; i < a.length; i += 4) db.weeks.push({ id: uuid(), programId: a[0], label: a[i], startDay: a[i + 1], endDay: a[i + 2], sortOrder: a[i + 3], isActive: true });
    return 1;
  }
  if (q.startsWith('UPDATE tasks t SET graph_milestone_id = m.id')) {
    for (const t of db.tasks) {
      if (t.milestoneId || !t.isMilestone || t.programId !== a[0]) continue;
      const m = db.milestones.find((x) => x.programId === a[0] && norm(x.label) === norm(t.milestoneLabel));
      if (m) t.milestoneId = m.id;
    }
    return 0;
  }
  if (q.startsWith('INSERT INTO graph_weeks (program_id, label, start_day, end_day, sort_order, is_active) VALUES')) {
    const order = Math.max(-1, ...db.weeks.filter((w) => w.programId === a[0]).map((w) => w.sortOrder)) + 1;
    const w = { id: uuid(), programId: a[0], label: a[1], startDay: a[2], endDay: a[3], sortOrder: order, isActive: a[4] };
    db.weeks.push(w);
    return [weekOut(w)];
  }
  if (q.startsWith('UPDATE graph_weeks SET label')) {
    const w = db.weeks.find((x) => x.id === a[1] && x.programId === a[0])!;
    Object.assign(w, { label: a[2], startDay: a[3], endDay: a[4], isActive: a[5] });
    return [weekOut(w)];
  }
  if (q.startsWith('SELECT (SELECT COUNT(*)::int FROM tasks WHERE graph_week_id')) {
    const [pid, wid, s, e] = a;
    return [{
      linked: db.tasks.filter((t) => t.weekId === wid).length,
      by_day: db.tasks.filter((t) => t.programId === pid && !t.batchId && !t.weekId && t.dayNumber >= s && t.dayNumber <= e).length,
      records: db.records.filter((r) => r.weekId === wid).length,
    }];
  }
  if (q.startsWith('UPDATE tasks SET graph_week_id = $3::uuid WHERE graph_week_id = $2::uuid OR')) {
    const [pid, wid, target, s, e] = a;
    let n = 0;
    for (const t of db.tasks) {
      if (t.weekId === wid || (t.programId === pid && !t.batchId && !t.weekId && t.dayNumber >= s && t.dayNumber <= e)) { t.weekId = target; n++; }
    }
    return n;
  }
  if (q.startsWith('UPDATE member_graph_milestone_records SET week_id = $2::uuid WHERE week_id = $1::uuid')) {
    if (failRecordMove) throw new Error('connection lost');
    let n = 0;
    for (const r of db.records) if (r.weekId === a[0]) { r.weekId = a[1]; n++; }
    return n;
  }
  if (q.startsWith('DELETE FROM graph_weeks')) { db.weeks = db.weeks.filter((w) => !(w.id === a[1] && w.programId === a[0])); return 1; }
  if (q.startsWith('INSERT INTO graph_milestones (program_id, label, kind, sort_order, is_active, threshold_amount) VALUES')) {
    const order = Math.max(-1, ...db.milestones.filter((m) => m.programId === a[0]).map((m) => m.sortOrder)) + 1;
    const m = { id: uuid(), programId: a[0], label: a[1], kind: a[2], sortOrder: order, isActive: a[3], threshold: a[4] };
    db.milestones.push(m);
    return [msOut(m)];
  }
  if (q.startsWith('UPDATE graph_milestones SET label = $3, kind = $4, is_active = $5, threshold_amount = $6')) {
    const m = db.milestones.find((x) => x.id === a[1] && x.programId === a[0])!;
    Object.assign(m, { label: a[2], kind: a[3], isActive: a[4], threshold: a[5] });
    return [msOut(m)];
  }
  if (q.startsWith('UPDATE tasks SET milestone_label = $2 WHERE graph_milestone_id')) {
    for (const t of db.tasks) if (t.milestoneId === a[0]) t.milestoneLabel = a[1];
    return 0;
  }
  if (q.startsWith('SELECT (SELECT COUNT(*)::int FROM tasks WHERE graph_milestone_id')) {
    return [{ linked: db.tasks.filter((t) => t.milestoneId === a[0]).length, records: db.records.filter((r) => r.milestoneId === a[0]).length }];
  }
  if (q.startsWith('DELETE FROM graph_milestones')) { db.milestones = db.milestones.filter((m) => !(m.id === a[1] && m.programId === a[0])); return 1; }
  const reorder = q.match(/^UPDATE (graph_weeks|graph_milestones) AS t SET sort_order/);
  if (reorder) {
    const rows = reorder[1] === 'graph_weeks' ? db.weeks : db.milestones;
    (a[1] as string[]).forEach((id, i) => { const r = rows.find((x) => x.id === id && x.programId === a[0]); if (r) r.sortOrder = i; });
    return 1;
  }
  if (q.startsWith('SELECT id::text, title, day_number AS "dayNumber", sort_order')) {
    if (!q.includes('deleted_at IS NULL')) throw new Error('activity list must skip archived activities');
    return db.tasks.filter((t) => t.programId === a[0] && !t.batchId && !t.deletedAt).map((t) => ({ ...t }));
  }
  if (q.startsWith('INSERT INTO tasks (program_id, day_number, title')) {
    const t = { id: uuid(), programId: a[0], batchId: null, dayNumber: a[1], title: a[2], isRequired: a[3], isActive: a[4], sortOrder: 0,
      memberId: null, weekId: a[5], milestoneId: a[6], isMilestone: a[7], milestoneLabel: a[8] };
    db.tasks.push(t);
    return [{ id: t.id }];
  }
  if (q.startsWith('SELECT id::text, title, day_number AS "dayNumber", is_required')) {
    return db.tasks.filter((t) => t.id === a[1] && t.programId === a[0] && !t.batchId && (!q.includes('deleted_at IS NULL') || !t.deletedAt)).map((t) => ({ ...t }));
  }
  if (q.startsWith('UPDATE tasks SET title = $2')) {
    const t = db.tasks.find((x) => x.id === a[0])!;
    Object.assign(t, { title: a[1], isRequired: a[2], isActive: a[3], weekId: a[4], milestoneId: a[5], isMilestone: a[6], milestoneLabel: a[7], dayNumber: a[8] });
    return 1;
  }
  if (q.startsWith('SELECT m.id::text, m.first_name')) {
    return db.members.filter((m) => m.id === a[0]).map((m) => {
      const b = db.batches.find((x) => x.id === m.batchId) ?? null;
      const p = b?.programId ? db.programs.find((x) => x.id === b.programId) ?? null : null;
      return { id: m.id, firstName: m.firstName, lastName: m.lastName, phone: null, email: null, memberCode: `TBT-${m.id.slice(-3)}`, status: 'active',
        batchId: b?.id ?? null, batchName: b?.name ?? null,
        programId: p?.id ?? null, programName: p?.name ?? null };
    });
  }
  // ── Milestone Map status dropdown ──
  if (q.startsWith('INSERT INTO member_graph_milestone_records') && q.includes('DO NOTHING')) {
    if (!db.records.some((r) => r.memberId === a[0] && r.milestoneId === a[1])) {
      db.records.push({ id: uuid(), memberId: a[0], milestoneId: a[1], weekId: null, note: null, recordedBy: a[2], recordedAt: new Date() });
    }
    return 1;
  }
  if (q.startsWith('DELETE FROM member_graph_milestone_records WHERE member_id = $1::uuid AND milestone_id = $2::uuid')) {
    db.records = db.records.filter((r) => !(r.memberId === a[0] && r.milestoneId === a[1])); return 1;
  }
  if (q.startsWith('INSERT INTO member_milestone_progress')) {
    const e = db.progress.find((r) => r.memberId === a[0] && r.milestoneId === a[1]);
    const v = { memberId: a[0], milestoneId: a[1], updatedBy: a[2], status: a[3], reason: a[4], voiceUrl: a[5] };
    if (e) Object.assign(e, v); else db.progress.push(v);
    return 1;
  }
  if (q.startsWith('DELETE FROM member_milestone_progress')) {
    db.progress = db.progress.filter((r) => !(r.memberId === a[0] && r.milestoneId === a[1])); return 1;
  }
  if (q.startsWith('SELECT member_id::text AS "memberId", milestone_id::text AS "milestoneId", status, reason, reason_voice_url AS "voiceUrl", updated_by AS by, updated_at AS at FROM member_milestone_progress')) {
    return db.progress.filter((r) => (a[0] as string[]).includes(r.memberId)).map((r) => ({ memberId: r.memberId, milestoneId: r.milestoneId, status: r.status, reason: r.reason, voiceUrl: r.voiceUrl ?? null, by: r.updatedBy, at: null }));
  }
  if (q.startsWith('INSERT INTO member_graph_milestone_records')) {
    const existing = db.records.find((r) => r.memberId === a[0] && r.milestoneId === a[1]);
    if (existing) Object.assign(existing, { weekId: a[2], note: a[3], recordedBy: a[4] });
    else db.records.push({ id: uuid(), memberId: a[0], milestoneId: a[1], weekId: a[2], note: a[3], recordedBy: a[4], recordedAt: new Date() });
    return 1;
  }
  if (q.startsWith('SELECT r.id::text, r.milestone_id::text')) {
    return db.records.filter((r) => r.memberId === a[0]).map((r) => ({ id: r.id, milestoneId: r.milestoneId, weekId: r.weekId, note: r.note,
      programId: db.milestones.find((m) => m.id === r.milestoneId)?.programId ?? null }));
  }
  if (q.startsWith('DELETE FROM member_graph_milestone_records')) { db.records = db.records.filter((r) => !(r.id === a[0] && r.memberId === a[1])); return 1; }
  // ── member endpoint (GET /api/user-batch/weekly-graph) ──
  if (q.startsWith('SELECT milestone_id::text AS "milestoneId", week_id::text AS "weekId" FROM member_graph_milestone_records')) {
    return db.records.filter((r) => r.memberId === a[0]).map((r) => ({ milestoneId: r.milestoneId, weekId: r.weekId }));
  }
  if (q.startsWith('SELECT extended_days FROM member_batch_settings')) return db.extendedDays ? [{ extended_days: db.extendedDays }] : [];
  if (q.startsWith('SELECT year AS "isoYear", week_number AS "isoWeek", revenue_generated::float8 AS revenue,')) {
    return db.revenues.filter((r) => r.memberId === a[0]).map((r) => ({ isoYear: r.isoYear, isoWeek: r.isoWeek, revenue: r.revenue, dailyRevenue: null, reportedAt: r.reportedAt ?? null }));
  }
  if (q.startsWith('SELECT GREATEST( COALESCE((SELECT duration_days FROM programs WHERE id = $1::uuid), 0)')) {
    // loadProgramWeekSpanDays: program length, the batch's length (snapshot null → program's) + extra days, latest active activity day.
    const p = db.programs.find((x) => x.id === a[0]);
    const batchDays = a[0] === PROGRAM ? (db.batchSnapshotDays ?? p!.durationDays) + db.extendedDays : 0;
    const taskDays = db.tasks.filter((t) => t.isActive && t.programId === a[0]).map((t) => t.dayNumber);
    return [{ days: Math.max(p?.durationDays ?? 0, batchDays, ...taskDays, 0) }];
  }
  if (q.startsWith('SELECT MAX(COALESCE(b.snapshot_days, 90)')) return [{ days: null }]; // Default graph span → 90
  if (q.startsWith('SELECT id::text, title, day_number, sort_order, is_required')) {
    const [batchId, programId, memberId] = a;
    return db.tasks.filter((t) => t.isActive && (t.batchId === batchId || (programId && t.programId === programId && !t.batchId)) && (!t.memberId || t.memberId === memberId))
      .map((t) => ({ id: t.id, title: t.title, day_number: t.dayNumber, sort_order: t.sortOrder, is_required: t.isRequired, member_id: t.memberId,
        is_milestone: t.isMilestone, milestone_label: t.milestoneLabel, graph_week_id: t.weekId, graph_milestone_id: t.milestoneId }));
  }
  if (q.startsWith('SELECT task_id::text AS "taskId"')) {
    return db.submissions.filter((s) => s.memberId === a[1]).map((s) => ({ taskId: s.taskId, dayNumber: s.dayNumber, status: s.status }));
  }
  if (q.includes('FROM members m JOIN batches b')) return []; // refresh notification audience
  if (q.startsWith('SELECT id::text, title FROM tasks WHERE id = $2::uuid AND program_id = $1::uuid AND batch_id IS NULL')) {
    return db.tasks.filter((t) => t.id === a[1] && t.programId === a[0] && !t.batchId && !t.deletedAt).map((t) => ({ id: t.id, title: t.title }));
  }
  if (q.startsWith('DELETE FROM tasks t WHERE t.id = $2::uuid AND t.program_id = $1::uuid AND t.batch_id IS NULL AND NOT EXISTS')) {
    const t = db.tasks.find((x) => x.id === a[1] && x.programId === a[0] && !x.batchId);
    if (!t || db.submissions.some((sub) => sub.taskId === t.id)) return [];
    db.tasks = db.tasks.filter((x) => x !== t);
    return [{ id: t.id }];
  }
  if (q.startsWith('UPDATE tasks SET deleted_at = NOW(), is_active = false')) {
    const t = db.tasks.find((x) => x.id === a[1] && x.programId === a[0] && !x.batchId && !x.deletedAt);
    if (t) { t.deletedAt = new Date(); t.isActive = false; }
    return t ? 1 : 0;
  }
  if (q.startsWith('SELECT COUNT(*)::int AS submissions FROM task_submissions WHERE task_id')) {
    return [{ submissions: db.submissions.filter((sub) => sub.taskId === a[0]).length }];
  }
  unhandled.push(q.slice(0, 160));
  throw new Error(`Unhandled SQL in test store: ${q.slice(0, 120)}`);
}

function server() {
  return {
    io: null,
    redis: null,
    prisma: {
      $queryRawUnsafe: vi.fn(sql),
      $executeRawUnsafe: vi.fn(sql),
      // All-or-nothing like a real transaction: restore the store if anything inside throws.
      $transaction: vi.fn(async (fn: (tx: any) => Promise<unknown>) => {
        const snapshot = structuredClone(db);
        try { return await fn({ $queryRawUnsafe: sql, $executeRawUnsafe: sql }); } catch (e) { db = snapshot; throw e; }
      }),
      admin: { findUnique: vi.fn(async ({ where }: any) => db.admins[where.clerkId] ?? null) },
      member: {
        findUnique: vi.fn(async ({ where }: any) => {
          const m = db.members.find((x) => x.id === where.id);
          return m ? { id: m.id, batchId: m.batchId, email: `${m.id}@x` } : null;
        }),
        findMany: vi.fn(async () => []),
      },
      batch: {
        findUnique: vi.fn(async ({ where }: any) => {
          const b = db.batches.find((x) => x.id === where.id);
          if (!b) return null;
          const p = b.programId ? db.programs.find((x) => x.id === b.programId) ?? null : null;
          return { programId: b.programId, snapshotDays: db.batchSnapshotDays, startsAt: new Date(Date.now() - 19 * DAY), program: p ? { durationDays: p.durationDays } : null };
        }),
      },
      memberDayProgress: { findMany: vi.fn(async () => []) },
    },
  };
}

/** A fresh request + reply each call (nothing carried between calls but the store). */
async function call(handler: any, opts: { clerk?: string; memberId?: string; params?: any; body?: any; query?: any } = {}) {
  const sent: { status: number; body?: any } = { status: 200 };
  const reply: any = {
    status(code: number) { sent.status = code; return reply; },
    code(code: number) { sent.status = code; return reply; },
    header() { return reply; },
    send(b: any) { sent.body = b; return reply; },
  };
  const req: any = { user: opts.clerk ?? 'clerk_admin', memberId: opts.memberId, params: opts.params ?? {}, body: opts.body, query: opts.query ?? {}, server: server(), log: { warn() {}, error() {} } };
  await handler(req, reply);
  return sent;
}
const P = { programId: PROGRAM };
/** The shared Default graph (members whose batch has no program, or no batch). */
const DEF = { programId: 'default' };
const config = async (clerk = 'clerk_admin', params: { programId: string } = P) => (await call(graph.getConfigHandler, { clerk, params })).body.data;
const memberGraph = async (memberId = MEMBER) => (await call(userBatch.getMyWeeklyGraphHandler, { memberId })).body.data;

beforeEach(() => {
  seq = 0;
  unhandled.length = 0;
  db = {
    admins: {
      clerk_admin: { id: 'a1', fullName: 'Asha Admin', role: 'admin' },
      clerk_super: { id: 'a2', fullName: 'Sam Super', role: 'super_admin' },
      clerk_mentor: { id: 'a3', fullName: 'Mani Mentor', role: 'mentor' },
      clerk_mod: { id: 'a4', fullName: 'Mo Moderator', role: 'moderator' },
    },
    programs: [{ id: PROGRAM, name: 'eComm Mastery', durationDays: 28 }, { id: OTHER_PROGRAM, name: 'Other', durationDays: 14 }],
    weeks: [], milestones: [],
    tasks: [
      { id: TASK_ADS, programId: PROGRAM, batchId: null, title: 'Launch first ad', dayNumber: 2, sortOrder: 0, isRequired: true, isActive: true,
        memberId: null, weekId: null, milestoneId: null, isMilestone: true, milestoneLabel: 'Ads' },
      { id: TASK_W2, programId: PROGRAM, batchId: null, title: 'Build landing page', dayNumber: 9, sortOrder: 0, isRequired: true, isActive: true,
        memberId: null, weekId: null, milestoneId: null, isMilestone: false, milestoneLabel: null },
    ],
    submissions: [{ taskId: TASK_ADS, memberId: MEMBER, dayNumber: 2, status: 'approved' }],
    records: [],
    progress: [],
    members: [
      { id: MEMBER, firstName: 'Priya', lastName: 'K', batchId: BATCH },
      { id: OTHER_MEMBER, firstName: 'Ravi', lastName: 'S', batchId: BATCH },
      { id: UNLINKED_MEMBER, firstName: 'Nila', lastName: 'R', batchId: NO_PROGRAM_BATCH },
      { id: UNLINKED_MEMBER_2, firstName: 'Kavin', lastName: 'P', batchId: NO_PROGRAM_BATCH },
      { id: NO_BATCH_MEMBER, firstName: 'Arun', lastName: 'M', batchId: null },
    ],
    batches: [
      { id: BATCH, name: 'Batch 7', programId: PROGRAM },
      { id: NO_PROGRAM_BATCH, name: 'TBT Batch 54', programId: null },
    ],
    revenues: [],
    batchSnapshotDays: null,
    extendedDays: 0,
  };
});

describe('before any configuration (backward compatibility)', () => {
  it('admin sees the built-in defaults, not yet saved', async () => {
    const c = await config();
    expect(c.saved).toBe(false);
    expect(c.weeks.map((w: any) => [w.id, w.label])).toEqual([[null, 'W1'], [null, 'W2'], [null, 'W3'], [null, 'W4']]);
    expect(c.milestones.map((m: any) => m.label)).toEqual(['Ads', 'Website', 'Funnels', '1 lakh', '5 Lakhs', '1 crore']);
  });

  it('the member graph caps at the current week (W3): only W1–W3 shown even with 4 default weeks', async () => {
    const g = await memberGraph();
    expect(g.config.source).toBe('default');
    expect(g.weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3']);
    expect(g.weeks[0].progressLevel).toBe(3); // approved "Ads" milestone, 1 of 1 → Funnels cap
  });

  it('28-day program, 35-day batch: admin defaults show W1–W5; member graph caps at current week (W3)', async () => {
    db.batchSnapshotDays = 35;
    const span = [['W1', 1, 7], ['W2', 8, 14], ['W3', 15, 21], ['W4', 22, 28], ['W5', 29, 35]];
    expect((await config()).weeks.map((w: any) => [w.label, w.startDay, w.endDay])).toEqual(span);
    expect((await memberGraph()).weeks.map((w: any) => [w.label, w.startDay, w.endDay])).toEqual(span.slice(0, 3));
    await call(graph.initializeHandler, { params: P });
    expect((await config()).weeks.map((w: any) => [w.label, w.startDay, w.endDay])).toEqual(span);
    expect((await memberGraph()).weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3']);
  });

  it("a member's extra days count too: 28-day program + 7 extra days → admin sees W1–W5; member graph caps at W3", async () => {
    db.extendedDays = 7;
    expect((await config()).weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3', 'W4', 'W5']);
    expect((await memberGraph()).weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3']);
    expect((await memberGraph(OTHER_MEMBER)).weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3']);
  });

  it('saved custom weeks are kept exactly, whatever the batch length', async () => {
    await call(graph.initializeHandler, { params: P }); // 28 days → W1–W4 saved
    const w4 = (await config()).weeks[3];
    await call(graph.updateWeekHandler, { params: { ...P, id: w4.id }, body: { label: 'Final stretch', endDay: 30 } });
    db.batchSnapshotDays = 42; // the batch now runs longer — saved weeks are never regenerated
    const saved = [['W1', 1, 7], ['W2', 8, 14], ['W3', 15, 21], ['Final stretch', 22, 30]];
    expect((await config()).weeks.map((w: any) => [w.label, w.startDay, w.endDay])).toEqual(saved);
    expect((await memberGraph()).weeks.map((w: any) => [w.label, w.startDay, w.endDay])).toEqual(saved.slice(0, 3));
  });
});

describe('weeks: create, edit, reorder, enable/disable, delete', () => {
  it('adding W5 persists and appears in the member graph', async () => {
    const res = await call(graph.createWeekHandler, { params: P, body: { label: 'W5', startDay: 29, endDay: 35 } });
    expect(res.status).toBe(200);
    expect((await config()).weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3', 'W4', 'W5']); // fresh request
    expect((await memberGraph()).weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3']); // capped at current week
  });

  it('renaming a week updates its label; the activity and approved progress stay', async () => {
    await call(graph.initializeHandler, { params: P });
    const w1 = (await config()).weeks[0];
    expect((await call(graph.updateWeekHandler, { params: { ...P, id: w1.id }, body: { label: 'Kick-off' } })).status).toBe(200);
    const g = await memberGraph();
    expect(g.weeks[0]).toMatchObject({ label: 'Kick-off', weekId: w1.id });
    expect(g.weeks[0].activities[0]).toMatchObject({ taskId: TASK_ADS, completed: true });
  });

  it('reordering changes the display order', async () => {
    await call(graph.initializeHandler, { params: P });
    const ids = (await config()).weeks.map((w: any) => w.id);
    const res = await call(graph.reorderWeeksHandler, { params: P, body: { ids: [ids[1], ids[0], ids[2], ids[3]] } });
    expect(res.status).toBe(200);
    expect((await memberGraph()).weeks.map((w: any) => w.label)).toEqual(['W2', 'W1', 'W3']);
  });

  it('disabling hides the week and its activities; re-enabling restores them with their history', async () => {
    await call(graph.initializeHandler, { params: P });
    const w1 = (await config()).weeks[0];
    await call(graph.updateWeekHandler, { params: { ...P, id: w1.id }, body: { isActive: false } });
    let g = await memberGraph();
    expect(g.weeks.map((w: any) => w.label)).toEqual(['W2', 'W3']); // W1 disabled, W4 future
    expect(db.submissions).toHaveLength(1); // nothing deleted
    await call(graph.updateWeekHandler, { params: { ...P, id: w1.id }, body: { isActive: true } });
    g = await memberGraph();
    expect(g.weeks[0].activities[0]).toMatchObject({ taskId: TASK_ADS, completed: true });
  });

  it('a week in use is not deleted without a target week (409 with the counts); an unused one is', async () => {
    await call(graph.initializeHandler, { params: P });
    const weeks = (await config()).weeks;
    const inUse = await call(graph.deleteWeekHandler, { params: { ...P, id: weeks[0].id } });
    expect(inUse.status).toBe(409);
    expect(inUse.body.error).toMatch(/"W1" has 1 activities and 0 member records\. Choose a week to move them to/);
    expect((await config()).weeks).toHaveLength(4); // nothing changed
    const unused = await call(graph.deleteWeekHandler, { params: { ...P, id: weeks[3].id } });
    expect(unused.status).toBe(200);
    expect((await config()).weeks).toHaveLength(3);
  });

  it('deleting a week in use with ?moveTo moves its activities and member records to that week, then deletes it', async () => {
    await call(graph.initializeHandler, { params: P });
    const [w1, w2] = (await config()).weeks;
    db.records.push({ id: uuid(), memberId: MEMBER, milestoneId: db.milestones[0].id, weekId: w1.id, note: null, recordedBy: 'Asha', recordedAt: new Date() });
    const res = await call(graph.deleteWeekHandler, { params: { ...P, id: w1.id }, query: { moveTo: w2.id } });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ deleted: w1.id, movedTo: w2.id, activities: 1, records: 1 });
    expect((await config()).weeks.map((w: any) => w.label)).toEqual(['W2', 'W3', 'W4']);
    const ads = db.tasks.find((t) => t.id === TASK_ADS)!;
    expect(ads.weekId).toBe(w2.id);   // reassigned to W2 …
    expect(ads.dayNumber).toBe(2);     // … its day (members' checklist) unchanged
    expect(db.records[0].weekId).toBe(w2.id);
    expect(db.submissions).toHaveLength(1); // no data lost
    // Not orphaned: the member graph still shows the activity, now under W2.
    const g = await memberGraph();
    expect(g.weeks.find((w: any) => w.label === 'W2').activities.map((x: any) => x.taskId)).toContain(TASK_ADS);
    expect(unhandled).toEqual([]);
  });

  it('rejects a missing or same target week, and changes nothing', async () => {
    await call(graph.initializeHandler, { params: P });
    const [w1] = (await config()).weeks;
    for (const moveTo of [w1.id, '00000000-0000-4000-8000-0000000000ff']) {
      const r = await call(graph.deleteWeekHandler, { params: { ...P, id: w1.id }, query: { moveTo } });
      expect(r.status).toBe(400);
    }
    expect((await config()).weeks).toHaveLength(4);
    expect(db.tasks.find((t) => t.id === TASK_ADS)!.weekId).toBeNull();
  });

  it('is all-or-nothing: if moving the member records fails, the week and its activities are untouched', async () => {
    await call(graph.initializeHandler, { params: P });
    const [w1, w2] = (await config()).weeks;
    failRecordMove = true;
    try {
      await expect(call(graph.deleteWeekHandler, { params: { ...P, id: w1.id }, query: { moveTo: w2.id } })).rejects.toThrow('connection lost');
    } finally { failRecordMove = false; }
    expect((await config()).weeks).toHaveLength(4);
    expect(db.tasks.find((t) => t.id === TASK_ADS)!.weekId).toBeNull();
  });

  it('only Admin / Super Admin can delete or move a week', async () => {
    await call(graph.initializeHandler, { params: P });
    const [w1, w2] = (await config()).weeks;
    expect((await call(graph.deleteWeekHandler, { clerk: 'clerk_mentor', params: { ...P, id: w1.id }, query: { moveTo: w2.id } })).status).toBe(403);
    const bySuper = await call(graph.deleteWeekHandler, { clerk: 'clerk_super', params: { ...P, id: w1.id }, query: { moveTo: w2.id } });
    expect(bySuper.status).toBe(200);
  });

  it('rejects invalid, duplicate and overlapping weeks', async () => {
    expect((await call(graph.createWeekHandler, { params: P, body: { label: '', startDay: 29, endDay: 35 } })).status).toBe(400);
    expect((await call(graph.createWeekHandler, { params: P, body: { label: 'W9', startDay: 40, endDay: 35 } })).status).toBe(400);
    expect((await call(graph.createWeekHandler, { params: P, body: { label: 'w1', startDay: 29, endDay: 35 } })).status).toBe(409);
    const overlap = await call(graph.createWeekHandler, { params: P, body: { label: 'Bonus', startDay: 27, endDay: 33 } });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error).toMatch(/overlap "W4"/);
  });

  it('rejects a reorder that does not list every week exactly once', async () => {
    await call(graph.initializeHandler, { params: P });
    const ids = (await config()).weeks.map((w: any) => w.id);
    expect((await call(graph.reorderWeeksHandler, { params: P, body: { ids: ids.slice(1) } })).status).toBe(400);
  });
});

describe('milestones (including revenue milestones)', () => {
  it('initializing links legacy milestone activities by id, so a rename keeps them', async () => {
    await call(graph.initializeHandler, { params: P });
    const ads = (await config()).milestones.find((m: any) => m.label === 'Ads');
    expect(db.tasks.find((t) => t.id === TASK_ADS)!.milestoneId).toBe(ads.id);
    await call(graph.updateMilestoneHandler, { params: { ...P, id: ads.id }, body: { label: 'Meta Ads' } });
    expect(db.tasks.find((t) => t.id === TASK_ADS)!.milestoneLabel).toBe('Meta Ads');
    const g = await memberGraph();
    expect(g.config.milestones[0].label).toBe('Meta Ads');
    expect(g.weeks[0].progressLevel).toBe(3);
  });

  it('changing "1 lakh" to "₹2 Lakhs" and adding "Sales Automation" shows in the member graph', async () => {
    await call(graph.initializeHandler, { params: P });
    const lakh = (await config()).milestones.find((m: any) => m.label === '1 lakh');
    await call(graph.updateMilestoneHandler, { params: { ...P, id: lakh.id }, body: { label: '₹2 Lakhs' } });
    const created = await call(graph.createMilestoneHandler, { params: P, body: { label: 'Sales Automation', kind: 'activity' } });
    expect(created.status).toBe(200);
    // Put the new activity milestone after Funnels, before the revenue milestones
    const ids = (await config()).milestones.map((m: any) => m.id);
    const sa = created.body.data.id;
    const order = [ids[0], ids[1], ids[2], sa, ids[3], ids[4], ids[5]];
    expect((await call(graph.reorderMilestonesHandler, { params: P, body: { ids: order } })).status).toBe(200);
    expect((await memberGraph()).config.milestones.map((m: any) => m.label))
      .toEqual(['Ads', 'Website', 'Funnels', 'Sales Automation', '₹2 Lakhs', '5 Lakhs', '1 crore']);
  });

  it('a disabled milestone leaves the member axis; a linked one cannot be deleted', async () => {
    await call(graph.initializeHandler, { params: P });
    const ms = (await config()).milestones;
    await call(graph.updateMilestoneHandler, { params: { ...P, id: ms[4].id }, body: { isActive: false } });
    expect((await memberGraph()).config.milestones.map((m: any) => m.label)).toEqual(['Ads', 'Website', 'Funnels', '1 lakh', '1 crore']);
    expect((await call(graph.deleteMilestoneHandler, { params: { ...P, id: ms[0].id } })).status).toBe(409); // linked activity
    expect((await call(graph.deleteMilestoneHandler, { params: { ...P, id: ms[4].id } })).status).toBe(200);
  });

  it('rejects duplicate and invalid milestones', async () => {
    expect((await call(graph.createMilestoneHandler, { params: P, body: { label: 'website' } })).status).toBe(409);
    expect((await call(graph.createMilestoneHandler, { params: P, body: { label: 'X', kind: 'profit' } })).status).toBe(400);
  });
});

describe('activities', () => {
  it('creating an activity in a week shows it in that week of the member graph', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const res = await call(graph.createActivityHandler, { params: P, body: { title: 'Set up WhatsApp automation', weekId: c.weeks[2].id } });
    expect(res.status).toBe(200);
    const g = await memberGraph();
    expect(g.weeks[2].activities.map((a: any) => a.title)).toContain('Set up WhatsApp automation');
  });

  it('renaming an activity and moving it to another week keeps its approved submission', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    await call(graph.updateActivityHandler, { params: { ...P, id: TASK_ADS }, body: { title: 'Launch Meta ads', weekId: c.weeks[1].id } });
    const t = db.tasks.find((x) => x.id === TASK_ADS)!;
    expect(t).toMatchObject({ title: 'Launch Meta ads', weekId: c.weeks[1].id, dayNumber: 8 });
    const g = await memberGraph();
    expect(g.weeks[1].activities.find((a: any) => a.taskId === TASK_ADS)).toMatchObject({ title: 'Launch Meta ads', completed: true });
    expect(db.submissions).toHaveLength(1);
  });

  it('rejects an activity without a week, or with a week from another program', async () => {
    await call(graph.initializeHandler, { params: P });
    expect((await call(graph.createActivityHandler, { params: P, body: { title: 'X' } })).status).toBe(400);
    const foreign = await call(graph.createActivityHandler, { params: P, body: { title: 'X', weekId: '99999999-0000-4000-8000-000000000000' } });
    expect(foreign.status).toBe(400);
  });
});

describe('admin-recorded member milestones', () => {
  it('a recorded revenue milestone lifts only that member\'s graph, in the recorded week', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const lakh = c.milestones.find((m: any) => m.label === '1 lakh');
    const res = await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: lakh.id, weekId: c.weeks[1].id, note: 'Verified invoices' } });
    expect(res.status).toBe(200);
    expect((await memberGraph(MEMBER)).weeks[1].progressLevel).toBe(4);
    // The other member in the same batch sees none of it
    const other = await memberGraph(OTHER_MEMBER);
    expect(other.weeks[1].progressLevel).toBe(0);
    expect(other.weeks[0].progressLevel).toBe(0); // and not the first member's approved task either
  });

  it('records persist, can be moved to another week and removed', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const crore = c.milestones.find((m: any) => m.label === '1 crore');
    await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: crore.id, weekId: c.weeks[0].id } });
    await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: crore.id, weekId: c.weeks[2].id } });
    const listed = (await call(graph.listRecordsHandler, { params: { memberId: MEMBER } })).body.data.records;
    expect(listed).toHaveLength(1);
    expect(listed[0].weekId).toBe(c.weeks[2].id);
    await call(graph.deleteRecordHandler, { params: { memberId: MEMBER, recordId: listed[0].id } });
    expect(db.records).toHaveLength(0);
  });

  it('rejects a milestone or week from another program', async () => {
    await call(graph.initializeHandler, { params: P });
    await call(graph.initializeHandler, { params: { programId: OTHER_PROGRAM } });
    const foreign = db.milestones.find((m) => m.programId === OTHER_PROGRAM)!;
    const week = (await config()).weeks[0];
    const res = await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: foreign.id, weekId: week.id } });
    expect(res.status).toBe(400);
  });
});

describe('member-first selection: the program is resolved from the member', () => {
  const records = (memberId: string) => call(graph.listRecordsHandler, { params: { memberId } });

  it("selecting a member returns their batch and program — no program id is sent by the admin", async () => {
    const res = await records(MEMBER);
    expect(res.status).toBe(200);
    expect(res.body.data.member).toMatchObject({ batchId: BATCH, batchName: 'Batch 7', programId: PROGRAM, programName: 'eComm Mastery' });
    expect(res.body.data.scope).toBe('program');
  });

  it('a record saved via the member lands in their program and shows in their own graph', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const lakh = c.milestones.find((m: any) => m.label === '1 lakh');
    expect((await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: lakh.id, weekId: c.weeks[0].id } })).status).toBe(200);
    const listed = (await records(MEMBER)).body.data.records;
    expect(listed).toEqual([expect.objectContaining({ milestoneId: lakh.id, programId: PROGRAM })]);
    expect((await memberGraph(MEMBER)).weeks[0].progressLevel).toBe(4);
  });

  it("a member whose batch has no program uses the Default graph — no 'link the batch' error", async () => {
    const res = await records(UNLINKED_MEMBER);
    expect(res.status).toBe(200);
    expect(res.body.data.member).toMatchObject({ batchName: 'TBT Batch 54', programId: null });
    expect(res.body.data.scope).toBe('default');
    expect(JSON.stringify(res.body.data)).not.toMatch(/not linked to a program|Batches → edit batch/);
    // A program's milestone can't be recorded against the Default graph.
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const save = await call(graph.upsertRecordHandler, { params: { memberId: UNLINKED_MEMBER }, body: { milestoneId: c.milestones[3].id, weekId: c.weeks[0].id } });
    expect(save.status).toBe(400);
    expect(db.records).toHaveLength(0);
  });

  it('a member with no batch can still have milestones recorded (Default graph); they have no graph yet', async () => {
    await call(graph.initializeHandler, { params: DEF });
    const d = await config('clerk_admin', DEF);
    expect((await records(NO_BATCH_MEMBER)).body.data.scope).toBe('default');
    const save = await call(graph.upsertRecordHandler, { params: { memberId: NO_BATCH_MEMBER }, body: { milestoneId: d.milestones[0].id, weekId: d.weeks[0].id } });
    expect(save.status).toBe(200);
    expect(db.records).toEqual([expect.objectContaining({ memberId: NO_BATCH_MEMBER, milestoneId: d.milestones[0].id })]);
    expect((await call(graph.memberGraphHandler, { params: { memberId: NO_BATCH_MEMBER } })).body.data.graph).toBeNull();
  });

  it('an unknown member is a 404', async () => {
    expect((await records('30000000-0000-0000-0000-000000000099')).status).toBe(404);
  });

  it('the selected member comes back with their member code and status for the details panel', async () => {
    expect((await records(MEMBER)).body.data.member).toMatchObject({ id: MEMBER, memberCode: `TBT-${MEMBER.slice(-3)}`, status: 'active' });
  });
});

describe("admin view of a member's own graph (GET /admin/members/:memberId/graph)", () => {
  const adminGraph = (memberId: string, clerk = 'clerk_admin') => call(graph.memberGraphHandler, { clerk, params: { memberId } });

  it('is exactly the graph the member sees on /batch-program', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const lakh = c.milestones.find((m: any) => m.label === '1 lakh');
    await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: lakh.id, weekId: c.weeks[1].id } });
    const res = await adminGraph(MEMBER);
    expect(res.status).toBe(200);
    expect(res.body.data.memberId).toBe(MEMBER);
    expect(res.body.data.graph).toEqual(await memberGraph(MEMBER));
    expect(res.body.data.graph.weeks[1].progressLevel).toBe(4);
  });

  it('switching members switches the data — no record leaks across members', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const lakh = c.milestones.find((m: any) => m.label === '1 lakh');
    await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: lakh.id, weekId: c.weeks[1].id } });
    const mine = (await adminGraph(MEMBER)).body.data;
    const other = (await adminGraph(OTHER_MEMBER)).body.data;
    expect(other.memberId).toBe(OTHER_MEMBER);
    expect(other.graph).toEqual(await memberGraph(OTHER_MEMBER));
    expect(other.graph.weeks[1].progressLevel).toBe(0);
    expect(mine.graph.weeks[1].progressLevel).toBe(4);
  });

  it('a member with no batch has no graph; bad or unknown ids and unknown admins are refused', async () => {
    const none = await adminGraph(NO_BATCH_MEMBER);
    expect(none.status).toBe(200);
    expect(none.body.data.graph).toBeNull();
    expect((await adminGraph('nope')).status).toBe(400);
    expect((await adminGraph('30000000-0000-0000-0000-000000000099')).status).toBe(404);
    expect((await adminGraph(MEMBER, 'clerk_nobody')).status).toBe(403);
  });

  it('reading the graph writes no member records', async () => {
    await call(graph.initializeHandler, { params: P });
    const before = db.records.length;
    await adminGraph(MEMBER);
    await adminGraph(OTHER_MEMBER);
    expect(db.records).toHaveLength(before);
  });
});

describe("Default graph — batch with no linked program (the 'TBT Batch 54' case)", () => {
  const records = (memberId: string) => call(graph.listRecordsHandler, { params: { memberId } });
  const adminGraph = (memberId: string) => call(graph.memberGraphHandler, { params: { memberId } });

  it('1–2. selecting the member loads their details and their graph, with no error', async () => {
    const r = await records(UNLINKED_MEMBER);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ scope: 'default', member: { batchName: 'TBT Batch 54', programId: null }, records: [] });
    const g = await adminGraph(UNLINKED_MEMBER);
    expect(g.status).toBe(200);
    expect(g.body.data.graph).not.toBeNull();
    expect(g.body.data.graph.config.source).toBe('default');
    // The Default graph's settings load without a program: built-in weeks/milestones, no activities.
    const d = await config('clerk_admin', DEF);
    expect(d).toMatchObject({ scope: 'default', saved: false, program: { id: null, name: 'Default graph' }, activities: [] });
    expect(d.weeks.length).toBeGreaterThan(0);
    expect(d.milestones.map((m: any) => m.label)).toContain('1 lakh');
  });

  it('3–5. add a milestone, save it, and it persists on reload and on the member\'s own graph', async () => {
    await call(graph.initializeHandler, { params: DEF });
    const d = await config('clerk_admin', DEF);
    expect(d.saved).toBe(true);
    expect(db.milestones.every((m) => m.programId === null)).toBe(true); // stored program-less, nothing on any program
    const lakh = d.milestones.find((m: any) => m.label === '1 lakh');
    const save = await call(graph.upsertRecordHandler, { params: { memberId: UNLINKED_MEMBER }, body: { milestoneId: lakh.id, weekId: d.weeks[1].id, note: 'Verified invoices' } });
    expect(save.status).toBe(200);
    // "Refresh": a fresh read returns it
    const listed = (await records(UNLINKED_MEMBER)).body.data.records;
    expect(listed).toEqual([expect.objectContaining({ milestoneId: lakh.id, weekId: d.weeks[1].id, note: 'Verified invoices', programId: null })]);
    // …and the member sees it on /batch-program
    const mine = await memberGraph(UNLINKED_MEMBER);
    expect(mine.weeks[1].progressLevel).toBe(4);
    expect((await adminGraph(UNLINKED_MEMBER)).body.data.graph).toEqual(mine);
  });

  it('6. edit an existing milestone record (moves week, still one record) and a Default graph milestone', async () => {
    await call(graph.initializeHandler, { params: DEF });
    const d = await config('clerk_admin', DEF);
    const lakh = d.milestones.find((m: any) => m.label === '1 lakh');
    await call(graph.upsertRecordHandler, { params: { memberId: UNLINKED_MEMBER }, body: { milestoneId: lakh.id, weekId: d.weeks[0].id } });
    await call(graph.upsertRecordHandler, { params: { memberId: UNLINKED_MEMBER }, body: { milestoneId: lakh.id, weekId: d.weeks[2].id, note: 'Moved' } });
    const listed = (await records(UNLINKED_MEMBER)).body.data.records;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ weekId: d.weeks[2].id, note: 'Moved' });
    // Weeks and milestones of the Default graph are editable like a program's
    const ren = await call(graph.updateMilestoneHandler, { params: { ...DEF, id: lakh.id }, body: { label: '₹1 Lakh' } });
    expect(ren.status).toBe(200);
    const wk = await call(graph.createWeekHandler, { params: DEF, body: { label: 'Bonus', startDay: 200, endDay: 206 } });
    expect(wk.status).toBe(200);
    expect(db.weeks.find((w) => w.label === 'Bonus')?.programId).toBeNull();
    expect((await call(graph.reorderWeeksHandler, { params: DEF, body: { ids: [...db.weeks.filter((w) => w.programId === null)].reverse().map((w) => w.id) } })).status).toBe(200);
  });

  it("7. other members' milestones are unaffected — same batch and program members", async () => {
    await call(graph.initializeHandler, { params: P });
    await call(graph.initializeHandler, { params: DEF });
    const c = await config();
    const d = await config('clerk_admin', DEF);
    const progLakh = c.milestones.find((m: any) => m.label === '1 lakh');
    await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: progLakh.id, weekId: c.weeks[1].id } });
    const before = structuredClone(db.records);
    await call(graph.upsertRecordHandler, { params: { memberId: UNLINKED_MEMBER }, body: { milestoneId: d.milestones.find((m: any) => m.label === '1 crore').id, weekId: d.weeks[0].id } });
    // The program member's record is untouched; the other TBT Batch 54 member has nothing.
    expect(db.records.filter((r) => r.memberId === MEMBER)).toEqual(before.filter((r) => r.memberId === MEMBER));
    expect((await records(UNLINKED_MEMBER_2)).body.data.records).toEqual([]);
    expect((await memberGraph(UNLINKED_MEMBER_2)).weeks[0].progressLevel).toBe(0);
    expect((await memberGraph(MEMBER)).weeks[1].progressLevel).toBe(4);
  });

  it('8. program-linked batches keep working, and the two graphs never mix', async () => {
    await call(graph.initializeHandler, { params: P });
    await call(graph.initializeHandler, { params: DEF });
    const c = await config();
    const d = await config('clerk_admin', DEF);
    // Program config holds only its own rows; the Default graph only program-less rows.
    expect(c.milestones.every((m: any) => db.milestones.find((x) => x.id === m.id)?.programId === PROGRAM)).toBe(true);
    expect(d.milestones.every((m: any) => db.milestones.find((x) => x.id === m.id)?.programId === null)).toBe(true);
    // A program member still records against their program…
    expect((await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: c.milestones[0].id, weekId: c.weeks[0].id } })).status).toBe(200);
    // …and can't be given a Default graph milestone (nor the reverse).
    expect((await call(graph.upsertRecordHandler, { params: { memberId: MEMBER }, body: { milestoneId: d.milestones[0].id, weekId: d.weeks[0].id } })).status).toBe(400);
    expect((await call(graph.upsertRecordHandler, { params: { memberId: UNLINKED_MEMBER }, body: { milestoneId: c.milestones[0].id, weekId: c.weeks[0].id } })).status).toBe(400);
    // Editing the Default graph never changes the program's milestones.
    const progLabels = c.milestones.map((m: any) => m.label);
    await call(graph.updateMilestoneHandler, { params: { ...DEF, id: d.milestones[0].id }, body: { label: 'Ads (default)' } });
    expect((await config()).milestones.map((m: any) => m.label)).toEqual(progLabels);
    // The program member's graph still comes from the program.
    expect((await memberGraph(MEMBER)).config.source).toBe('program');
  });

  it('the Default graph has no activities: creating one is refused and no task is written', async () => {
    await call(graph.initializeHandler, { params: DEF });
    const d = await config('clerk_admin', DEF);
    const tasksBefore = db.tasks.length;
    const res = await call(graph.createActivityHandler, { params: DEF, body: { title: 'X', weekId: d.weeks[0].id } });
    expect(res.status).toBe(400);
    expect(db.tasks).toHaveLength(tasksBefore);
    expect((await call(graph.deleteActivityHandler, { params: { ...DEF, id: TASK_ADS } })).status).toBe(400);
    expect(db.tasks.find((t) => t.id === TASK_ADS)).toBeTruthy();
  });

  it('saving the Default graph twice never duplicates its rows', async () => {
    await call(graph.initializeHandler, { params: DEF });
    const n = { w: db.weeks.length, m: db.milestones.length };
    await call(graph.initializeHandler, { params: DEF });
    await call(graph.upsertRecordHandler, { params: { memberId: UNLINKED_MEMBER }, body: { milestoneId: db.milestones[0].id, weekId: db.weeks[0].id } });
    expect({ w: db.weeks.length, m: db.milestones.length }).toEqual(n);
  });

  it('moderators can view but not change the Default graph', async () => {
    expect((await call(graph.getConfigHandler, { clerk: 'clerk_mod', params: DEF })).status).toBe(200);
    expect((await call(graph.initializeHandler, { clerk: 'clerk_mod', params: DEF })).status).toBe(403);
    expect(db.milestones).toHaveLength(0);
  });
});

describe('authorization', () => {
  it('moderators and mentors cannot change the configuration', async () => {
    for (const clerk of ['clerk_mod', 'clerk_mentor']) {
      expect((await call(graph.createWeekHandler, { clerk, params: P, body: { label: 'W5', startDay: 29, endDay: 35 } })).status).toBe(403);
      expect((await call(graph.createMilestoneHandler, { clerk, params: P, body: { label: 'Nope' } })).status).toBe(403);
      expect((await call(graph.initializeHandler, { clerk, params: P })).status).toBe(403);
    }
    expect(db.weeks).toHaveLength(0);
    expect(db.milestones).toHaveLength(0);
  });

  it('a mentor can record member milestones; a moderator cannot', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const body = { milestoneId: c.milestones[3].id, weekId: c.weeks[0].id };
    expect((await call(graph.upsertRecordHandler, { clerk: 'clerk_mod', params: { memberId: MEMBER }, body })).status).toBe(403);
    expect((await call(graph.upsertRecordHandler, { clerk: 'clerk_mentor', params: { memberId: MEMBER }, body })).status).toBe(200);
  });

  it('an unknown admin account is refused; a super admin is allowed', async () => {
    expect((await call(graph.getConfigHandler, { clerk: 'clerk_nobody', params: P })).status).toBe(403);
    expect((await call(graph.createWeekHandler, { clerk: 'clerk_super', params: P, body: { label: 'W5', startDay: 29, endDay: 35 } })).status).toBe(200);
  });

  it('bad or unknown ids are rejected safely', async () => {
    expect((await call(graph.getConfigHandler, { params: { programId: 'x' } })).status).toBe(400);
    expect((await call(graph.getConfigHandler, { params: { programId: '10000000-0000-0000-0000-000000000099' } })).status).toBe(404);
    await call(graph.initializeHandler, { params: P });
    expect((await call(graph.updateWeekHandler, { params: { ...P, id: '99999999-0000-4000-8000-000000000000' }, body: { label: 'Y' } })).status).toBe(404);
    expect((await call(graph.listRecordsHandler, { params: { memberId: 'nope' } })).status).toBe(400);
  });
});

describe('revenue milestones and activity markers (admin → API → member graph)', () => {
  // The batch started 19 days ago (see server()), so today is program day 20 (W3).
  const BATCH_START = () => Date.now() - 19 * DAY;
  /** IST ISO week of a program day, the way member_revenue_reports stores "Your Revenue Stats". */
  const isoOfDay = (day: number) => {
    const ist = new Date(BATCH_START() + (day - 1) * DAY + 5.5 * 3_600_000);
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3);
    const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    jan4.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + 3);
    return { isoYear: d.getUTCFullYear(), isoWeek: 1 + Math.round((d.getTime() - jan4.getTime()) / (7 * DAY)) };
  };
  /**
   * The program day in [startDay, endDay] that is a Monday (IST). A calendar
   * week's revenue counts from its Monday, so reporting for the week starting on
   * this day lands in that program week whatever weekday the suite runs on.
   */
  const mondayIn = (startDay: number, endDay: number) => {
    for (let d = startDay; d <= endDay; d++) {
      if (new Date(BATCH_START() + (d - 1) * DAY + 5.5 * 3_600_000).getUTCDay() === 1) return d;
    }
    throw new Error('no Monday in range');
  };
  const report = (memberId: string, day: number, revenue: number | null) => db.revenues.push({ memberId, ...isoOfDay(day), revenue, reportedAt: new Date(BATCH_START() + (day - 1) * DAY) });
  const setRevenue = (memberId: string, day: number, revenue: number | null) => {
    const k = isoOfDay(day);
    db.revenues.find((r) => r.memberId === memberId && r.isoYear === k.isoYear && r.isoWeek === k.isoWeek)!.revenue = revenue;
  };
  const milestoneByLabel = async (label: string) => (await config()).milestones.find((m: any) => m.label === label);
  const msOf = (g: any, label: string) => g.config.milestones.find((m: any) => m.label === label);

  /** Admin turns the default "1 lakh" / "5 Lakhs" into ₹1 Lakh / ₹5 Lakhs with real thresholds ("1 crore" keeps none). */
  const configureThresholds = async () => {
    await call(graph.initializeHandler, { params: P });
    const lakh = await milestoneByLabel('1 lakh');
    const fiveLakhs = await milestoneByLabel('5 Lakhs');
    expect((await call(graph.updateMilestoneHandler, { params: { ...P, id: lakh.id }, body: { label: '₹1 Lakh', threshold: 100000 } })).status).toBe(200);
    expect((await call(graph.updateMilestoneHandler, { params: { ...P, id: fiveLakhs.id }, body: { label: '₹5 Lakhs', threshold: '500000' } })).status).toBe(200);
  };

  it('saved thresholds persist and the member graph uses them; nothing is reached without revenue', async () => {
    await configureThresholds();
    expect((await config()).milestones.filter((m: any) => m.kind === 'revenue').map((m: any) => [m.label, m.threshold]))
      .toEqual([['₹1 Lakh', 100000], ['₹5 Lakhs', 500000], ['1 crore', null]]);
    const g = await memberGraph();
    expect(g.config.milestones.filter((m: any) => m.kind === 'revenue').map((m: any) => [m.label, m.threshold, m.reached]))
      .toEqual([['₹1 Lakh', 100000, false], ['₹5 Lakhs', 500000, false], ['1 crore', null, false]]);
    expect(g.revenue).toEqual({ source: 'self_reported', totalToDate: null });
    expect(g.weeks.every((w: any) => w.cumulativeRevenue === null)).toBe(true);
  });

  it("the member's own reported revenue reaches ₹1 Lakh in the crossing week, not ₹5 Lakhs, and never another member's", async () => {
    await configureThresholds();
    report(MEMBER, mondayIn(1, 7), 60000);
    report(MEMBER, mondayIn(8, 14), 50000);
    report(OTHER_MEMBER, mondayIn(1, 7), 900000);
    const g = await memberGraph(MEMBER);
    expect(msOf(g, '₹1 Lakh')).toMatchObject({ reached: true, reachedBy: 'revenue', reachedWeek: 2 });
    expect(msOf(g, '₹5 Lakhs')).toMatchObject({ reached: false, reachedBy: null });
    expect(g.revenue.totalToDate).toBe(110000);
    expect(g.weeks.slice(0, 3).map((w: any) => w.cumulativeRevenue)).toEqual([60000, 110000, 110000]);
    expect(g.weeks).toHaveLength(3); // only W1-W3 shown — W4 has not started
    const other = await memberGraph(OTHER_MEMBER);
    expect(msOf(other, '₹5 Lakhs')).toMatchObject({ reached: true, reachedBy: 'revenue', reachedWeek: 1 });
  });

  it('revenue edited down, or a threshold raised, is recalculated on the next read', async () => {
    await configureThresholds();
    report(MEMBER, mondayIn(1, 7), 60000);
    report(MEMBER, mondayIn(8, 14), 50000);
    expect(msOf(await memberGraph(), '₹1 Lakh').reached).toBe(true);
    setRevenue(MEMBER, mondayIn(8, 14), 30000);
    expect(msOf(await memberGraph(), '₹1 Lakh')).toMatchObject({ reached: false, reachedWeek: null });
    setRevenue(MEMBER, mondayIn(8, 14), 50000);
    const lakh = await milestoneByLabel('₹1 Lakh');
    await call(graph.updateMilestoneHandler, { params: { ...P, id: lakh.id }, body: { threshold: 150000 } });
    expect(msOf(await memberGraph(), '₹1 Lakh')).toMatchObject({ reached: false, threshold: 150000 });
  });

  it('a blank week of revenue is not read as ₹0 or as any amount', async () => {
    await configureThresholds();
    report(MEMBER, mondayIn(1, 7), null);
    const g = await memberGraph();
    expect(g.revenue.totalToDate).toBeNull();
    expect(g.weeks[0].revenue).toBeNull();
  });

  it('rejects a threshold on an activity milestone and a non-positive amount', async () => {
    await call(graph.initializeHandler, { params: P });
    const ads = await milestoneByLabel('Ads');
    const lakh = await milestoneByLabel('1 lakh');
    expect((await call(graph.updateMilestoneHandler, { params: { ...P, id: ads.id }, body: { threshold: 1000 } })).status).toBe(400);
    expect((await call(graph.updateMilestoneHandler, { params: { ...P, id: lakh.id }, body: { threshold: 0 } })).status).toBe(400);
    expect((await call(graph.createMilestoneHandler, { params: P, body: { label: '₹10 Lakhs', kind: 'revenue', threshold: -1 } })).status).toBe(400);
    expect((await call(graph.createMilestoneHandler, { params: P, body: { label: '₹10 Lakhs', kind: 'revenue', threshold: 1000000 } })).body.data)
      .toMatchObject({ label: '₹10 Lakhs', kind: 'revenue', threshold: 1000000 });
  });

  it('"Ads W1" and "Website W2" show as markers on their milestone rows; an edited title shows after saving', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const ads = c.milestones.find((m: any) => m.label === 'Ads');
    const web = c.milestones.find((m: any) => m.label === 'Website');
    const a1 = await call(graph.createActivityHandler, { params: P, body: { title: 'Ads W1', weekId: c.weeks[0].id, milestoneId: ads.id } });
    await call(graph.createActivityHandler, { params: P, body: { title: 'Website W2', weekId: c.weeks[1].id, milestoneId: web.id } });
    let g = await memberGraph();
    expect(g.weeks[0].activities.find((a: any) => a.title === 'Ads W1')).toMatchObject({ milestoneLabel: 'Ads', level: 1 });
    expect(g.weeks[1].activities.find((a: any) => a.title === 'Website W2')).toMatchObject({ milestoneLabel: 'Website', level: 2 });
    expect(g.weeks.map((w: any) => w.label).slice(0, 2)).toEqual(['W1', 'W2']);
    // Adding an activity is not completing it.
    expect(g.weeks[0].activities.find((a: any) => a.title === 'Ads W1').completed).toBe(false);

    await call(graph.updateActivityHandler, { params: { ...P, id: a1.body.data.id }, body: { title: 'Run Meta Ads W1' } });
    g = await memberGraph();
    expect(g.weeks[0].activities.map((a: any) => a.title)).toContain('Run Meta Ads W1');
    expect(g.weeks[0].activities.map((a: any) => a.title)).not.toContain('Ads W1');

    // Disabling an activity removes its marker.
    await call(graph.updateActivityHandler, { params: { ...P, id: a1.body.data.id }, body: { isActive: false } });
    expect((await memberGraph()).weeks[0].activities.map((a: any) => a.title)).not.toContain('Run Meta Ads W1');
  });

  it('the member graph caps at the current week regardless of how many weeks are configured', async () => {
    await call(graph.initializeHandler, { params: P }); // W1–W4 for the 28-day program
    for (let n = 5; n <= 10; n++) {
      expect((await call(graph.createWeekHandler, { params: P, body: { label: `W${n}`, startDay: (n - 1) * 7 + 1, endDay: n * 7 } })).status).toBe(200);
    }
    // currentDay=20 is in W3 — member sees only W1–W3 even though W1–W10 are configured
    expect((await memberGraph()).weeks.map((w: any) => w.label)).toEqual(['W1', 'W2', 'W3']);
    await call(graph.createWeekHandler, { params: P, body: { label: 'W11', startDay: 71, endDay: 77 } });
    // Adding W11 doesn't change what the member sees (still in W3)
    const g = await memberGraph();
    expect(g.weeks).toHaveLength(3);
    expect(g.weeks.at(-1)).toMatchObject({ label: 'W3' });
  });
});

describe('test store', () => {
  it('answers every statement the handlers issue', async () => {
    await call(graph.initializeHandler, { params: P });
    await config();
    await memberGraph();
    expect(unhandled).toEqual([]);
  });
});

describe('activities: delete', () => {
  const del = (id: string, clerk = 'clerk_admin', programId = PROGRAM) =>
    call(graph.deleteActivityHandler, { clerk, params: { programId, id } });

  it('deletes only the chosen activity (no submissions); it disappears for admins and members', async () => {
    const res = await del(TASK_W2);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ deleted: TASK_W2 });
    expect(db.tasks.map((t) => t.id)).toEqual([TASK_ADS]); // only that one row removed
    expect((await config()).activities.map((a: any) => a.id)).toEqual([TASK_ADS]); // fresh request (refresh)
    const g = await memberGraph();
    expect(g.weeks.flatMap((w: any) => w.activities.map((x: any) => x.taskId))).toEqual([TASK_ADS]);
    expect(db.submissions).toHaveLength(1);
    expect(unhandled).toEqual([]);
  });

  it('an activity with submissions is not deleted without explicit confirmation; its submissions are kept', async () => {
    const res = await del(TASK_ADS);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/1 submissions. Deleting it archives the activity and keeps its submissions/);
    expect(db.tasks.map((t) => t.id)).toEqual([TASK_ADS, TASK_W2]);
    expect(db.submissions).toEqual([{ taskId: TASK_ADS, memberId: MEMBER, dayNumber: 2, status: 'approved' }]);
  });

  it('only Admin / Super Admin can delete; Mentor and Moderator get 403 and nothing changes', async () => {
    expect((await del(TASK_W2, 'clerk_mentor')).status).toBe(403);
    expect((await del(TASK_W2, 'clerk_mod')).status).toBe(403);
    expect(db.tasks).toHaveLength(2);
    expect((await del(TASK_W2, 'clerk_super')).status).toBe(200);
  });

  it('an id from another program, a batch task, or a bad id → 404 and nothing is deleted', async () => {
    db.tasks.push({ id: '40000000-0000-4000-8000-000000000009', programId: null, batchId: BATCH, title: 'Batch task', dayNumber: 3, sortOrder: 0,
      isRequired: true, isActive: true, memberId: null, weekId: null, milestoneId: null, isMilestone: false, milestoneLabel: null });
    expect((await del(TASK_W2, 'clerk_admin', OTHER_PROGRAM)).status).toBe(404);
    expect((await del('40000000-0000-4000-8000-000000000009')).status).toBe(404);
    expect((await del('not-a-uuid')).status).toBe(404);
    expect(db.tasks).toHaveLength(3);
  });
});

describe('activities: delete an activity that has submissions (archive)', () => {
  const archive = (id: string, clerk = 'clerk_admin') =>
    call(graph.deleteActivityHandler, { clerk, params: { programId: PROGRAM, id }, query: { archive: 'true' } });

  it('with explicit confirmation the activity is archived: hidden for admins and members, submissions kept', async () => {
    const res = await archive(TASK_ADS);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ archived: TASK_ADS, submissions: 1 });
    const row = db.tasks.find((t) => t.id === TASK_ADS)!;
    expect(row.deletedAt).toBeInstanceOf(Date); // row kept, marked archived
    expect(row.isActive).toBe(false);
    expect(db.submissions).toEqual([{ taskId: TASK_ADS, memberId: MEMBER, dayNumber: 2, status: 'approved' }]); // untouched
    expect((await config()).activities.map((a: any) => a.id)).toEqual([TASK_W2]); // gone from the admin table
    const g = await memberGraph();
    expect(g.weeks.flatMap((w: any) => w.activities.map((x: any) => x.taskId))).toEqual([TASK_W2]); // and for members
    expect(unhandled).toEqual([]);
  });

  it('an archived activity cannot be edited, re-archived or deleted (404)', async () => {
    await archive(TASK_ADS);
    expect((await call(graph.updateActivityHandler, { params: { ...P, id: TASK_ADS }, body: { title: 'x' } })).status).toBe(404);
    expect((await archive(TASK_ADS)).status).toBe(404);
    expect((await call(graph.deleteActivityHandler, { params: { ...P, id: TASK_ADS } })).status).toBe(404);
    expect(db.submissions).toHaveLength(1);
  });

  it('archive=true on an activity without submissions still really deletes it (nothing to keep)', async () => {
    const res = await archive(TASK_W2);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ deleted: TASK_W2 });
    expect(db.tasks.map((t) => t.id)).toEqual([TASK_ADS]);
  });

  it('only Admin / Super Admin can archive; Mentor and Moderator get 403 and nothing changes', async () => {
    expect((await archive(TASK_ADS, 'clerk_mentor')).status).toBe(403);
    expect((await archive(TASK_ADS, 'clerk_mod')).status).toBe(403);
    expect(db.tasks.find((t) => t.id === TASK_ADS)!.deletedAt ?? null).toBeNull();
  });
});

describe('milestone map (Tasks → Milestone Map)', () => {
  const map = (params: any = P, query: any = {}, clerk = 'clerk_admin') => call(graph.milestoneMapHandler, { clerk, params, query });
  const setCount = (count: any, clerk = 'clerk_admin') => call(graph.setMilestoneCountHandler, { clerk, params: P, body: { count } });

  it('shows each member of the program with the milestones they reached and their level — same as their own graph', async () => {
    await call(graph.initializeHandler, { params: P });
    const c = await config();
    const lakh = c.milestones.find((m: any) => m.label === '1 lakh');
    await call(graph.upsertRecordHandler, { params: { memberId: OTHER_MEMBER }, body: { milestoneId: lakh.id, weekId: c.weeks[0].id } });
    const res = await map();
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.milestones.map((m: any) => m.label)).toEqual(['Ads', 'Website', 'Funnels', '1 lakh', '5 Lakhs', '1 crore']);
    const priya = d.members.find((m: any) => m.memberId === MEMBER);
    const ravi = d.members.find((m: any) => m.memberId === OTHER_MEMBER);
    expect(d.members).toHaveLength(2); // only the program's batch, never the program-less one
    expect(priya.level).toBe(1);
    expect(priya.cells[0]).toEqual({ reached: true, reachedBy: 'activity', status: 'completed' });
    expect(ravi.level).toBe(4);
    expect(ravi.cells[3]).toEqual({ reached: true, reachedBy: 'record', status: 'completed' });
    // Every cell agrees with the member's own graph.
    for (const row of d.members) {
      const own = (await memberGraph(row.memberId)).config.milestones.map((m: any) => m.reached);
      expect(row.cells.map((x: any) => x.reached)).toEqual(own);
    }
    expect(d.reachedPerMilestone).toEqual([1, 0, 0, 1, 0, 0]);
    expect(d.membersPerLevel).toEqual([0, 1, 0, 0, 1, 0, 0]);
  });

  it('filters by batch and refuses bad ids and unknown admins', async () => {
    expect((await map(P, { batchId: NO_PROGRAM_BATCH })).body.data.members).toHaveLength(0);
    expect((await map(P, { batchId: BATCH })).body.data.members).toHaveLength(2);
    expect((await map(P, { batchId: 'x' })).status).toBe(400);
    expect((await map({ programId: 'nope' })).status).toBe(400);
    expect((await map(P, {}, 'clerk_nobody')).status).toBe(403);
  });

  it('the Default graph map lists members of program-less batches', async () => {
    const d = (await map(DEF)).body.data;
    expect(d.members.map((m: any) => m.memberId).sort()).toEqual([UNLINKED_MEMBER, UNLINKED_MEMBER_2].sort());
  });

  it('reading the map writes nothing', async () => {
    await call(graph.initializeHandler, { params: P });
    const before = structuredClone(db);
    await map();
    expect(db).toEqual(before);
  });

  it('setting the number of milestones disables / re-enables / adds — never deletes — and the member graph follows', async () => {
    await call(graph.initializeHandler, { params: P });
    const total = db.milestones.length;
    expect((await setCount(2)).status).toBe(200);
    expect((await memberGraph()).config.milestones.map((m: any) => m.label)).toEqual(['Ads', 'Website']);
    expect(db.milestones).toHaveLength(total);
    expect((await map()).body.data.milestones).toHaveLength(2);
    await setCount(8);
    expect((await memberGraph()).config.milestones.map((m: any) => m.label))
      .toEqual(['Ads', 'Website', 'Funnels', '1 lakh', '5 Lakhs', '1 crore', 'Milestone 1', 'Milestone 2']);
    // The task linked to "Ads" stays linked throughout.
    expect(db.tasks.find((t) => t.id === TASK_ADS)!.milestoneId).toBe(db.milestones.find((m) => m.label === 'Ads')!.id);
  });

  it('only Admin / Super Admin may change the count, within 1–20', async () => {
    expect((await setCount(3, 'clerk_mentor')).status).toBe(403);
    expect((await setCount(0)).status).toBe(400);
    expect((await setCount(21)).status).toBe(400);
    expect((await setCount('3')).status).toBe(400);
    expect((await setCount(3, 'clerk_super')).status).toBe(200);
  });

  describe('status dropdown', () => {
    const setStatus = (memberId: string, milestoneId: string, status: any, clerk = 'clerk_admin', reason?: unknown) =>
      call(graph.setMemberMilestoneStatusHandler, { clerk, params: { memberId, milestoneId }, body: { status, reason } });
    const msId = (label: string) => db.milestones.find((m) => m.programId === PROGRAM && m.label === label)!.id;
    const cellOf = async (memberId: string, label: string) => {
      const d = (await map()).body.data;
      return d.members.find((m: any) => m.memberId === memberId).cells[d.milestones.findIndex((m: any) => m.label === label)];
    };

    it('In progress shows on the map only; Completed reaches it on the member graph too; Not started clears both', async () => {
      await call(graph.initializeHandler, { params: P });
      const web = msId('Website');
      const r1 = await setStatus(OTHER_MEMBER, web, 'in_progress');
      expect(r1.status).toBe(200);
      expect(r1.body.data.cell).toEqual({ reached: false, reachedBy: null, status: 'in_progress' });
      expect(await cellOf(OTHER_MEMBER, 'Website')).toMatchObject({ status: 'in_progress', reached: false });
      expect((await memberGraph(OTHER_MEMBER)).config.milestones.find((m: any) => m.label === 'Website').reached).toBe(false);
      const d = (await map()).body.data;
      expect(d.inProgressPerMilestone[1]).toBe(1);

      expect((await setStatus(OTHER_MEMBER, web, 'completed')).body.data.cell).toEqual({ reached: true, reachedBy: 'record', status: 'completed' });
      expect(db.progress).toHaveLength(0);
      expect((await memberGraph(OTHER_MEMBER)).config.milestones.find((m: any) => m.label === 'Website').reached).toBe(true);
      expect((await map()).body.data.members.find((m: any) => m.memberId === OTHER_MEMBER).level).toBe(2);

      expect((await setStatus(OTHER_MEMBER, web, 'not_started')).body.data.cell.status).toBe('not_started');
      expect(db.records.filter((r) => r.memberId === OTHER_MEMBER)).toHaveLength(0);
      expect(db.progress).toHaveLength(0);
      // Only this member was touched.
      expect(await cellOf(MEMBER, 'Website')).toMatchObject({ status: 'not_started' });
    });

    it('Skipped needs a reason and shows it on the map; another status clears it', async () => {
      await call(graph.initializeHandler, { params: P });
      const web = msId('Website');
      expect((await setStatus(OTHER_MEMBER, web, 'skipped')).status).toBe(400);
      expect((await setStatus(OTHER_MEMBER, web, 'skipped', 'clerk_admin', '   ')).status).toBe(400);
      expect(db.progress).toHaveLength(0);

      const res = await setStatus(OTHER_MEMBER, web, 'skipped', 'clerk_admin', ' Already has a website ');
      expect(res.body.data.cell).toMatchObject({ status: 'skipped', reached: false, skip: { reason: 'Already has a website' } });
      expect(await cellOf(OTHER_MEMBER, 'Website')).toMatchObject({ status: 'skipped', skip: { reason: 'Already has a website' } });
      const d = (await map()).body.data;
      expect(d.skippedPerMilestone[1]).toBe(1);
      expect(d.members.find((m: any) => m.memberId === OTHER_MEMBER).level).toBe(0);

      await setStatus(OTHER_MEMBER, web, 'yet_to_start', 'clerk_admin', 'ignored');
      expect(await cellOf(OTHER_MEMBER, 'Website')).toEqual({ reached: false, reachedBy: null, status: 'yet_to_start' });
      expect(db.progress).toEqual([expect.objectContaining({ status: 'yet_to_start', reason: null })]);
    });

    it('Skipped accepts a voice note instead of a typed reason, and clears it with the status', async () => {
      await call(graph.initializeHandler, { params: P });
      const web = msId('Website');
      const put = (body: object) => call(graph.setMemberMilestoneStatusHandler, { params: { memberId: OTHER_MEMBER, milestoneId: web }, body });
      const url = 'https://cdn.test/voice.m4a';
      expect((await put({ status: 'skipped', reasonVoiceUrl: 'javascript:alert(1)' })).status).toBe(400);
      expect((await put({ status: 'skipped', reasonVoiceUrl: url })).status).toBe(200);
      expect(await cellOf(OTHER_MEMBER, 'Website')).toMatchObject({ status: 'skipped', skip: { reason: null, voiceUrl: url } });
      await put({ status: 'in_progress', reasonVoiceUrl: url });
      expect(db.progress).toEqual([expect.objectContaining({ status: 'in_progress', reason: null, voiceUrl: null })]);
    });

    it('Completed keeps an existing record (its week and note)', async () => {
      await call(graph.initializeHandler, { params: P });
      const c = await config();
      await call(graph.upsertRecordHandler, { params: { memberId: OTHER_MEMBER }, body: { milestoneId: msId('Funnels'), weekId: c.weeks[1].id, note: 'verified' } });
      await setStatus(OTHER_MEMBER, msId('Funnels'), 'completed');
      expect(db.records).toEqual([expect.objectContaining({ memberId: OTHER_MEMBER, weekId: c.weeks[1].id, note: 'verified' })]);
    });

    it('a milestone reached by an approved task stays Completed', async () => {
      await call(graph.initializeHandler, { params: P });
      const res = await setStatus(MEMBER, msId('Ads'), 'not_started');
      expect(res.status).toBe(409);
      expect(await cellOf(MEMBER, 'Ads')).toMatchObject({ status: 'completed', reachedBy: 'activity' });
      expect((await setStatus(MEMBER, msId('Ads'), 'completed')).status).toBe(200);
      expect(db.records).toHaveLength(0);
    });

    it('refuses bad input, other graphs\' milestones, disabled milestones and roles that cannot record', async () => {
      await call(graph.initializeHandler, { params: P });
      await call(graph.initializeHandler, { params: DEF });
      const web = msId('Website');
      expect((await setStatus(OTHER_MEMBER, web, 'done')).status).toBe(400);
      expect((await setStatus(OTHER_MEMBER, 'x', 'completed')).status).toBe(400);
      const defMs = db.milestones.find((m) => m.programId === null)!.id;
      expect((await setStatus(OTHER_MEMBER, defMs, 'completed')).status).toBe(400);
      await setCount(1);
      expect((await setStatus(OTHER_MEMBER, web, 'completed')).status).toBe(400);
      await setCount(6);
      expect((await setStatus(OTHER_MEMBER, web, 'in_progress', 'clerk_mod')).status).toBe(403);
      expect((await setStatus(OTHER_MEMBER, web, 'in_progress', 'clerk_mentor')).status).toBe(200);
    });
  });
});
