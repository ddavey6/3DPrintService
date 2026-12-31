import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_NOTIFICATION_TEMPLATES,
  formatCad,
  renderNotificationTemplate,
  type BusinessSettings,
  type NotificationEventType,
} from '@cv3dp/core';
import type { Env } from '../types.ts';
import {
  isValidVapidConfig,
  sendWebPushNotification,
  type WebPushVapidConfig,
} from './web-push.ts';

export const BREVO_FREE_DAILY_LIMIT = 300;
export const BREVO_DAILY_SOFT_CAP = 285;

export interface NotificationProviderStatus {
  brevoConfigured: boolean;
  brevoSenderEmail: string;
  adminNotificationEmailConfigured: boolean;
  ntfyConfigured: boolean;
  ntfyServerUrl: string;
  webPushConfigured: boolean;
  webPushPublicKey: string;
  webPushDeviceCount: number;
  brevoSentToday: number;
  brevoDailyLimit: number;
  brevoSoftCap: number;
}

export function getWebPushVapidConfig(env: Env): WebPushVapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject =
    env.VAPID_SUBJECT?.trim() ||
    (env.PUBLIC_BASE_URL?.trim().startsWith('https://') ? env.PUBLIC_BASE_URL.trim() : '') ||
    'mailto:admin@comoxvalley3d.local';
  const candidate = { publicKey, privateKey, subject };
  return isValidVapidConfig(candidate) ? candidate : null;
}

export async function getBrevoSentTodayCount(db: D1Database): Promise<number> {
  const dayStartIso = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const row = await db
    .prepare(
      `SELECT COUNT(*) as cnt
       FROM notification_logs
       WHERE channel = 'email_brevo' AND status = 'sent' AND created_at >= ?1`,
    )
    .bind(dayStartIso)
    .first<{ cnt: number }>();
  return Number(row?.cnt ?? 0);
}

