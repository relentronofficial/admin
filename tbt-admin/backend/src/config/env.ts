import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(8000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().url(),
  DIRECT_URL: z.string().url(),
  SUPABASE_URL: z.string().url().optional().or(z.literal('')),
  SUPABASE_ANON_KEY: z.string().optional().or(z.literal('')),
  SUPABASE_SERVICE_KEY: z.string().optional().or(z.literal('')),
  CLERK_SECRET_KEY: z.string(),
  CLERK_PUBLISHABLE_KEY: z.string(),
  CLERK_JWKS_URL: z.string().url().optional().or(z.literal('')),
  CLERK_JWT_PUBLIC_KEY: z.string().optional().or(z.literal('')),
  UPSTASH_REDIS_URL: z.string().url().optional().or(z.literal('')),
  UPSTASH_REDIS_TOKEN: z.string().optional().or(z.literal('')),
  UPSTASH_REDIS_REST_URL: z.string().url().optional().or(z.literal('')),
  UPSTASH_REDIS_REST_TOKEN: z.string().optional().or(z.literal('')),
  CLOUDFLARE_R2_ACCOUNT_ID: z.string().optional().or(z.literal('')),
  CLOUDFLARE_R2_ACCESS_KEY_ID: z.string().optional().or(z.literal('')),
  CLOUDFLARE_R2_SECRET_ACCESS_KEY: z.string().optional().or(z.literal('')),
  CLOUDFLARE_R2_BUCKET_NAME: z.string().optional().or(z.literal('')),
  BUNNY_CDN_URL: z.string().optional().or(z.literal('')),
  BUNNY_STORAGE_HOSTNAME: z.string().optional().or(z.literal('')),
  BUNNY_STORAGE_ZONE: z.string().optional().or(z.literal('')),
  BUNNY_STORAGE_ACCESS_KEY: z.string().optional().or(z.literal('')),
  BUNNY_STREAM_API_KEY: z.string().optional().or(z.literal('')),
  BUNNY_STREAM_LIBRARY_ID: z.string().optional().or(z.literal('')),
  // Bunny Stream token auth key — Video Library → Security → Token Authentication Key
  BUNNY_TOKEN_AUTH_KEY: z.string().optional().or(z.literal('')),
  LIVEKIT_API_KEY: z.string().optional().or(z.literal('')),
  LIVEKIT_API_SECRET: z.string().optional().or(z.literal('')),
  LIVEKIT_WS_URL: z.string().optional().or(z.literal('')),
  LIVEKIT_WEBHOOK_SECRET: z.string().optional().or(z.literal('')),
  FIREBASE_PROJECT_ID: z.string().optional().or(z.literal('')),
  FIREBASE_PRIVATE_KEY: z.string().optional().or(z.literal('')),
  FIREBASE_CLIENT_EMAIL: z.string().email().optional().or(z.literal('')),
  RESEND_API_KEY: z.string().optional().or(z.literal('')),
  // Sender for the signup OTP email (lib/otpEmail.ts); its domain must be verified in Resend.
  OTP_EMAIL_FROM: z.string().optional().or(z.literal('')),
  TWILIO_ACCOUNT_SID: z.string().optional().or(z.literal('')),
  TWILIO_AUTH_TOKEN: z.string().optional().or(z.literal('')),
  TWILIO_PHONE_NUMBER: z.string().optional().or(z.literal('')),
  SENTRY_DSN: z.string().url().optional().or(z.literal('')),
  BETTER_STACK_SOURCE_TOKEN: z.string().optional().or(z.literal('')),
  USER_WEB_URL: z.string().url().default('http://localhost:3001'),
  ADMIN_WEB_URL: z.string().url().default('http://localhost:3000'),
  // Comma-separated extra origins for CORS — add Cloud Run user-web URL + any custom domains
  CORS_EXTRA_ORIGINS: z.string().optional().or(z.literal('')),
  JWT_ACCESS_SECRET: z.string().min(16),
  MSG91_AUTH_KEY: z.string().optional().or(z.literal('')),
  MSG91_SENDER_ID: z.string().optional().or(z.literal('')),
  MSG91_TEMPLATE_ID: z.string().optional().or(z.literal('')),
  // Test phones a non-production service may WhatsApp / SMS: comma-separated
  // E.164 (lib/messageAllowlist.ts). Unset → it messages nobody. Ignored on tbt-backend.
  STAGING_MESSAGE_ALLOWLIST: z.string().optional().or(z.literal('')),
  // WhatsApp Cloud API (via BSP)
  WABA_ACCESS_TOKEN: z.string().optional().or(z.literal('')),
  WABA_PHONE_NUMBER_ID: z.string().optional().or(z.literal('')),
  WABA_FROM_NUMBER: z.string().optional().or(z.literal('')),
  WABA_TEMPLATE_NAME: z.string().optional().or(z.literal('')),
  WABA_WEEKLY_REPORT_TEMPLATE_NAME: z.string().optional().or(z.literal('')),
  WABA_MONTHLY_REPORT_TEMPLATE_NAME: z.string().optional().or(z.literal('')),
  // Weekly course-report feature: member → admin feedback is WhatsApp'd to
  // this number (E.164 or bare 10-digit — normalized the same as member
  // phones in whatsapp.ts). Optional — if unset, feedback is still saved and
  // surfaced via admin_notifications + the 'admin' socket room, just not WhatsApp'd.
  ADMIN_WHATSAPP_NUMBER: z.string().optional().or(z.literal('')),
  WABA_TEMPLATE_LANGUAGE: z.string().default('en'),
  WABA_API_BASE_URL: z.string().url().default('https://graph.facebook.com/v21.0'),
  ANTHROPIC_API_KEY: z.string().optional().or(z.literal('')),
  // Trym 'ZRM payment → unlock course' webhook (POST /api/pub/trym/zrm-payment) — X-TBT-Secret value.
  // Unset → the webhook rejects every call (401).
  TRYM_ZRM_SECRET: z.string().optional().or(z.literal('')),
  // Trym private-integration key (scope payments/transactions.readonly) for the daily check against Trym.
  TRYM_API_KEY: z.string().optional().or(z.literal('')),
  // Admin Assistant (/api/admin-assistant); off without it. Set from Secret Manager in ci-cd.yml.
  OPENROUTER_API_KEY: z.string().optional().or(z.literal('')),
  CRON_SECRET: z.string().optional().or(z.literal('')),
  // Mentorship dashboard demo mode (lib/mentorshipDemo.ts) — overlays demo
  // values on the mentorship revenue/social/stats, navbar streak and weekly
  // activity graph endpoints for ONE member, matched by BOTH their members.id
  // and members.email. Writes nothing to the DB. Leave either unset to disable
  // (the default).
  MENTORSHIP_DEMO_MEMBER_ID: z.string().optional().or(z.literal('')),
  MENTORSHIP_DEMO_EMAIL: z.string().optional().or(z.literal('')),
  // Deep-link app associations
  //   ANDROID_APP_PACKAGE — the Flutter app's applicationId (e.g. com.tamilbusinesstribe.tbt_app)
  //   ANDROID_APP_SHA256  — comma-separated SHA-256 fingerprints of the Android signing certs
  //                         (Play App Signing cert + local release cert). Colon-separated hex.
  //                         Get via: `keytool -list -v -keystore <keystore>` → "SHA256:..."
  //   IOS_TEAM_ID         — Apple Developer Team ID (10-char string in Membership tab)
  //   IOS_BUNDLE_ID       — iOS bundle identifier (matches Runner.xcodeproj)
  ANDROID_APP_PACKAGE: z.string().optional().or(z.literal('')),
  ANDROID_APP_SHA256: z.string().optional().or(z.literal('')),
  IOS_TEAM_ID: z.string().optional().or(z.literal('')),
  IOS_BUNDLE_ID: z.string().optional().or(z.literal('')),
  RAZORPAY_KEY_ID: z.string().optional().or(z.literal('')),
  RAZORPAY_KEY_SECRET: z.string().optional().or(z.literal('')),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().or(z.literal('')),
  // Instagram Graph API — optional; all Instagram features disabled when absent
  INSTAGRAM_APP_ID: z.string().optional().or(z.literal('')),
  INSTAGRAM_APP_SECRET: z.string().optional().or(z.literal('')),
  // Must exactly match what's registered in the Meta App dashboard
  // e.g. https://tbt-backend-464464507912.asia-south1.run.app/api/user/mentorship/instagram/callback
  INSTAGRAM_REDIRECT_URI: z.string().url().optional().or(z.literal('')),
  // 'true' stops the Extra Lifeline reconciliation job from starting (jobs/lifelineReconcile.ts).
  LIFELINE_RECONCILE_DISABLED: z.string().optional().or(z.literal('')),
  // GitHub token for WhatsApp-intake → autonomous dev pipeline (creates Issues from WA messages)
  GITHUB_TOKEN: z.string().optional().or(z.literal('')),
  // @zacx BSP webhook signing secret (whsec_... format) — verifies incoming webhook payloads
  WABA_WEBHOOK_SECRET: z.string().optional().or(z.literal('')),
  // Program calendar timezone for daily activity (streak + Tier Access active days).
  // IANA name; invalid/absent → Asia/Kolkata (see lib/activityDays.ts).
  PROGRAM_TIMEZONE: z.string().optional().or(z.literal('')),
});

const _env = envSchema.safeParse(process.env);

if (!_env.success) {
  console.error('❌ Invalid environment variables:', _env.error.format());
  process.exit(1);
}

export const env = _env.data;
