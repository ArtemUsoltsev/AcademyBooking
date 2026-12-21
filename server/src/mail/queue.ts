// Черга справжніх листів (docs/30-demo-stand.md, розділ 5): тихі години, повтори з паузою, денний ліміт.
// Посилання в листі створюються в момент відправки: виконавцю — особисте «Мої завдання», решті — адреса сторінки.
import nodemailer from 'nodemailer';
import type { Db } from '../db/db.ts';
import { createAccessLink } from '../domain/auth.ts';
import { addMinutes, atKyiv, kyiv, kyivDate, nowIso } from '../domain/time.ts';
import { renderMail } from './render.ts';

export interface MailConfig {
  host?: string; port?: number; user?: string; pass?: string;
  from?: string; replyTo?: string; publicUrl: string; dailyLimit: number;
}
export interface OutgoingMail { to: string; subject: string; text: string; html: string; }
export type Sender = (m: OutgoingMail) => Promise<void>;

export function mailConfigFromEnv(env = process.env): MailConfig {
  return {
    host: env.SMTP_HOST, port: env.SMTP_PORT ? Number(env.SMTP_PORT) : 587, user: env.SMTP_USER, pass: env.SMTP_PASS,
    from: env.MAIL_FROM, replyTo: env.MAIL_REPLY_TO, publicUrl: (env.PUBLIC_URL ?? 'http://localhost:8787/booking').replace(/\/$/, ''),
    dailyLimit: Number(env.MAIL_DAILY_LIMIT ?? 250),
  };
}

/** SMTP-відправник; без SMTP_HOST повертає null — листи лишаються в «Скриньці демо». */
export function smtpSender(cfg: MailConfig): Sender | null {
  if (!cfg.host || !cfg.from) return null;
  const t = nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.port === 465, auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined });
  return async (m) => {
    await t.sendMail({
      from: cfg.from, to: m.to, replyTo: cfg.replyTo, subject: m.subject, text: m.text, html: m.html,
      list: cfg.replyTo ? { unsubscribe: `${cfg.replyTo}?subject=${encodeURIComponent('Відписатися від демо-стенду')}` } : undefined,
    });
  };
}

const BACKOFF_MIN = [5, 30, 120, 360];
const QUIET_FROM = 22;
const QUIET_TO = 8;

/** Посилання для кнопки: provider — особистий вхід у «Мої завдання», invite — особисте посилання учасника. */
export function buttonUrl(db: Db, cfg: MailConfig, n: { user_id: string; link_path: string | null; link_kind: string }) {
  if (!n.link_path) return null;
  if (n.link_kind === 'provider') {
    const token = createAccessLink(db, n.user_id, 'provider');
    return `${cfg.publicUrl}/t/${token}?next=${encodeURIComponent(n.link_path)}`;
  }
  if (n.link_kind === 'invite') {
    const token = createAccessLink(db, n.user_id, 'invite');
    return `${cfg.publicUrl}/i/${token}`;
  }
  return `${cfg.publicUrl}${n.link_path}`;
}

export function renderNotification(db: Db, cfg: MailConfig, n: any, withRealLinks: boolean) {
  const url = withRealLinks ? buttonUrl(db, cfg, n) : n.link_path ? `${cfg.publicUrl}${n.link_kind === 'app' ? n.link_path : n.link_kind === 'provider' ? '/t/…' : '/i/…'}` : null;
  return renderMail({
    subject: n.subject, lines: String(n.body_text).split('\n'),
    button: url && n.button_label ? { label: n.button_label, url } : undefined,
    personal: n.link_kind !== 'app',
  });
}

/** Обробити чергу. Повертає, скільки надіслано і скільки відкладено. */
export async function processMailQueue(db: Db, send: Sender | null, cfg: MailConfig) {
  const now = nowIso();
  const out = { sent: 0, failed: 0, deferred: 0 };
  const h = kyiv(now).hour;
  if (h >= QUIET_FROM || h < QUIET_TO) {
    // тихі години: усе, що «на зараз», переносимо на 08:00
    const next = h >= QUIET_FROM ? atKyiv(kyiv(now).plus({ days: 1 }).toISODate()!, '08:00') : atKyiv(kyivDate(now), '08:00');
    out.deferred = Number(db.run(`UPDATE notifications SET mail_next_at = $n WHERE mail_status = 'queued' AND mail_next_at <= $now`, { n: next, now }).changes);
    return out;
  }
  if (!send) return out;
  const dayStart = atKyiv(kyivDate(now), '00:00');
  const sentToday = db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE mail_status = 'sent' AND mail_sent_at >= $d`, { d: dayStart })!.n;
  const room = Math.max(0, cfg.dailyLimit - sentToday);
  const batch = db.all<any>(`SELECT * FROM notifications WHERE mail_status = 'queued' AND mail_next_at <= $now ORDER BY created_at LIMIT $l`, { now, l: Math.min(room, 20) });
  for (const n of batch) {
    try {
      const { html, text } = renderNotification(db, cfg, n, true);
      await send({ to: n.to_email, subject: n.subject, text, html });
      db.run(`UPDATE notifications SET mail_status = 'sent', mail_sent_at = $t, mail_attempts = mail_attempts + 1, mail_error = NULL WHERE id = $id`, { t: nowIso(), id: n.id });
      out.sent++;
    } catch (e) {
      const attempts = n.mail_attempts + 1;
      const final = attempts > BACKOFF_MIN.length;
      db.run(`UPDATE notifications SET mail_attempts = $a, mail_error = $e, mail_status = $s, mail_next_at = $next WHERE id = $id`, {
        a: attempts, e: String((e as Error).message ?? e).slice(0, 500), s: final ? 'failed' : 'queued',
        next: final ? null : addMinutes(nowIso(), BACKOFF_MIN[attempts - 1]), id: n.id,
      });
      out.failed++;
    }
  }
  if (sentToday + batch.length >= cfg.dailyLimit) out.deferred = db.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE mail_status = 'queued'`)!.n;
  return out;
}
