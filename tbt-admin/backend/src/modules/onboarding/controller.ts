import type { FastifyRequest, FastifyReply } from 'fastify';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getPresignedUrlHandler } from '../upload/controller.js';
import { createAdminNotification } from '../../lib/adminNotifications.js';
import { canEditOnboarding, canSubmitOnboarding, checkOnboardingReadyToSubmit, detectProfilePhotoType, mentorshipChoiceMissing, PROFILE_PHOTO_REQUIRED_MESSAGE, validateProfilePhotoUpload } from '../../lib/onboardingLogic.js';
import { invalidateMemberModuleAccess, loadMemberModuleAccess } from '../../lib/memberModuleAccess.js';
import { dropUnsetOnboardingFields, onboardingButtonSchema, onboardingContentSchema, onboardingUpdateSchema, presignDocumentSchema, registerDocumentSchema } from './schema.js';
import { env } from '../../config/env.js';
import { readProfileExtras, writeProfileExtras } from '../../lib/memberProfileExtras.js';
import { storeProfilePhoto } from '../../lib/profilePhotoStorage.js';
import bcrypt from 'bcrypt';
import { passwordProblem, unlockMentorship } from '../../lib/mentorshipLock.js';
import crypto from 'node:crypto';
import { istDay, MIN_GAP_MINUTES, needsOnboardingReminder, reminderDue, reminderItems, REMINDERS_PER_DAY } from '../../lib/onboardingReminder.js';

const PROFILE_SELECT = {
  phone: true, email: true,
  firstName: true, lastName: true, dob: true, gender: true, profilePhotoUrl: true,
  city: true, state: true, pincode: true, businessName: true, businessType: true,
  businessEstablishedOn: true, productServiceType: true, instagramLink: true,
  annualTurnover: true, goalAfter90Days: true, preferredSessionMode: true, gstNumber: true,
  marketingChannels: true, marketingChannelName: true, hasMarketingTeam: true,
  marketingTeamDetails: true, hasVideoEditing: true, videoEditingDetails: true,
  domainHostingDetails: true, businessAddress: true, sector: true, industry: true,
  subIndustry: true, businessStage: true, currentChallenges: true,
} as const;

// Skills / growth fields and watched video steps live in member_profile_extras
// (members is at the column limit) — lib/memberProfileExtras.ts.

// GET /api/onboarding — current wizard state (member-facing)
export async function getOnboardingHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const [member, documents, extras] = await Promise.all([
    req.server.prisma.member.findUnique({
      where: { id: memberId },
      select: {
        status: true, verificationStatus: true, onboardingCompleted: true,
        onboardingSubmittedAt: true, onboardingReviewNote: true, passwordHash: true,
        ...PROFILE_SELECT,
      } as any,
    }),
    req.server.prisma.kycDocument.findMany({
      where: { memberId },
      select: { id: true, documentType: true, documentUrl: true, status: true },
      orderBy: { createdAt: 'asc' },
    }),
    readProfileExtras(req.server.prisma, memberId).catch((err) => {
      req.log.warn({ err, memberId }, 'readProfileExtras failed');
      return {} as Record<string, unknown>;
    }),
  ]);

  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });

  const { status, verificationStatus, onboardingCompleted, onboardingSubmittedAt, onboardingReviewNote, passwordHash, ...profile } = member as any;
  return reply.send({
    success: true,
    data: {
      status, verificationStatus, onboardingCompleted, onboardingSubmittedAt, onboardingReviewNote,
      // Never the hash itself: only whether the "Create your password" step is needed.
      hasPassword: !!passwordHash,
      profile: { ...profile, ...extras, watchedVideoSteps: extras.watchedVideoSteps ?? [] },
      documents,
    },
    error: null,
  });
}

