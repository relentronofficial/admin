/**
 * Shopify Tech Setup Form (lib/ecommerceSetupForm.ts).
 *
 * Member (JWT cookie):
 *   GET  /api/user/ecommerce-setup-form   { submission | null, prefill }
 *   POST /api/user/ecommerce-setup-form   submit or update (review goes back to pending)
 * Admin (Clerk, members module):
 *   GET   /api/members/ecommerce-setup-forms?search=&status=&page=&limit=
 *   GET   /api/members/:id/ecommerce-setup-form
 *   PATCH /api/members/:id/ecommerce-setup-form/review   { status, note? }
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { REVIEW_STATUSES, setupFormJson, validateSetupForm } from '../../lib/ecommerceSetupForm.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import { getActingAdmin } from '../../lib/adminRole.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLS = `member_id, has_existing_store, website_url, domain_name, full_name, email, company_name, phone, address, street_address, country, city, state,
  postal_code, submitted_at, updated_at, review_status, review_note, reviewed_at, reviewed_by`;

// ── Member ──────────────────────────────────────────────────────────────────

export async function getMySetupFormHandler(req: FastifyRequest, reply: FastifyReply) {
  const db = req.server.prisma;
  const [rows, memberRows] = await Promise.all([
    db.$queryRawUnsafe<any[]>(`SELECT ${COLS} FROM ecommerce_setup_forms WHERE member_id = $1::uuid`, req.memberId),
    db.$queryRawUnsafe<any[]>(
      `SELECT first_name, last_name, email, phone, city, state, country, pincode, business_name, website_url
         FROM members WHERE id = $1::uuid`,
      req.memberId,
    ).catch(() => [] as any[]),
  ]);
  const m = memberRows[0] ?? {};
  const country = typeof m.country === 'string' && /^[A-Za-z]{2}$/.test(m.country) ? m.country.toUpperCase() : null;
  return reply.send({
    success: true,
    data: {
      submission: rows[0] ? setupFormJson(rows[0]) : null,
      // Starting values from the member's profile, so most people only confirm them.
      prefill: {
        fullName: [m.first_name, m.last_name].filter(Boolean).join(' ') || null,
        email: m.email ?? null,
        phone: m.phone ?? null,
        companyName: m.business_name ?? null,
        country,
        state: m.state ?? null,
        city: m.city ?? null,
        postalCode: m.pincode ?? null,
        websiteUrl: m.website_url ?? null,
      },
    },
  });
}

export async function submitMySetupFormHandler(req: FastifyRequest, reply: FastifyReply) {
  const v = validateSetupForm(req.body);
  if (!v.ok) return reply.status(400).send({ success: false, error: 'Please check the highlighted fields.', fields: v.errors });
  const d = v.data;
  const db = req.server.prisma;
  const rows = await db.$queryRawUnsafe<any[]>(
    `INSERT INTO ecommerce_setup_forms
       (member_id, full_name, email, company_name, phone, address, street_address, country, city, state, postal_code,
        has_existing_store, website_url, domain_name)
     VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (member_id) DO UPDATE SET
       has_existing_store = EXCLUDED.has_existing_store, website_url = EXCLUDED.website_url,
       domain_name = EXCLUDED.domain_name,
       full_name = EXCLUDED.full_name, email = EXCLUDED.email, company_name = EXCLUDED.company_name,
       phone = EXCLUDED.phone, address = EXCLUDED.address, street_address = EXCLUDED.street_address,
       country = EXCLUDED.country, city = EXCLUDED.city, state = EXCLUDED.state, postal_code = EXCLUDED.postal_code,
       updated_at = NOW(), review_status = 'pending', reviewed_at = NULL, reviewed_by = NULL
     RETURNING ${COLS}, (xmax = 0) AS inserted`,
    req.memberId, d.fullName, d.email, d.companyName, d.phone, d.address, d.streetAddress, d.country, d.city, d.state, d.postalCode,
    d.hasExistingStore, d.websiteUrl, d.domainName,
  );
  const row = rows[0];
  // An "existing website" answer has no name on the form: use the member's profile name.
  let who = d.fullName;
  if (!who) {
    const m = await db.$queryRawUnsafe<any[]>(
      `SELECT first_name, last_name FROM members WHERE id = $1::uuid`, req.memberId,
    ).catch(() => [] as any[]);
    who = [m[0]?.first_name, m[0]?.last_name].filter(Boolean).join(' ') || 'A member';
  }
  void createAdminNotification(req.server.prisma, {
    title: row?.inserted ? 'Shopify setup form submitted' : 'Shopify setup form updated',
    body: d.hasExistingStore
      ? `${who} already has an e-commerce website: ${d.websiteUrl} (${d.domainName}).`
      : `${who} (${d.companyName}) sent their Shopify Tech Setup Form.`,
    type: 'ecommerce_setup_form',
    metadata: { memberId: req.memberId },
  });
  req.server.io?.to('admin').emit('admin:ecommerce_setup_form', { memberId: req.memberId, fullName: who });
  return reply.send({ success: true, data: setupFormJson(row) });
}

// ── Admin ───────────────────────────────────────────────────────────────────

export async function listSetupFormsHandler(req: FastifyRequest, reply: FastifyReply) {
  const q = (req.query ?? {}) as { search?: string; status?: string; page?: string; limit?: string };
  const page = Math.max(1, Math.min(100_000, Number(q.page) || 1));
  const limit = Math.max(1, Math.min(200, Number(q.limit) || 50));
  const conds: string[] = [];
  const params: unknown[] = [];
  if (q.status && (REVIEW_STATUSES as readonly string[]).includes(q.status)) {
    params.push(q.status); conds.push(`f.review_status = $${params.length}`);
  }
  const search = typeof q.search === 'string' ? q.search.trim().slice(0, 100) : '';
  if (search) {
    params.push(`%${search.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    const p = `$${params.length}`;
    conds.push(`(f.full_name ILIKE ${p} OR f.email ILIKE ${p} OR f.company_name ILIKE ${p} OR f.phone ILIKE ${p}
                 OR f.website_url ILIKE ${p} OR f.domain_name ILIKE ${p}
                 OR m.first_name ILIKE ${p} OR m.last_name ILIKE ${p} OR m.phone ILIKE ${p})`);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const db = req.server.prisma;
  const [rows, countRows, statusRows] = await Promise.all([
    db.$queryRawUnsafe<any[]>(
      `SELECT ${COLS.split(',').map((c) => `f.${c.trim()}`).join(', ')},
              m.first_name AS member_first_name, m.last_name AS member_last_name, m.phone AS member_phone,
              m.profile_photo_url AS member_photo
         FROM ecommerce_setup_forms f JOIN members m ON m.id = f.member_id
         ${where}
        ORDER BY (f.review_status = 'pending') DESC, f.updated_at DESC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      ...params,
    ),
    db.$queryRawUnsafe<Array<{ n: number }>>(
      `SELECT COUNT(*)::int AS n FROM ecommerce_setup_forms f JOIN members m ON m.id = f.member_id ${where}`, ...params,
    ),
    db.$queryRawUnsafe<Array<{ review_status: string; n: number }>>(
      `SELECT review_status, COUNT(*)::int AS n FROM ecommerce_setup_forms GROUP BY review_status`,
    ),
  ]);
  return reply.send({
    success: true,
    data: rows.map((r) => ({
      ...setupFormJson(r),
      member: {
        id: r.member_id,
        name: [r.member_first_name, r.member_last_name].filter(Boolean).join(' ') || null,
        phone: r.member_phone ?? null,
        photoUrl: r.member_photo ?? null,
      },
    })),
    meta: {
      total: countRows[0]?.n ?? 0, page, limit,
      counts: Object.fromEntries(statusRows.map((s) => [s.review_status, s.n])),
    },
  });
}

export async function getMemberSetupFormHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  if (!UUID_RE.test(id)) return reply.status(400).send({ success: false, error: 'Invalid member id' });
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${COLS} FROM ecommerce_setup_forms WHERE member_id = $1::uuid`, id,
  );
  return reply.send({ success: true, data: rows[0] ? setupFormJson(rows[0]) : null });
}

export async function reviewSetupFormHandler(req: FastifyRequest, reply: FastifyReply) {
  const { id } = req.params as { id: string };
  const { status, note } = (req.body ?? {}) as { status?: unknown; note?: unknown };
  if (!UUID_RE.test(id)) return reply.status(400).send({ success: false, error: 'Invalid member id' });
  if (typeof status !== 'string' || !(REVIEW_STATUSES as readonly string[]).includes(status)) {
    return reply.status(400).send({ success: false, error: 'status must be pending, verified or changes_requested' });
  }
  const cleanNote = typeof note === 'string' && note.trim() ? note.trim().slice(0, 1000) : null;
  const admin = await getActingAdmin(req);
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `UPDATE ecommerce_setup_forms
        SET review_status = $2, review_note = $3,
            reviewed_at = CASE WHEN $2 = 'pending' THEN NULL ELSE NOW() END,
            reviewed_by = CASE WHEN $2 = 'pending' THEN NULL ELSE $4 END
      WHERE member_id = $1::uuid
      RETURNING ${COLS}`,
    id, status, cleanNote, admin?.fullName ?? null,
  );
  if (!rows[0]) return reply.status(404).send({ success: false, error: 'This member has not submitted the form' });
  return reply.send({ success: true, data: setupFormJson(rows[0]) });
}
