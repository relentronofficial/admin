import { env } from '../config/env.js';
import { MESSAGE_BLOCKED, checkRecipient } from './messageAllowlist.js';
import { phoneDigitsForMessaging } from './phoneNumber.js';

// ── Low-balance side-channel ────────────────────────────────────────────────
//
// The BSP returns HTTP 402 with body `{ code: 'INSUFFICIENT_BALANCE', ... }`
// once the @zacx wallet is empty. Every OTP send after that fails silently
// as far as the user is concerned — the mobile client just shows "Failed to
// send OTP" without any signal to the operator that the account is out of
// funds. This module raises an admin-side alert the first time it sees a
// low-balance rejection so the ops team finds out from a red banner in
// their console instead of from a wave of customer complaints.
//
// The alert path is decoupled from the caller — `sendOtpWhatsapp` /
// `sendWhatsappMessage` stay pure boolean-returning functions. Server boot
// wires a handler via [registerLowBalanceHandler] that writes to
// `admin_notifications` and emits a socket event; when no handler is
// registered (unit tests, dev boot without full plugin stack) the detection
// is a no-op.

/// Fires when the BSP explicitly reports insufficient balance. Called at
/// most once per [_lowBalanceCooldown] window to avoid flooding the admin
/// panel with duplicate banners during a burst of failed sends.
export type LowBalanceHandler = (details: {
  status: number;
  body: string;
  at: Date;
}) => void | Promise<void>;

let _lowBalanceHandler: LowBalanceHandler | null = null;
let _lastLowBalanceAlert = 0;
const _lowBalanceCooldown = 60 * 60 * 1000; // 1 hour

export function registerLowBalanceHandler(handler: LowBalanceHandler): void {
  _lowBalanceHandler = handler;
}

/// Inspect a BSP response and, if it indicates the wallet is empty,
/// dispatch the low-balance alert (subject to the once-per-hour cooldown).
/// Returns true when the response WAS a low-balance signal, so the caller
/// can log it explicitly.
function detectAndAlertLowBalance(status: number, body: string): boolean {
  // BSPs vary in how they signal this. Cover the common shapes:
  //   * HTTP 402 (RFC "Payment Required")
  //   * Any status with body containing "INSUFFICIENT_BALANCE" (the @zacx
  //     shape observed 2026-07-16)
  //   * "insufficient balance" case-insensitive (safety net for BSPs that
  //     use a different code but the same wording)
  //   * HTTP 403 with "Subscription is expired" — @zacx returns this when the
  //     monthly/annual plan lapses (observed 2026-11-02). Different root cause
  //     from low balance but requires the same operator action (top up / renew).
  const isLowBalance =
    status === 402 ||
    body.includes('INSUFFICIENT_BALANCE') ||
    /insufficient\s+balance/i.test(body) ||
    (status === 403 && /subscription.*expired/i.test(body));
  if (!isLowBalance) return false;

  const now = Date.now();
  if (now - _lastLowBalanceAlert < _lowBalanceCooldown) return true;
  _lastLowBalanceAlert = now;

  const handler = _lowBalanceHandler;
  if (handler) {
    // Fire-and-forget — the caller is on the OTP hot path and shouldn't
    // wait on the admin-notif write. Errors are swallowed so a broken
    // handler can't fault the OTP call.
    Promise.resolve(handler({ status, body, at: new Date() })).catch((err) => {
      console.warn('[WhatsApp] low-balance handler threw:', err);
    });
  }
  return true;
}

// International numbers keep their own country code (phoneDigitsForMessaging);
// a bare 10-digit number is a legacy Indian mobile.
function normalizePhone(phone: string): string {
  return phoneDigitsForMessaging(phone);
}