// PATCH /api/onboarding — save progress (member-facing)
export async function updateOnboardingHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const parsed = onboardingUpdateSchema.partial().safeParse(dropUnsetOnboardingFields(req.body));
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }

  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { verificationStatus: true } as any });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  if (!canEditOnboarding((member as any).verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Onboarding cannot be edited in its current state' });
  }

  const {
    hasWebsite, weeklyWebsiteOrders,
    skillBusinessFoundation, skillContent, skillFunnels, skillAds, skillSales, skillOverallMarketing,
    weeklyLearningHours,
    teamSize, businessStartedFrom, instagramStats, facebookStats, websiteUrl, revenueGoalAfterTbt,
    watchedVideoSteps,
    country, hasLastName, hasBusiness, hasGst, hasInstagram, hasFacebook,
    ...prismaFields
  } = parsed.data;

  const data: Record<string, unknown> = { ...prismaFields };
  if (data.dob) data.dob = new Date(data.dob as string);
  if (data.businessEstablishedOn) data.businessEstablishedOn = new Date(data.businessEstablishedOn as string);

  const promises: Promise<unknown>[] = [
    req.server.prisma.member.update({
      where: { id: memberId },
      data: data as any,
      select: PROFILE_SELECT as any,
    }),
    writeProfileExtras(req.server.prisma, memberId, {
      hasWebsite, weeklyWebsiteOrders,
      skillBusinessFoundation, skillContent, skillFunnels, skillAds, skillSales, skillOverallMarketing,
      weeklyLearningHours,
      teamSize, businessStartedFrom, instagramStats, facebookStats, websiteUrl, revenueGoalAfterTbt,
      watchedVideoSteps,
      country, hasLastName, hasBusiness, hasGst, hasInstagram, hasFacebook,
    }),
  ];
  const [updated] = await Promise.all(promises);

  if (prismaFields.businessType !== undefined || prismaFields.productServiceType !== undefined) {
    void invalidateMemberModuleAccess(req.server.redis ?? null, memberId);
  }

  const extras = await readProfileExtras(req.server.prisma, memberId);
  return reply.send({ success: true, data: { ...updated as object, ...extras }, error: null });
}

const CONTENT_COLS = `id, step_key AS "stepKey", title, text_body AS "textBody", video_url AS "videoUrl", audio_url AS "audioUrl", image_url AS "imageUrl", lottie_url AS "lottieUrl", quiz_data AS "quizData", cta_label AS "ctaLabel", sort_order AS "sortOrder", is_active AS "isActive"`;

// GET /api/onboarding/content — active step content (member-facing)
export async function getOnboardingContentHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${CONTENT_COLS} FROM onboarding_content WHERE is_active = true ORDER BY sort_order ASC`,
  );
  return reply.send({ success: true, data: rows, error: null });
}

const BUTTON_COLS = `id, name, is_active AS "isActive"`;

// GET /api/onboarding/buttons — active CTA buttons (member-facing)
export async function getOnboardingButtonsHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${BUTTON_COLS} FROM onboarding_buttons WHERE is_active = true ORDER BY created_at ASC`,
  );
  return reply.send({ success: true, data: rows, error: null });
}

// POST /api/onboarding/photo/presign — member-facing, presign for profile photo upload
export async function presignProfilePhotoHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const parsed = presignDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }

  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { verificationStatus: true } as any });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  if (!canEditOnboarding((member as any).verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Profile photo cannot be changed in the current state' });
  }

  (req.body as any).bucket = 'profile-photos';
  (req.body as any).pathPrefix = `members/${memberId}`;
  return getPresignedUrlHandler(req, reply);
}

// POST /api/onboarding/documents/presign — member-facing, thin wrapper over
// the existing presigned-upload handler with a server-fixed bucket/prefix.
// The client-supplied bucket/pathPrefix on the generic upload endpoint is
// never used here — see SELF_ONBOARDING_SPECKIT.md §5.3.
export async function presignOnboardingDocumentHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const parsed = presignDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }

  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { verificationStatus: true } as any });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  if (!canEditOnboarding((member as any).verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Documents cannot be uploaded in the current state' });
  }

  (req.body as any).bucket = 'kyc-documents';
  // ID documents get an unguessable folder (the upload lands under members/<id>/).
  (req.body as any).pathPrefix = `kyc/${crypto.randomBytes(16).toString('hex')}`;
  return getPresignedUrlHandler(req, reply);
}