export async function getNotificationProviderStatus(
  env: Env,
  db: D1Database,
): Promise<NotificationProviderStatus> {
  const brevoSenderEmail = env.BREVO_SENDER_EMAIL?.trim() ?? '';
  const brevoConfigured = Boolean(env.BREVO_API_KEY?.trim() && brevoSenderEmail);
  const ntfyServerUrl = (env.NTFY_SERVER_URL?.trim() || 'https://ntfy.sh').replace(/\/+$/, '');
  const ntfyConfigured = Boolean(env.NTFY_TOPIC?.trim());
  const vapid = getWebPushVapidConfig(env);
  const [brevoSentToday, subCountRow] = await Promise.all([
    getBrevoSentTodayCount(db),
    db
      .prepare('SELECT COUNT(*) as cnt FROM admin_push_subscriptions WHERE is_active = 1')
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
  ]);
  return {
    brevoConfigured,
    brevoSenderEmail,
    adminNotificationEmailConfigured: Boolean(env.ADMIN_NOTIFICATION_EMAIL?.trim()),
    ntfyConfigured,
    ntfyServerUrl,
    webPushConfigured: Boolean(vapid),
    webPushPublicKey: vapid ? vapid.publicKey : '',
    webPushDeviceCount: Number(subCountRow?.cnt ?? 0),
    brevoSentToday,
    brevoDailyLimit: BREVO_FREE_DAILY_LIMIT,
    brevoSoftCap: BREVO_DAILY_SOFT_CAP,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function textToSimpleHtml(text: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => {
      const escaped = escapeHtml(p.trim())
        .replace(
          /(https?:\/\/[^\s<]+)/g,
          '<a href="$1" style="color:#0d8a82;text-decoration:underline">$1</a>',
        )
        .replace(/\n/g, '<br/>');
      return `<p style="margin:0 0 12px;line-height:1.55;color:#0f2438">${escaped}</p>`;
    })
    .join('');
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f7fafc;border-radius:16px"><div style="background:#ffffff;padding:24px;border-radius:14px;border:1px solid #e2e8f0">${paragraphs}</div><p style="font-size:12px;color:#6b8094;margin:14px 0 0;text-align:center">Comox Valley 3D Printing · Courtenay, BC · Local Pickup Only</p></div>`;
}

export async function sendBrevoEmail(params: {
  apiKey: string;
  senderEmail: string;
  senderName: string;
  replyToEmail?: string;
  toEmail: string;
  toName?: string;
  subject: string;
  textBody: string;
  htmlBody?: string;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': params.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: params.senderEmail, name: params.senderName },
        to: [{ email: params.toEmail, ...(params.toName ? { name: params.toName } : {}) }],
        ...(params.replyToEmail ? { replyTo: { email: params.replyToEmail } } : {}),
        subject: params.subject,
        textContent: params.textBody,
        htmlContent: params.htmlBody ?? textToSimpleHtml(params.textBody),
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Brevo HTTP ${res.status}: ${errText.slice(0, 180)}`.trim(),
      };
    }

    const data = (await res.json().catch(() => ({}))) as { messageId?: string };
    return { ok: true, messageId: data.messageId ?? '' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 200) : 'Brevo fetch failed.',
    };
  }
}

export async function sendNtfyPush(params: {
  serverUrl: string;
  topic: string;
  authToken?: string;
  title: string;
  message: string;
  priority?: 'low' | 'default' | 'high' | 'urgent';
  tags?: string[];
  clickUrl?: string;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  try {
    const cleanServer = (params.serverUrl || 'https://ntfy.sh').replace(/\/+$/, '');
    const safeTitle = params.title
      .replace(/[—–]/g, '-')
      .replace(/[^\x20-\x7E]/g, '')
      .trim()
      .slice(0, 120) || 'CV3DP Notification';
    const headers: Record<string, string> = {
      'Content-Type': 'text/plain; charset=utf-8',
      Title: safeTitle,
      Priority: params.priority ?? 'default',
    };
    if (params.tags?.length) {
      headers.Tags = params.tags.join(',');
    }
    if (params.clickUrl && /^https?:\/\//.test(params.clickUrl)) {
      headers.Click = params.clickUrl;
    }
    if (params.authToken?.trim()) {
      headers.Authorization = `Bearer ${params.authToken.trim()}`;
    }

    const res = await fetch(`${cleanServer}/${encodeURIComponent(params.topic.trim())}`, {
      method: 'POST',
      headers,
      body: params.message.slice(0, 2000),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        error: `ntfy HTTP ${res.status}: ${errText.slice(0, 180)}`.trim(),
      };
    }

    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return { ok: true, messageId: data.id ?? '' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message.slice(0, 200) : 'ntfy push failed.',
    };
  }
}

async function logNotification(
  db: D1Database,
  row: {
    quoteId?: number | null;
    channel: 'email_brevo' | 'push_ntfy';
    recipientRole: 'customer' | 'admin';
    recipientTarget: string;
    eventType: NotificationEventType;
    dedupeKey: string;
    subject: string;
    bodyPreview: string;
    status: 'sent' | 'skipped_unconfigured' | 'skipped_disabled' | 'skipped_deduped' | 'failed';
    providerMessageId?: string;
    errorMessage?: string;
  },
): Promise<{ status: string; logId: number }> {
  const res = await db
    .prepare(
      `INSERT INTO notification_logs (
         quote_id, channel, recipient_role, recipient_target, event_type,
         dedupe_key, subject, body_preview, status, provider_message_id,
         error_message, created_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    )
    .bind(
      row.quoteId ?? null,
      row.channel,
      row.recipientRole,
      row.recipientTarget.slice(0, 200),
      row.eventType,
      row.dedupeKey.slice(0, 200),
      row.subject.slice(0, 200),
      row.bodyPreview.slice(0, 400),
      row.status,
      (row.providerMessageId ?? '').slice(0, 160),
      (row.errorMessage ?? '').slice(0, 300),
      new Date().toISOString(),
    )
    .run();
  return { status: row.status, logId: Number(res.meta.last_row_id) };
}

async function isDeduped(
  db: D1Database,
  dedupeKey: string,
  cooldownMinutes: number,
): Promise<boolean> {
  if (!dedupeKey || cooldownMinutes <= 0) return false;
  const cutoffIso = new Date(Date.now() - cooldownMinutes * 60 * 1000).toISOString();
  const row = await db
    .prepare(
      `SELECT id FROM notification_logs
       WHERE dedupe_key = ?1 AND status = 'sent' AND created_at >= ?2
       LIMIT 1`,
    )
    .bind(dedupeKey, cutoffIso)
    .first<{ id: number }>();
  return Boolean(row);
}

export async function dispatchNotification(
  env: Env,
  params: {
    quoteId?: number | null;
    channel: 'email_brevo' | 'push_ntfy';
    recipientRole: 'customer' | 'admin';
    recipientTarget: string;
    recipientName?: string;
    replyToEmail?: string;
    senderName: string;
    eventType: NotificationEventType;
    subject: string;
    body: string;
    enabled: boolean;
    dedupeKey?: string;
    cooldownMinutes?: number;
    force?: boolean;
    priority?: 'low' | 'default' | 'high' | 'urgent';
    tags?: string[];
    clickUrl?: string;
  },
): Promise<{ status: string; logId: number; error?: string }> {
  const dedupeKey = params.dedupeKey ?? '';
  const preview = params.body.replace(/\s+/g, ' ').trim().slice(0, 300);

  if (!params.enabled) {
    return logNotification(env.DB, {
      quoteId: params.quoteId,
      channel: params.channel,
      recipientRole: params.recipientRole,
      recipientTarget: params.recipientTarget,
      eventType: params.eventType,
      dedupeKey,
      subject: params.subject,
      bodyPreview: preview,
      status: 'skipped_disabled',
      errorMessage: 'Disabled in Admin Notification Settings.',
    });
  }

  if (!params.force && dedupeKey && (params.cooldownMinutes ?? 0) > 0) {
    const dup = await isDeduped(env.DB, dedupeKey, params.cooldownMinutes!);
    if (dup) {
      return logNotification(env.DB, {
        quoteId: params.quoteId,
        channel: params.channel,
        recipientRole: params.recipientRole,
        recipientTarget: params.recipientTarget,
        eventType: params.eventType,
        dedupeKey,
        subject: params.subject,
        bodyPreview: preview,
        status: 'skipped_deduped',
        errorMessage: 'Suppressed by deduplication cooldown.',
      });
    }
  }

  if (params.channel === 'email_brevo') {
    const apiKey = env.BREVO_API_KEY?.trim() ?? '';
    const senderEmail = env.BREVO_SENDER_EMAIL?.trim() ?? '';
    if (!apiKey || !senderEmail || !params.recipientTarget.trim()) {
      return logNotification(env.DB, {
        quoteId: params.quoteId,
        channel: 'email_brevo',
        recipientRole: params.recipientRole,
        recipientTarget: params.recipientTarget,
        eventType: params.eventType,
        dedupeKey,
        subject: params.subject,
        bodyPreview: preview,
        status: 'skipped_unconfigured',
        errorMessage: 'BREVO_API_KEY or BREVO_SENDER_EMAIL not configured.',
      });
    }

    const sentToday = await getBrevoSentTodayCount(env.DB);
    if (sentToday >= BREVO_DAILY_SOFT_CAP) {
      const msg = `Brevo free-tier daily safety cap reached (${sentToday}/${BREVO_DAILY_SOFT_CAP}).`;
      const logged = await logNotification(env.DB, {
        quoteId: params.quoteId,
        channel: 'email_brevo',
        recipientRole: params.recipientRole,
        recipientTarget: params.recipientTarget,
        eventType: params.eventType,
        dedupeKey,
        subject: params.subject,
        bodyPreview: preview,
        status: 'failed',
        errorMessage: msg,
      });
      return { ...logged, error: msg };
    }

    const res = await sendBrevoEmail({
      apiKey,
      senderEmail,
      senderName: env.BREVO_SENDER_NAME?.trim() || params.senderName,
      replyToEmail: params.replyToEmail,
      toEmail: params.recipientTarget.trim(),
      toName: params.recipientName,
      subject: params.subject,
      textBody: params.body,
    });
    const logged = await logNotification(env.DB, {
      quoteId: params.quoteId,
      channel: 'email_brevo',
      recipientRole: params.recipientRole,
      recipientTarget: params.recipientTarget,
      eventType: params.eventType,
      dedupeKey,
      subject: params.subject,
      bodyPreview: preview,
      status: res.ok ? 'sent' : 'failed',
      providerMessageId: res.messageId,
      errorMessage: res.error,
    });
    return { ...logged, error: res.error };
  }

  // Native Web Push (VAPID) + optional ntfy fallback
  const vapid = getWebPushVapidConfig(env);
  if (vapid) {
    const subsRes = await env.DB.prepare(
      `SELECT id, endpoint, p256dh, auth
       FROM admin_push_subscriptions
       WHERE is_active = 1
       ORDER BY id ASC`,
    )
      .all<{ id: number; endpoint: string; p256dh: string; auth: string }>()
      .catch(() => ({ results: [] as Array<{ id: number; endpoint: string; p256dh: string; auth: string }> }));
    const subs = subsRes.results ?? [];

    if (subs.length > 0) {
      const nowIso = new Date().toISOString();
      const urgency =
        params.priority === 'urgent' || params.priority === 'high'
          ? 'high'
          : params.priority === 'low'
            ? 'low'
            : 'normal';

      const sendResults = await Promise.all(
        subs.map(async (sub) => {
          const r = await sendWebPushNotification({
            subscription: { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
            payload: {
              title: params.subject,
              body: params.body.slice(0, 300),
              url: params.clickUrl || '/admin/quotes',
              tag: dedupeKey || params.eventType,
              icon: '/icon-192.png',
            },
            vapid,
            urgency,
          });
          if (r.ok) {
            await env.DB.prepare(
              `UPDATE admin_push_subscriptions
               SET last_success_at = ?1, last_error = '', updated_at = ?1
               WHERE id = ?2`,
            )
              .bind(nowIso, sub.id)
              .run();
          } else if (r.gone) {
            await env.DB.prepare(
              `UPDATE admin_push_subscriptions
               SET is_active = 0, last_error = ?1, updated_at = ?2
               WHERE id = ?3`,
            )
              .bind(r.error ?? 'Subscription expired (HTTP 410)', nowIso, sub.id)
              .run();
          } else {
            await env.DB.prepare(
              `UPDATE admin_push_subscriptions
               SET last_error = ?1, updated_at = ?2
               WHERE id = ?3`,
            )
              .bind(r.error ?? 'Web Push delivery failed', nowIso, sub.id)
              .run();
          }
          return r;
        }),
      );

      const sentCount = sendResults.filter((r) => r.ok).length;
      const firstErr = sendResults.find((r) => !r.ok)?.error;
      const logged = await logNotification(env.DB, {
        quoteId: params.quoteId,
        channel: 'push_ntfy',
        recipientRole: params.recipientRole,
        recipientTarget: `web_push (${sentCount}/${subs.length} device${subs.length === 1 ? '' : 's'})`,
        eventType: params.eventType,
        dedupeKey,
        subject: params.subject,
        bodyPreview: preview,
        status: sentCount > 0 ? 'sent' : 'failed',
        providerMessageId: `webpush:${sentCount}/${subs.length}`,
        errorMessage: sentCount > 0 ? '' : firstErr ?? 'Web Push delivery failed.',
      });
      return { ...logged, error: sentCount > 0 ? undefined : firstErr };
    }
  }

  // Fallback to ntfy if configured
  const topic = env.NTFY_TOPIC?.trim() ?? '';
  if (!topic) {
    return logNotification(env.DB, {
      quoteId: params.quoteId,
      channel: 'push_ntfy',
      recipientRole: params.recipientRole,
      recipientTarget: vapid ? 'web_push_no_devices' : 'push_unconfigured',
      eventType: params.eventType,
      dedupeKey,
      subject: params.subject,
      bodyPreview: preview,
      status: 'skipped_unconfigured',
      errorMessage: vapid
        ? 'No devices subscribed to Web Push yet. Open Admin -> Notifications on your iPhone or browser to enable.'
        : 'Web Push VAPID keys or NTFY_TOPIC secret not configured.',
    });
  }

  const serverUrl = (env.NTFY_SERVER_URL?.trim() || 'https://ntfy.sh').replace(/\/+$/, '');
  const res = await sendNtfyPush({
    serverUrl,
    topic,
    authToken: env.NTFY_AUTH_TOKEN,
    title: params.subject,
    message: params.body,
    priority: params.priority,
    tags: params.tags,
    clickUrl: params.clickUrl,
  });
  const logged = await logNotification(env.DB, {
    quoteId: params.quoteId,
    channel: 'push_ntfy',
    recipientRole: params.recipientRole,
    recipientTarget: `ntfy:${topic.slice(0, 6)}***`,
    eventType: params.eventType,
    dedupeKey,
    subject: params.subject,
    bodyPreview: preview,
    status: res.ok ? 'sent' : 'failed',
    providerMessageId: res.messageId,
    errorMessage: res.error,
  });
  return { ...logged, error: res.error };
}

function buildPublicUrl(env: Env, path: string): string {
  const base = (env.PUBLIC_BASE_URL?.trim() || 'http://127.0.0.1:8787').replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function notifyCustomerOrderEvent(
  env: Env,
  settings: BusinessSettings,
  params: {
    quoteId: number;
    quoteNumber: string;
    customerName: string;
    customerEmail: string;
    eventType:
      | 'quote_requested'
      | 'quote_ready'
      | 'deposit_confirmed'
      | 'filament_ordered'
      | 'order_delayed'
      | 'ready_for_pickup'
      | 'pickup_reminder'
      | 'uncollected_reminder'
      | 'order_completed';
    totalCents?: number | null;
    depositCents?: number | null;
    balanceCents?: number | null;
    trackingPath?: string | null;
    pickupAddress?: string | null;
    pickupDeadline?: string | null;
    filamentEta?: string | null;
    customNote?: string;
    force?: boolean;
  },
): Promise<{ status: string; logId: number; error?: string }> {
  const notifCfg = settings.notifications ?? DEFAULT_NOTIFICATION_SETTINGS;
  const templateEventType =
    params.eventType === 'uncollected_reminder' ? 'pickup_reminder' : params.eventType;
  const tmpl =
    notifCfg.templates.find((t) => t.eventType === templateEventType) ??
    DEFAULT_NOTIFICATION_TEMPLATES.find((t) => t.eventType === templateEventType)!;

  // Strict privacy guard: NEVER include pickup address except on pickup-stage emails
  const allowPickupAddr =
    params.eventType === 'ready_for_pickup' ||
    params.eventType === 'pickup_reminder' ||
    params.eventType === 'uncollected_reminder';

  const vars: Record<string, string> = {
    BUSINESS_NAME: settings.businessName,
    CUSTOMER_NAME: params.customerName,
    QUOTE_NUMBER: params.quoteNumber,
    TOTAL: params.totalCents != null ? formatCad(params.totalCents) : '',
    DEPOSIT: params.depositCents != null ? formatCad(params.depositCents) : '',
    BALANCE: params.balanceCents != null ? formatCad(params.balanceCents) : '$0.00',
    TRACKING_URL: params.trackingPath ? buildPublicUrl(env, params.trackingPath) : '',
    PICKUP_ADDRESS: allowPickupAddr ? (params.pickupAddress ?? settings.privatePickupAddress) : '',
    PICKUP_DEADLINE: params.pickupDeadline
      ? new Date(params.pickupDeadline).toLocaleDateString('en-CA')
      : `${settings.pickupDeadlineDays} days from ready date`,
    FILAMENT_ETA: params.filamentEta?.trim() || 'To be confirmed by supplier',
    CUSTOM_NOTE: params.customNote?.trim() || '',
  };

  const subject = renderNotificationTemplate(tmpl.subject, vars).trim();
  const body = renderNotificationTemplate(tmpl.body, vars).replace(/\n{3,}/g, '\n\n').trim();
  const dedupeKey = `customer:${params.eventType}:${params.quoteNumber}`;

  return dispatchNotification(env, {
    quoteId: params.quoteId,
    channel: 'email_brevo',
    recipientRole: 'customer',
    recipientTarget: params.customerEmail,
    recipientName: params.customerName,
    replyToEmail: settings.contactEmail,
    senderName: settings.businessName,
    eventType: params.eventType,
    subject,
    body,
    enabled: notifCfg.customerEmailEnabled,
    dedupeKey,
    cooldownMinutes: params.eventType === 'pickup_reminder' || params.eventType === 'uncollected_reminder' ? 60 * 12 : 60,
    force: params.force,
  });
}

export async function notifyAdminEvent(
  env: Env,
  settings: BusinessSettings,
  params: {
    quoteId?: number | null;
    quoteNumber?: string;
    eventType: NotificationEventType;
    title: string;
    message: string;
    priority?: 'low' | 'default' | 'high' | 'urgent';
    tags?: string[];
    adminPath?: string;
    dedupeKey?: string;
    cooldownMinutes?: number;
    force?: boolean;
  },
): Promise<{ email: { status: string; logId: number }; push: { status: string; logId: number } }> {
  const notifCfg = settings.notifications ?? DEFAULT_NOTIFICATION_SETTINGS;
  const adminEmailTarget = env.ADMIN_NOTIFICATION_EMAIL?.trim() || settings.contactEmail;
  const clickUrl = params.adminPath ? buildPublicUrl(env, params.adminPath) : undefined;
  const bodyWithLink = clickUrl ? `${params.message}\n\nOpen: ${clickUrl}` : params.message;
  const baseKey = params.dedupeKey || `admin:${params.eventType}:${params.quoteNumber ?? 'global'}`;

  const [email, push] = await Promise.all([
    dispatchNotification(env, {
      quoteId: params.quoteId,
      channel: 'email_brevo',
      recipientRole: 'admin',
      recipientTarget: adminEmailTarget,
      replyToEmail: settings.contactEmail,
      senderName: settings.businessName,
      eventType: params.eventType,
      subject: params.title,
      body: bodyWithLink,
      enabled: notifCfg.adminEmailEnabled,
      dedupeKey: `email:${baseKey}`,
      cooldownMinutes: params.cooldownMinutes ?? 15,
      force: params.force,
    }),
    dispatchNotification(env, {
      quoteId: params.quoteId,
      channel: 'push_ntfy',
      recipientRole: 'admin',
      recipientTarget: 'owner_phone',
      senderName: settings.businessName,
      eventType: params.eventType,
      subject: params.title,
      body: params.message,
      enabled: notifCfg.adminPushEnabled,
      dedupeKey: `push:${baseKey}`,
      cooldownMinutes: params.cooldownMinutes ?? 15,
      force: params.force,
      priority: params.priority ?? 'default',
      tags: params.tags ?? ['package'],
      clickUrl,
    }),
  ]);

  return { email, push };
}