export async function sendOtpWhatsapp(phone: string, otp: string): Promise<boolean> {
  if (!checkRecipient(phone).allowed) return false;
  if (!env.WABA_ACCESS_TOKEN || !env.WABA_FROM_NUMBER || !env.WABA_TEMPLATE_NAME) {
    console.warn('[WhatsApp] credentials not configured — skipping');
    return false;
  }

  const to = normalizePhone(phone);
  const url = `${env.WABA_API_BASE_URL}/message/send`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${env.WABA_ACCESS_TOKEN}`,
      },
      body: JSON.stringify({
        wabaNumber: env.WABA_FROM_NUMBER,
        recipient: { phoneNumber: to },
        type: 'template',
        template: {
          name: env.WABA_TEMPLATE_NAME,
          language: env.WABA_TEMPLATE_LANGUAGE,
          body: [otp],
        },
      }),
    });

    const body = await res.text().catch(() => '');

    if (!res.ok) {
      console.error('[WhatsApp] send failed', res.status, body);
      detectAndAlertLowBalance(res.status, body);
      return false;
    }

    try {
      const json = JSON.parse(body);
      // Success: { "status": "success", "data": { "messageId": "..." } }
      if (json?.status !== 'success' || !json?.data?.messageId) {
        console.error('[WhatsApp] unexpected response', body);
        detectAndAlertLowBalance(res.status, body);
        return false;
      }
    } catch {
      console.error('[WhatsApp] non-JSON response', body);
      return false;
    }

    return true;
  } catch (err: any) {
    console.error('[WhatsApp] network error', err.message);
    return false;
  }
}

/// Diagnostic variant of [sendOtpWhatsapp]. Same wire call, but
/// returns the full request/response envelope instead of collapsing
/// to a boolean. Used by the admin `/whatsapp-diagnostic` endpoint
/// so failures can be diagnosed without SSHing into a Cloud Run
/// instance to read logs.
///
/// Sensitive data (the bearer token) is NEVER included in the
/// returned envelope — only the config that identifies which
/// credentials failed.
export interface WhatsappDiagnostic {
  configured: {
    hasAccessToken: boolean;
    accessTokenTail: string | null;     // last 4 chars only
    fromNumber: string | null;
    templateName: string | null;
    templateLanguage: string;
    apiBaseUrl: string;
  };
  request: {
    url: string;
    normalizedPhone: string;
    otpDigits: number;
  };
  response: {
    ok: boolean;
    status: number | null;
    body: string;                        // truncated to 2000 chars
    error?: string;
  };
  interpreted: 'success' | 'bsp_rejected' | 'bad_credentials' | 'network_error' | 'not_configured' | 'blocked';
}

export async function sendOtpWhatsappDiagnostic(
  phone: string,
  otp: string,
): Promise<WhatsappDiagnostic> {
  const accessToken = env.WABA_ACCESS_TOKEN;
  const fromNumber = env.WABA_FROM_NUMBER;
  const templateName = env.WABA_TEMPLATE_NAME;
  const templateLanguage = env.WABA_TEMPLATE_LANGUAGE;
  const apiBaseUrl = env.WABA_API_BASE_URL;

  const configured = {
    hasAccessToken: !!accessToken,
    accessTokenTail: accessToken
      ? accessToken.slice(Math.max(0, accessToken.length - 4))
      : null,
    fromNumber: fromNumber || null,
    templateName: templateName || null,
    templateLanguage: templateLanguage,
    apiBaseUrl: apiBaseUrl,
  };

  const to = normalizePhone(phone);
  const url = `${apiBaseUrl}/message/send`;
  const request = { url, normalizedPhone: to, otpDigits: otp.length };

  if (!accessToken || !fromNumber || !templateName) {
    return {
      configured,
      request,
      response: {
        ok: false,
        status: null,
        body: '',
        error: 'One or more WABA_* env vars are unset',
      },
      interpreted: 'not_configured',
    };
  }

  if (!checkRecipient(phone).allowed) {
    return {
      configured,
      request,
      response: { ok: false, status: null, body: '', error: MESSAGE_BLOCKED },
      interpreted: 'blocked',
    };
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        wabaNumber: fromNumber,
        recipient: { phoneNumber: to },
        type: 'template',
        template: {
          name: templateName,
          language: templateLanguage,
          body: [otp],
        },
      }),
    });
    const rawBody = await res.text().catch(() => '');
    const body = rawBody.length > 2000 ? `${rawBody.slice(0, 2000)}…[truncated]` : rawBody;
    const response = { ok: res.ok, status: res.status, body };

    if (!res.ok) {
      const isAuth = res.status === 401 || res.status === 403;
      return {
        configured,
        request,
        response,
        interpreted: isAuth ? 'bad_credentials' : 'bsp_rejected',
      };
    }

    try {
      const json = JSON.parse(rawBody);
      if (json?.status === 'success' && json?.data?.messageId) {
        return { configured, request, response, interpreted: 'success' };
      }
      return { configured, request, response, interpreted: 'bsp_rejected' };
    } catch {
      return { configured, request, response, interpreted: 'bsp_rejected' };
    }
  } catch (err: any) {
    return {
      configured,
      request,
      response: {
        ok: false,
        status: null,
        body: '',
        error: err.message ?? String(err),
      },
      interpreted: 'network_error',
    };
  }
}

/**
 * Send a batch report as a plain-text WhatsApp message.
 * Works inside the 24-hour customer-service window (member has recently
 * messaged the business number). Used as the fallback when no approved
 * template is configured.
 */
export async function sendWhatsappMessage(
  phone: string,
  message: string,
): Promise<boolean> {
  if (!checkRecipient(phone).allowed) return false;
  if (!env.WABA_ACCESS_TOKEN || !env.WABA_FROM_NUMBER) return false;
  const to = normalizePhone(phone);
  try {
    const res = await fetch(`${env.WABA_API_BASE_URL}/message/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.WABA_ACCESS_TOKEN}` },
      body: JSON.stringify({
        wabaNumber: env.WABA_FROM_NUMBER,
        recipient: { phoneNumber: to },
        type: 'text',
        text: message,
      }),
    });
    const rawBody = await res.text().catch(() => '');
    if (!res.ok) {
      console.error('[WhatsApp] sendWhatsappMessage failed', res.status, rawBody, { to });
      detectAndAlertLowBalance(res.status, rawBody);
      return false;
    }
    // @zacx can return HTTP 200 with { "status": "failed" } — check body like sendOtpWhatsapp does.
    try {
      const json = JSON.parse(rawBody);
      if (json?.status !== 'success' || !json?.data?.messageId) {
        console.error('[WhatsApp] sendWhatsappMessage: provider rejected (HTTP 200, non-success body)', res.status, rawBody, { to });
        detectAndAlertLowBalance(res.status, rawBody);
        return false;
      }
    } catch {
      console.error('[WhatsApp] sendWhatsappMessage: non-JSON 200 response', rawBody, { to });
      return false;
    }
    return true;
  } catch (err: any) {
    console.error('[WhatsApp] sendWhatsappMessage network error', err.message);
    return false;
  }
}

/**
 * Send a batch report using an approved WhatsApp template with 7
 * variables: firstName, periodLabel, completed, pending, completionRate,
 * streakDisplay, encouragement — matching batch_weekly_report /
 * batch_monthly_report template bodies.
 */
export async function sendWhatsappTemplateMessage(
  phone: string,
  variables: string[],
  templateName: string,
): Promise<boolean> {
  if (!checkRecipient(phone).allowed) return false;
  if (!env.WABA_ACCESS_TOKEN || !env.WABA_FROM_NUMBER) return false;
  const to = normalizePhone(phone);
  try {
    const res = await fetch(`${env.WABA_API_BASE_URL}/message/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.WABA_ACCESS_TOKEN}` },
      body: JSON.stringify({
        wabaNumber: env.WABA_FROM_NUMBER,
        recipient: { phoneNumber: to },
        type: 'template',
        template: { name: templateName, language: env.WABA_TEMPLATE_LANGUAGE, body: variables },
      }),
    });
    const rawBody = await res.text().catch(() => '');
    if (!res.ok) {
      console.error('[WhatsApp] sendWhatsappTemplateMessage failed', res.status, rawBody, { templateName, to });
      detectAndAlertLowBalance(res.status, rawBody);
      return false;
    }
    // @zacx can return HTTP 200 with { "status": "failed" } — check body like sendOtpWhatsapp does.
    try {
      const json = JSON.parse(rawBody);
      if (json?.status !== 'success' || !json?.data?.messageId) {
        console.error('[WhatsApp] sendWhatsappTemplateMessage: provider rejected (HTTP 200, non-success body)', res.status, rawBody, { templateName, to });
        detectAndAlertLowBalance(res.status, rawBody);
        return false;
      }
    } catch {
      console.error('[WhatsApp] sendWhatsappTemplateMessage: non-JSON 200 response', rawBody, { templateName, to });
      return false;
    }
    return true;
  } catch (err: any) {
    console.error('[WhatsApp] sendWhatsappTemplateMessage network error', err.message);
    return false;
  }
}

// ── Templates made by TBT (WhatsApp copies of group scheduled messages) ──────
// zacx: POST /templates creates one (it starts PENDING); GET /templates?search=
// reads its review status (no webhook). Only APPROVED templates can be sent.

type ZacxResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function zacx<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ZacxResult<T>> {
  if (!env.WABA_ACCESS_TOKEN || !env.WABA_FROM_NUMBER) return { ok: false, error: 'WhatsApp is not configured.' };
  try {
    const res = await fetch(`${env.WABA_API_BASE_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.WABA_ACCESS_TOKEN}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw = await res.text().catch(() => '');
    let json: any = null;
    try { json = JSON.parse(raw); } catch { /* reported below */ }
    if (!res.ok || json?.status !== 'success') {
      detectAndAlertLowBalance(res.status, raw);
      const message = typeof json?.message === 'string' ? json.message : raw.slice(0, 300) || `HTTP ${res.status}`;
      return { ok: false, error: message };
    }
    return { ok: true, data: json.data as T };
  } catch (err: any) {
    return { ok: false, error: `Network error: ${err?.message ?? err}` };
  }
}