// POST /api/onboarding/documents/upload — member-facing, upload document via backend (avoids R2 CORS from user-web domain)
export async function uploadOnboardingDocumentHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const { documentType = 'other', filename = 'document' } = req.query as { documentType?: string; filename?: string };

  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { verificationStatus: true } as any });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  if (!canEditOnboarding((member as any).verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Documents cannot be uploaded in the current state' });
  }

  const body = req.body as Buffer;
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return reply.status(400).send({ success: false, data: null, error: 'No file received' });
  }

  const contentType = (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0].trim();
  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  // ID documents: an unguessable folder, so a link can't be worked out from the member id and time.
  const key = `members/${memberId}/kyc/${crypto.randomBytes(16).toString('hex')}/${Date.now()}-${safeFilename}`;

  let publicUrl: string | undefined;

  // Primary: Bunny Storage
  if (env.BUNNY_STORAGE_HOSTNAME && env.BUNNY_STORAGE_ZONE && env.BUNNY_STORAGE_ACCESS_KEY && env.BUNNY_CDN_URL) {
    try {
      const res = await fetch(`https://${env.BUNNY_STORAGE_HOSTNAME}/${env.BUNNY_STORAGE_ZONE}/${key}`, {
        method: 'PUT',
        headers: { AccessKey: env.BUNNY_STORAGE_ACCESS_KEY, 'Content-Type': contentType },
        body: new Uint8Array(body),
      });
      if (res.ok) {
        publicUrl = `https://${env.BUNNY_CDN_URL}/${key}`;
        req.log.info({ memberId }, 'KYC doc uploaded to Bunny');
      } else {
        req.log.warn(`Bunny KYC upload [${res.status}] – trying R2`);
      }
    } catch (e: any) {
      req.log.warn(`Bunny KYC upload error – trying R2: ${e.message}`);
    }
  }

  // Fallback: R2
  if (!publicUrl && env.CLOUDFLARE_R2_ACCOUNT_ID && env.CLOUDFLARE_R2_ACCESS_KEY_ID && env.CLOUDFLARE_R2_SECRET_ACCESS_KEY && env.CLOUDFLARE_R2_BUCKET_NAME) {
    try {
      const s3 = new S3Client({
        region: 'auto',
        endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID, secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY },
      });
      await s3.send(new PutObjectCommand({ Bucket: env.CLOUDFLARE_R2_BUCKET_NAME, Key: key, Body: body, ContentType: contentType }));
      publicUrl = env.BUNNY_CDN_URL ? `https://${env.BUNNY_CDN_URL}/${key}` : `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.CLOUDFLARE_R2_BUCKET_NAME}/${key}`;
      req.log.info({ memberId }, 'KYC doc uploaded to R2');
    } catch (e: any) {
      req.log.error(`R2 KYC upload failed: ${e.message}`);
    }
  }

  if (!publicUrl) {
    return reply.status(502).send({ success: false, data: null, error: 'Upload failed – no storage service available' });
  }

  const doc = await req.server.prisma.kycDocument.create({
    data: { memberId, documentType, documentUrl: publicUrl, status: 'pending' },
    select: { id: true, documentType: true, documentUrl: true, status: true },
  });
  return reply.status(201).send({ success: true, data: doc, error: null });
}

// POST /api/onboarding/photo/upload — member-facing, upload the profile photo via
// the backend (same reason as documents/upload: the R2 bucket's CORS rejects a
// direct browser PUT from the user-web domain). Saves the URL on the member so
// the photo survives a refresh before the profile step is submitted.
export async function uploadProfilePhotoHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const { filename = 'photo' } = req.query as { filename?: string };

  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { verificationStatus: true } as any });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  if (!canEditOnboarding((member as any).verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Profile photo cannot be changed in the current state' });
  }

  const contentType = (req.headers['content-type'] ?? '').split(';')[0].trim();
  if (!contentType.startsWith('image/')) {
    return reply.status(400).send({ success: false, data: null, error: 'Please choose an image file' });
  }
  const body = req.body as Buffer;
  // Empty, oversized, or not really an image (checked from the file's bytes) → refused.
  const invalid = validateProfilePhotoUpload(Buffer.isBuffer(body) ? body : null);
  if (invalid) return reply.status(invalid.status).send({ success: false, data: null, error: invalid.error });
  const photoType = detectProfilePhotoType(body)!;

  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  const key = `members/${memberId}/${Date.now()}-${safeFilename}`;

  const publicUrl = await storeProfilePhoto(req.log, key, body, photoType);

  if (!publicUrl) {
    return reply.status(502).send({ success: false, data: null, error: 'Upload failed – no storage service available' });
  }

  await req.server.prisma.member.update({ where: { id: memberId }, data: { profilePhotoUrl: publicUrl } as any });
  return reply.status(201).send({ success: true, data: { publicUrl }, error: null });
}

