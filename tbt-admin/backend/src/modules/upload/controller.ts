import type { FastifyReply, FastifyRequest } from 'fastify';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'crypto';
import { env } from '../../config/env.js';
import { deleteBunnyVideo } from '../../lib/bunny.js';
import { cdnObjectUrl } from '../../lib/resourceUrl.js';
import sharp from 'sharp';
import crypto from 'node:crypto';
import { uploadKey, uploadTypeProblem } from '../../lib/uploadPolicy.js';
import { bunnyPartStore, checkComplete, checkPart, completeAudioUpload, partKey } from '../../lib/audioUpload.js';

// Image MIME types that will be converted to WebP before storage
const CONVERTIBLE_IMAGE_TYPES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp',
  'image/avif', 'image/gif', 'image/bmp', 'image/tiff',
]);

// BUNNY_CDN_URL is usually a bare hostname, but may carry a scheme or a
// trailing slash — build public URLs without producing "https://https://…".
// Path segments are percent-encoded so a filename with spaces, # or ? still
// resolves to the stored object.
function cdnPublicUrl(key: string): string {
  return cdnObjectUrl(env.BUNNY_CDN_URL, key);
}

export async function uploadImageHandler(req: FastifyRequest, reply: FastifyReply) {
  const { pathPrefix = 'uploads', filename = 'file' } = req.query as { pathPrefix?: string; filename?: string };
  const rawContentType = (req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const isAdmin = !!req.adminId;
  const memberId = isAdmin ? null : (req.memberId ?? null);
  if (!isAdmin && !memberId) {
    return reply.status(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Please sign in again.' } });
  }
  const typeProblem = uploadTypeProblem(rawContentType, isAdmin);
  if (typeProblem) {
    return reply.status(400).send({ success: false, error: { code: 'BAD_REQUEST', message: typeProblem } });
  }
  let body = req.body as Buffer;
  let contentType = rawContentType;
  let safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '-');

  // Convert images to optimized WebP before storage
  if (CONVERTIBLE_IMAGE_TYPES.has(rawContentType)) {
    try {
      const isAnimated = rawContentType === 'image/gif';
      const converted = await sharp(body, isAnimated ? { animated: true } : {})
        .webp({ quality: 85 })
        .toBuffer();
      const originalSize = body.length;
      body = converted;
      contentType = 'image/webp';
      safeFilename = safeFilename.replace(/\.[^.]*$/, '') + '.webp';
      req.log.info(`[image-opt] ${rawContentType} → webp: ${originalSize} → ${converted.length} bytes (${Math.round((1 - converted.length / originalSize) * 100)}% smaller)`);
    } catch (convErr: any) {
      req.log.warn(`[image-opt] conversion failed, uploading original: ${convErr.message}`);
    }
  }

  // A member's file always goes under their own folder (lib/uploadPolicy.ts).
  const key = uploadKey({ filename: safeFilename, pathPrefix, memberId, nonce: crypto.randomBytes(6).toString('hex') });

  // Primary: Bunny Storage — natively served by BUNNY_CDN_URL (no extra CDN wiring needed)
  if (env.BUNNY_STORAGE_HOSTNAME && env.BUNNY_STORAGE_ZONE && env.BUNNY_STORAGE_ACCESS_KEY && env.BUNNY_CDN_URL) {
    try {
      const uploadUrl = `https://${env.BUNNY_STORAGE_HOSTNAME}/${env.BUNNY_STORAGE_ZONE}/${key}`;
      req.log.info(`Bunny Storage upload start: ${uploadUrl} (${body?.length ?? 0} bytes, ${contentType})`);
      const bunnyRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { AccessKey: env.BUNNY_STORAGE_ACCESS_KEY, 'Content-Type': contentType },
        body: new Uint8Array(body),
      });
      if (!bunnyRes.ok) {
        const text = await bunnyRes.text().catch(() => '');
        req.log.error(`Bunny Storage upload failed [${bunnyRes.status}]: ${text}`);
        // fall through to R2
      } else {
        const publicUrl = cdnPublicUrl(key);
        req.log.info(`Bunny Storage upload success: ${publicUrl}`);
        return reply.send({ success: true, data: { publicUrl }, error: null });
      }
    } catch (bunnyErr: any) {
      req.log.error(`Bunny Storage fetch threw: ${bunnyErr.message}`);
      // fall through to R2
    }
  }

  // Fallback: R2 (requires Bunny CDN pull zone or R2 public bucket to be set up)
  if (env.CLOUDFLARE_R2_ACCOUNT_ID && env.CLOUDFLARE_R2_ACCESS_KEY_ID && env.CLOUDFLARE_R2_SECRET_ACCESS_KEY && env.CLOUDFLARE_R2_BUCKET_NAME) {
    try {
      const s3 = getS3Client();
      await s3.send(new PutObjectCommand({
        Bucket: env.CLOUDFLARE_R2_BUCKET_NAME,
        Key: key,
        Body: body,
        ContentType: contentType,
      }));
      const publicUrl = env.BUNNY_CDN_URL
        ? cdnPublicUrl(key)
        : `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.CLOUDFLARE_R2_BUCKET_NAME}/${key}`;
      return reply.send({ success: true, data: { publicUrl }, error: null });
    } catch (err: any) {
      req.log.error(`R2 upload failed: ${err.message}`);
      return reply.status(502).send({
        success: false,
        error: { code: 'UPLOAD_ERROR', message: 'Upload failed' },
      });
    }
  }

  return reply.status(503).send({
    success: false,
    error: { code: 'SERVICE_UNAVAILABLE', message: 'No storage service configured' },
  });
}