/**
 * The account's number as zacx's template endpoints want it: digits with the
 * country code (919876543210). Message sends also take it without one (as
 * WABA_FROM_NUMBER is set), but templates answer "WABA number not found".
 */
const templateWabaNumber = () => normalizePhone(env.WABA_FROM_NUMBER ?? '');

/** Submits a UTILITY template whose body has one variable, {{1}}. */
export async function createWhatsappTemplate(
  name: string,
  bodyText: string,
  sample: string,
): Promise<ZacxResult<{ templateStatus: string }>> {
  return zacx('POST', '/templates', {
    wabaNumber: templateWabaNumber(),
    name,
    language: env.WABA_TEMPLATE_LANGUAGE,
    category: 'UTILITY',
    allowCategoryChange: true,
    components: [{ type: 'BODY', text: bodyText, example: { body_text: [[sample]] } }],
  });
}

/** The review status of a template by exact name, or null when zacx has none. */
export async function findWhatsappTemplate(
  name: string,
): Promise<ZacxResult<{ status: string; reason: string | null; category: string | null } | null>> {
  const q = new URLSearchParams({ wabaNumber: templateWabaNumber(), search: name, limit: '100' });
  const r = await zacx<any>('GET', `/templates?${q}`);
  if (!r.ok) return r;
  const list: any[] = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.items) ? r.data.items : Array.isArray(r.data?.templates) ? r.data.templates : [];
  const t = list.find((x) => x?.name === name);
  if (!t) return { ok: true, data: null };
  const reason = typeof t.rejected_reason === 'string' && t.rejected_reason !== 'NONE' ? t.rejected_reason : null;
  const category = typeof t.category === 'string' ? t.category.toUpperCase() : null;
  return { ok: true, data: { status: String(t.status ?? 'PENDING').toUpperCase(), reason, category } };
}