// POST /api/onboarding/documents — member-facing, register an uploaded document
export async function registerOnboardingDocumentHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const parsed = registerDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }

  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { verificationStatus: true } as any });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  if (!canEditOnboarding((member as any).verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Documents cannot be uploaded in the current state' });
  }

  const doc = await req.server.prisma.kycDocument.create({
    data: { memberId, documentType: parsed.data.documentType, documentUrl: parsed.data.documentUrl, status: 'pending' },
    select: { id: true, documentType: true, documentUrl: true, status: true },
  });
  return reply.status(201).send({ success: true, data: doc, error: null });
}

// DELETE /api/onboarding/documents/:id — member-facing, remove a wrongly-uploaded document
export async function deleteOnboardingDocumentHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const memberId = req.memberId!;
  const doc = await req.server.prisma.kycDocument.findUnique({ where: { id: req.params.id } });
  // 404 rather than 403 for a document that isn't this member's — never
  // confirm existence of another member's document.
  if (!doc || doc.memberId !== memberId) {
    return reply.status(404).send({ success: false, data: null, error: 'Document not found' });
  }
  if (doc.status === 'verified') {
    return reply.status(403).send({ success: false, data: null, error: 'A verified document cannot be removed' });
  }

  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { verificationStatus: true } as any });
  if (!canEditOnboarding((member as any)?.verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Documents cannot be removed in the current state' });
  }

  await req.server.prisma.kycDocument.delete({ where: { id: req.params.id } });
  return reply.send({ success: true, data: null, error: null });
}

// POST /api/onboarding/submit — member-facing, submit for admin review
export async function submitOnboardingHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const [member, documentCount, videoContentRows, extras] = await Promise.all([
    req.server.prisma.member.findUnique({
      where: { id: memberId },
      select: { verificationStatus: true, passwordHash: true, ...PROFILE_SELECT } as any,
    }),
    req.server.prisma.kycDocument.count({ where: { memberId } }),
    req.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT step_key AS "stepKey" FROM onboarding_content WHERE is_active = true AND video_url IS NOT NULL AND video_url <> '' ORDER BY sort_order ASC`,
    ),
    readProfileExtras(req.server.prisma, memberId),
  ]);
  // The web wizard's mentorship-choice step. A failed lookup never blocks a submit.
  const mentorshipMissing = await loadMemberModuleAccess(req.server.prisma, req.server.redis ?? null, memberId)
    .then(mentorshipChoiceMissing)
    .catch((err: any) => { req.log.warn({ err: err?.message, memberId }, 'onboarding submit: module access lookup failed'); return false; });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  // A verified member editing their details: every step was already saved by
  // PATCH /api/onboarding, so finishing the wizard needs no new review.
  if ((member as any).verificationStatus === 'verified') {
    return reply.send({ success: true, data: { verificationStatus: 'verified', onboardingSubmittedAt: null }, error: null });
  }
  if (!canSubmitOnboarding((member as any).verificationStatus)) {
    return reply.status(403).send({ success: false, data: null, error: 'Onboarding cannot be submitted in its current state' });
  }

  const requiredVideoStepKeys = videoContentRows.map((r: any) => r.stepKey as string);
  const { passwordHash, ...memberProfile } = member as any;
  const profileWithWatched = { ...memberProfile, ...extras, watchedVideoSteps: extras.watchedVideoSteps ?? [] };
  const check = checkOnboardingReadyToSubmit(profileWithWatched, documentCount, requiredVideoStepKeys, {
    mentorshipMissing, passwordMissing: !passwordHash,
  });
  if (!check.valid) {
    const onlyPhotoMissing = !check.hasProfilePhoto && check.missingFields.length === 1 && check.hasDocument && check.unwatchedVideoSteps.length === 0;
    return reply.status(400).send({
      success: false,
      data: { missingFields: check.missingFields, hasDocument: check.hasDocument, hasProfilePhoto: check.hasProfilePhoto, unwatchedVideoSteps: check.unwatchedVideoSteps },
      error: onlyPhotoMissing
        ? `${PROFILE_PHOTO_REQUIRED_MESSAGE} Please upload your photo before submitting.`
        : `Please complete all required fields${check.hasProfilePhoto ? '' : ' (including your profile photo)'}, upload at least one document, and watch all required videos before submitting`,
    });
  }

  const updated = await req.server.prisma.member.update({
    where: { id: memberId },
    data: { verificationStatus: 'under_review', onboardingSubmittedAt: new Date(), onboardingReviewNote: null } as any,
    select: { verificationStatus: true, onboardingSubmittedAt: true } as any,
  });

  // Admins are notified here, not at signup — see SELF_ONBOARDING_SPECKIT.md §5.4.
  const fullName = `${(member as any).firstName} ${(member as any).lastName ?? ''}`.trim();
  req.server.io.to('admin').emit('admin:member_pending', {
    memberId, fullName, phone: (member as any).phone, createdAt: new Date().toISOString(),
  });
  void createAdminNotification(req.server.prisma, {
    title: 'Onboarding Submitted',
    body: `${fullName} submitted their onboarding application for review.`,
    type: 'member_pending',
    metadata: { memberId },
  });

  return reply.send({ success: true, data: updated, error: null });
}

// ── Admin content management (Clerk-protected, registered under /admin) ──

export async function adminListOnboardingContentHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${CONTENT_COLS}, created_at AS "createdAt", updated_at AS "updatedAt" FROM onboarding_content ORDER BY sort_order ASC`,
  );
  return reply.send({ success: true, data: rows, error: null });
}

export async function adminCreateOnboardingContentHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = onboardingContentSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }
  const d = parsed.data;
  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO onboarding_content (step_key, title, text_body, video_url, audio_url, image_url, lottie_url, quiz_data, cta_label, sort_order, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)
     RETURNING ${CONTENT_COLS}`,
    d.stepKey, d.title, d.textBody ?? null, d.videoUrl ?? null, d.audioUrl ?? null,
    d.imageUrl ?? null, d.lottieUrl ?? null,
    d.quizData ? JSON.stringify(d.quizData) : null,
    d.ctaLabel ?? null, d.sortOrder ?? 0, d.isActive ?? true,
  );
  return reply.status(201).send({ success: true, data: row, error: null });
}

export async function adminUpdateOnboardingContentHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const parsed = onboardingContentSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }
  const d = parsed.data;
  const setClauses: string[] = [];
  const vals: unknown[] = [];
  let idx = 1;
  if (d.stepKey !== undefined)  { setClauses.push(`step_key = $${idx++}`);   vals.push(d.stepKey); }
  if (d.title !== undefined)    { setClauses.push(`title = $${idx++}`);       vals.push(d.title); }
  if (d.textBody !== undefined) { setClauses.push(`text_body = $${idx++}`);   vals.push(d.textBody); }
  if (d.videoUrl !== undefined) { setClauses.push(`video_url = $${idx++}`);   vals.push(d.videoUrl); }
  if (d.audioUrl !== undefined) { setClauses.push(`audio_url = $${idx++}`);   vals.push(d.audioUrl); }
  if (d.imageUrl !== undefined) { setClauses.push(`image_url = $${idx++}`);   vals.push(d.imageUrl); }
  if (d.lottieUrl !== undefined){ setClauses.push(`lottie_url = $${idx++}`);  vals.push(d.lottieUrl); }
  if (d.quizData !== undefined) { setClauses.push(`quiz_data = $${idx++}::jsonb`); vals.push(d.quizData ? JSON.stringify(d.quizData) : null); }
  if (d.ctaLabel !== undefined) { setClauses.push(`cta_label = $${idx++}`);   vals.push(d.ctaLabel ?? null); }
  if (d.sortOrder !== undefined){ setClauses.push(`sort_order = $${idx++}`);  vals.push(d.sortOrder); }
  if (d.isActive !== undefined) { setClauses.push(`is_active = $${idx++}`);   vals.push(d.isActive); }
  if (setClauses.length === 0) return reply.send({ success: true, data: null, error: null });
  setClauses.push(`updated_at = NOW()`);
  vals.push(req.params.id);
  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `UPDATE onboarding_content SET ${setClauses.join(', ')} WHERE id = $${idx}::uuid RETURNING ${CONTENT_COLS}`,
    ...vals,
  );
  return reply.send({ success: true, data: row ?? null, error: null });
}

export async function adminDeleteOnboardingContentHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  await req.server.prisma.$executeRawUnsafe(`DELETE FROM onboarding_content WHERE id = $1::uuid`, req.params.id);
  return reply.send({ success: true, data: null, error: null });
}

// PUT /api/onboarding/admin/content/reorder — { ids: string[] } sets sort_order by array position
export async function adminReorderOnboardingContentHandler(req: FastifyRequest, reply: FastifyReply) {
  const { ids } = (req.body ?? {}) as { ids?: string[] };
  if (!Array.isArray(ids) || ids.length === 0) {
    return reply.status(400).send({ success: false, data: null, error: 'ids array is required' });
  }
  await Promise.all(
    ids.map((id, idx) =>
      req.server.prisma.$executeRawUnsafe(
        `UPDATE onboarding_content SET sort_order = $1, updated_at = NOW() WHERE id = $2::uuid`,
        idx,
        id,
      ),
    ),
  );
  return reply.send({ success: true, data: null, error: null });
}

// ── Admin onboarding-button management (Clerk-protected, registered under /admin) ──

export async function adminListOnboardingButtonsHandler(req: FastifyRequest, reply: FastifyReply) {
  const rows = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT ${BUTTON_COLS}, created_at AS "createdAt", updated_at AS "updatedAt" FROM onboarding_buttons ORDER BY created_at ASC`,
  );
  return reply.send({ success: true, data: rows, error: null });
}