const badRequest = (reply: FastifyReply, message: string) =>
  reply.status(400).send({ success: false, data: null, error: { code: 'BAD_REQUEST', message } });

/** The signed-in uploader (admin, or a member with their own folder) and the storage for voice note parts; replies and returns null if either is missing. */
function audioUploadContext(req: FastifyRequest, reply: FastifyReply) {
  const memberId = req.adminId ? null : (req.memberId ?? null);
  if (!req.adminId && !memberId) {
    reply.status(401).send({ success: false, data: null, error: { code: 'UNAUTHORIZED', message: 'Please sign in again.' } });
    return null;
  }
  const { BUNNY_STORAGE_HOSTNAME: hostname, BUNNY_STORAGE_ZONE: zone, BUNNY_STORAGE_ACCESS_KEY: accessKey } = env;
  if (!hostname || !zone || !accessKey || !env.BUNNY_CDN_URL) {
    reply.status(503).send({ success: false, data: null, error: { code: 'SERVICE_UNAVAILABLE', message: 'No storage service configured' } });
    return null;
  }
  return { owner: { memberId }, store: bunnyPartStore({ hostname, zone, accessKey }) };
}

// PUT /api/upload/audio-part?uploadId=&index= — one part of a long voice note (safe to repeat)
export async function uploadAudioPartHandler(req: FastifyRequest, reply: FastifyReply) {
  const ctx = audioUploadContext(req, reply);
  if (!ctx) return reply;
  const { uploadId, index } = req.query as { uploadId?: string; index?: string };
  const body = req.body as Buffer;
  const check = checkPart(uploadId, index, Buffer.isBuffer(body) ? body.length : 0);
  if (!check.ok) return badRequest(reply, check.error);
  try {
    await ctx.store.put(partKey(ctx.owner, uploadId!, check.index), new Uint8Array(body), 'application/octet-stream', body.length);
    return reply.send({ success: true, data: { index: check.index }, error: null });
  } catch (err: any) {
    req.log.error(`Voice note part failed: ${err.message}`);
    return reply.status(502).send({ success: false, data: null, error: { code: 'UPLOAD_ERROR', message: 'Upload failed' } });
  }
}

// POST /api/upload/audio-complete { uploadId, parts, size, contentType, filename, pathPrefix } → { publicUrl }
export async function completeAudioUploadHandler(req: FastifyRequest, reply: FastifyReply) {
  const ctx = audioUploadContext(req, reply);
  if (!ctx) return reply;
  const check = checkComplete(req.body);
  if (!check.ok) return badRequest(reply, check.error);
  try {
    const key = await completeAudioUpload(ctx.store, ctx.owner, check);
    return reply.send({ success: true, data: { publicUrl: cdnPublicUrl(key) }, error: null });
  } catch (err: any) {
    req.log.error(`Voice note could not be joined: ${err.message}`);
    return reply.status(502).send({ success: false, data: null, error: { code: 'UPLOAD_ERROR', message: 'Upload failed' } });
  }
}

function getS3Client(): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${env.CLOUDFLARE_R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID || '',
      secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || '',
    },
  });
}