/** What WhatsApp reports for a sent message: queued | sent | delivered | read | failed. */
export async function getWhatsappMessageStatus(messageId: string): Promise<ZacxResult<{ status: string }>> {
  const r = await zacx<{ status?: string }>('GET', `/message/status?${new URLSearchParams({ messageId })}`);
  if (!r.ok) return r;
  return { ok: true, data: { status: String(r.data?.status ?? '').toLowerCase() } };
}

/** Sends a template and returns WhatsApp's message id, or why it failed. */
export async function sendWhatsappTemplateDetailed(
  phone: string,
  variables: string[],
  templateName: string,
): Promise<ZacxResult<{ messageId: string }>> {
  if (!checkRecipient(phone).allowed) return { ok: false, error: MESSAGE_BLOCKED };
  const r = await zacx<{ messageId?: string }>('POST', '/message/send', {
    wabaNumber: env.WABA_FROM_NUMBER,
    recipient: { phoneNumber: normalizePhone(phone) },
    type: 'template',
    template: { name: templateName, language: env.WABA_TEMPLATE_LANGUAGE, body: variables },
  });
  if (!r.ok) return r;
  if (!r.data?.messageId) return { ok: false, error: 'WhatsApp did not return a message id.' };
  return { ok: true, data: { messageId: r.data.messageId } };
}