export async function adminCreateOnboardingButtonHandler(req: FastifyRequest, reply: FastifyReply) {
  const parsed = onboardingButtonSchema.safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }
  const name = parsed.data.name.trim();

  const [dup] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `SELECT id FROM onboarding_buttons WHERE lower(name) = lower($1) LIMIT 1`, name,
  );
  if (dup) {
    return reply.status(409).send({ success: false, data: null, error: 'A button with this name already exists' });
  }

  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `INSERT INTO onboarding_buttons (name, is_active) VALUES ($1, $2) RETURNING ${BUTTON_COLS}`,
    name, parsed.data.isActive ?? true,
  );
  return reply.status(201).send({ success: true, data: row, error: null });
}

export async function adminUpdateOnboardingButtonHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  const parsed = onboardingButtonSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return reply.status(400).send({ success: false, data: null, error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
  }
  const d = parsed.data;
  if (d.name === undefined && d.isActive === undefined) {
    return reply.status(400).send({ success: false, data: null, error: 'Nothing to update' });
  }

  let name: string | undefined;
  if (d.name !== undefined) {
    name = d.name.trim();
    if (!name) {
      return reply.status(400).send({ success: false, data: null, error: 'Button name is required' });
    }
    const [dup] = await req.server.prisma.$queryRawUnsafe<any[]>(
      `SELECT id FROM onboarding_buttons WHERE lower(name) = lower($1) AND id != $2::uuid LIMIT 1`,
      name, req.params.id,
    );
    if (dup) {
      return reply.status(409).send({ success: false, data: null, error: 'A button with this name already exists' });
    }
  }

  const setClauses: string[] = [];
  const vals: unknown[] = [];
  let idx = 1;
  if (name !== undefined) { setClauses.push(`name = $${idx++}`); vals.push(name); }
  if (d.isActive !== undefined) { setClauses.push(`is_active = $${idx++}`); vals.push(d.isActive); }
  setClauses.push(`updated_at = NOW()`);
  vals.push(req.params.id);
  const [row] = await req.server.prisma.$queryRawUnsafe<any[]>(
    `UPDATE onboarding_buttons SET ${setClauses.join(', ')} WHERE id = $${idx}::uuid RETURNING ${BUTTON_COLS}`,
    ...vals,
  );
  if (!row) {
    return reply.status(404).send({ success: false, data: null, error: 'Button not found' });
  }
  return reply.send({ success: true, data: row, error: null });
}

export async function adminDeleteOnboardingButtonHandler(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
  await req.server.prisma.$executeRawUnsafe(`DELETE FROM onboarding_buttons WHERE id = $1::uuid`, req.params.id);
  return reply.send({ success: true, data: null, error: null });
}