export async function getPresignedUrlHandler(request: FastifyRequest, reply: FastifyReply) {
  const { filename, contentType, bucket, pathPrefix } = request.body as {
    filename: string;
    contentType: string;
    bucket?: string;
    pathPrefix?: string;
  };

  if (!filename || !contentType) {
    return reply.status(400).send({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Filename and contentType are required' },
    });
  }

  // Members only reach here through authenticateAdminOrMember: their files are
  // kept to their own folder and to safe types (lib/uploadPolicy.ts).
  const isAdmin = !!request.adminId;
  const memberId = isAdmin ? null : (request.memberId ?? null);
  if (!isAdmin && !memberId) {
    return reply.status(401).send({ success: false, error: { code: 'UNAUTHORIZED', message: 'Please sign in again.' } });
  }
  const typeProblem = uploadTypeProblem(String(contentType), isAdmin);
  if (typeProblem) {
    return reply.status(400).send({ success: false, error: { code: 'BAD_REQUEST', message: typeProblem } });
  }
  void bucket; // one bucket for everything; the old per-bucket name is ignored
  const key = uploadKey({ filename: String(filename), pathPrefix, memberId, nonce: crypto.randomBytes(6).toString('hex') });

  // Cloudflare R2 presigned PUT, delivered via Bunny CDN
  const command = new PutObjectCommand({
    Bucket: env.CLOUDFLARE_R2_BUCKET_NAME,
    Key: key,
    ContentType: contentType,
  });

  try {
    const s3 = getS3Client();
    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 3600 });
    const publicUrl = cdnPublicUrl(key);

    return reply.send({ success: true, data: { uploadUrl, publicUrl } });
  } catch (err: any) {
    request.server.log.error(err);
    return reply.status(500).send({
      success: false,
      error: { code: 'UPLOAD_ERROR', message: 'Failed to generate R2 upload URL' },
    });
  }
}

export async function deleteBunnyVideoHandler(request: FastifyRequest, reply: FastifyReply) {
  const { videoId } = request.params as { videoId: string };

  // Shared with the ad campaign module (lib/bunny.ts) so the REST call lives
  // in one place. Behaviour is unchanged: 404 still counts as success.
  const result = await deleteBunnyVideo(videoId);

  if (!result.ok) {
    if (result.reason === 'not_configured') {
      return reply.status(503).send({
        success: false,
        error: { code: 'SERVICE_UNAVAILABLE', message: 'Bunny Stream is not configured' },
      });
    }
    request.server.log.error(`Bunny Stream delete video failed: ${result.detail ?? ''}`);
    return reply.status(502).send({
      success: false,
      error: { code: 'BUNNY_ERROR', message: 'Failed to delete video from Bunny Stream' },
    });
  }

  return reply.send({ success: true, data: null, error: null });
}

export async function createBunnyVideoHandler(request: FastifyRequest, reply: FastifyReply) {
  const { title } = request.body as { title?: string };

  if (!env.BUNNY_STREAM_API_KEY || !env.BUNNY_STREAM_LIBRARY_ID) {
    return reply.status(503).send({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Bunny Stream is not configured' },
    });
  }

  const libraryId = env.BUNNY_STREAM_LIBRARY_ID;
  const apiKey = env.BUNNY_STREAM_API_KEY;

  // Step 1: Create video entry in Bunny Stream
  let videoId: string;
  try {
    const createRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos`, {
      method: 'POST',
      headers: {
        AccessKey: apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ title: title || 'Untitled' }),
    });

    if (!createRes.ok) {
      const errText = await createRes.text();
      request.server.log.error(`Bunny Stream create video failed: ${errText}`);
      return reply.status(502).send({
        success: false,
        error: { code: 'BUNNY_ERROR', message: 'Failed to create video in Bunny Stream' },
      });
    }

    const videoData = (await createRes.json()) as { guid: string };
    videoId = videoData.guid;
  } catch (err: any) {
    request.server.log.error(err);
    return reply.status(500).send({
      success: false,
      error: { code: 'BUNNY_ERROR', message: 'Bunny Stream request failed' },
    });
  }

  // Step 2: Compute TUS auth signature for direct browser-to-Bunny upload
  // Formula: SHA256(libraryId + apiKey + expiryTimestamp + videoId)
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const signature = createHash('sha256')
    .update(libraryId + apiKey + expiry + videoId)
    .digest('hex');

  const embedUrl = `https://iframe.mediadelivery.net/embed/${libraryId}/${videoId}`;

  return reply.send({
    success: true,
    data: {
      videoId,
      tusUploadUrl: 'https://video.bunnycdn.com/tusupload',
      tusHeaders: {
        AuthorizationSignature: signature,
        AuthorizationExpire: expiry,
        VideoId: videoId,
        LibraryId: libraryId,
      },
      embedUrl,
    },
  });
}