// POST /api/onboarding/password { password } — the "Create your password" step.
// Only for a member who has no password yet (one set at /signup or /login stays;
// changing it goes through the WhatsApp-code reset). It is the password the
// Mentorship prompt asks for (lib/mentorshipLock.ts), so this sign-in is unlocked too.
export async function setOnboardingPasswordHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const password = (req.body as any)?.password;
  const problem = passwordProblem(password);
  if (problem) return reply.status(400).send({ success: false, data: null, error: problem });
  const member = await req.server.prisma.member.findUnique({ where: { id: memberId }, select: { passwordHash: true } as any });
  if (!member) return reply.status(404).send({ success: false, data: null, error: 'Member not found' });
  if ((member as any).passwordHash) {
    return reply.status(409).send({ success: false, data: null, error: 'You already have a password.' });
  }
  const passwordHash = await bcrypt.hash(password, 12);
  // Only while still unset, so two tabs cannot overwrite each other's choice.
  const updated = await (req.server.prisma.member as any).updateMany({ where: { id: memberId, passwordHash: null }, data: { passwordHash } });
  if (!updated.count) return reply.status(409).send({ success: false, data: null, error: 'You already have a password.' });
  await unlockMentorship(req.server.prisma as any, memberId, req.loginId);
  return reply.send({ success: true, data: { hasPassword: true }, error: null });
}

// POST /api/onboarding/reminder/claim — member-facing. Whether to show the
// "finish your onboarding form" pop-up now (lib/onboardingReminder.ts). A
// reminder is counted when it is handed out, in one statement, so two tabs
// or devices asking at once can't push the day past its limit.
export async function claimOnboardingReminderHandler(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.memberId!;
  const db = req.server.prisma;
  const none = () => reply.header('Cache-Control', 'no-store').send({ success: true, data: { show: false }, error: null });

  const member = await db.member.findUnique({
    where: { id: memberId },
    select: { status: true, verificationStatus: true, deletedAt: true, onboardingReviewNote: true, ...PROFILE_SELECT } as any,
  });
  if (!member || (member as any).deletedAt || !needsOnboardingReminder(member as any)) return none();

  const now = new Date();
  const day = istDay(now);
  const [log] = await db.$queryRawUnsafe<Array<{ today: number; last: Date | null }>>(
    `SELECT COALESCE(SUM(shown_count) FILTER (WHERE day = $2::date), 0)::int AS today, MAX(last_shown_at) AS last
       FROM onboarding_reminders WHERE member_id = $1::uuid`,
    memberId, day,
  );
  if (!reminderDue({ shownToday: log?.today ?? 0, lastShownAt: log?.last ?? null, now })) return none();

  const [documentCount, videoContentRows, extras] = await Promise.all([
    db.kycDocument.count({ where: { memberId } }),
    db.$queryRawUnsafe<any[]>(
      `SELECT step_key AS "stepKey" FROM onboarding_content WHERE is_active = true AND video_url IS NOT NULL AND video_url <> ''`,
    ),
    readProfileExtras(db, memberId),
  ]);
  const check = checkOnboardingReadyToSubmit(
    { ...(member as any), ...extras, watchedVideoSteps: extras.watchedVideoSteps ?? [] },
    documentCount, videoContentRows.map((r: any) => r.stepKey as string),
  );
  const items = reminderItems(check, (member as any).verificationStatus);

  const claimed = await db.$queryRawUnsafe<Array<{ shown: number }>>(
    `INSERT INTO onboarding_reminders (member_id, day, shown_count, last_shown_at)
     VALUES ($1::uuid, $2::date, 1, NOW())
     ON CONFLICT (member_id, day) DO UPDATE
        SET shown_count = onboarding_reminders.shown_count + 1, last_shown_at = NOW()
      WHERE onboarding_reminders.shown_count < $3::int
        AND (onboarding_reminders.last_shown_at IS NULL
             OR onboarding_reminders.last_shown_at <= NOW() - make_interval(mins => $4::int))
     RETURNING shown_count AS shown`,
    memberId, day, REMINDERS_PER_DAY, MIN_GAP_MINUTES,
  );
  if (!claimed.length) return none();
  return reply.header('Cache-Control', 'no-store').send({
    success: true,
    data: {
      show: true,
      items,
      changesRequested: (member as any).verificationStatus === 'changes_requested',
      reviewNote: (member as any).verificationStatus === 'changes_requested' ? ((member as any).onboardingReviewNote ?? null) : null,
      shownToday: claimed[0].shown,
      perDay: REMINDERS_PER_DAY,
    },
    error: null,
  });
}
