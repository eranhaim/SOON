/**
 * Outgoing mail (SMTP via nodemailer). Used for vendor documents: issued receipts and expense
 * scans go to the vendor and their accountant from SOON's mailbox.
 *
 * Mail is optional: without SMTP_HOST every send is skipped (logged once) and the app works as
 * before. Sends never throw; callers run them after the response (fire-and-forget).
 */
import type { FastifyBaseLogger } from 'fastify';
import nodemailer, { type Transporter } from 'nodemailer';

import { env } from '../env';

/** True when SMTP is configured, so the app can tell vendors that documents are emailed. */
export const mailAvailable = Boolean(env.SMTP_HOST);

let transporter: Transporter | null = null;
let skipLogged = false;

function transport(): Transporter | null {
  if (!env.SMTP_HOST) return null;
  if (!transporter) {
    const port = env.SMTP_PORT ?? 587;
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS ?? '' } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
  }
  return transporter;
}

export type MailAttachment = { filename: string; content: Buffer; contentType?: string };

export type Mail = {
  to: string | string[];
  cc?: string | string[];
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  attachments?: MailAttachment[];
  /** Display name for the sender, e.g. the vendor's business ("<name> דרך SOON"). The address stays MAIL_FROM. */
  fromName?: string;
};

/** "SOON <docs@x>" → "docs@x". */
function fromAddress(): string | undefined {
  const raw = env.MAIL_FROM ?? env.SMTP_USER;
  if (!raw) return undefined;
  const m = /<([^>]+)>/.exec(raw);
  return (m?.[1] ?? raw).trim();
}

function fromHeader(name?: string) {
  const address = fromAddress();
  if (!address) return undefined;
  if (!name) return env.MAIL_FROM ?? address;
  return { name: name.replace(/["<>\r\n]/g, '').slice(0, 80), address };
}

/** Logs once that mail is off; always false (so callers can `return noteMailOff(log)`). */
export function noteMailOff(log: FastifyBaseLogger): false {
  if (!skipLogged) {
    skipLogged = true;
    log.info('mail is not configured (SMTP_HOST is empty); document emails are skipped');
  }
  return false;
}

/**
 * Sends one email, retrying once after a short pause. Returns true when the SMTP server
 * accepted it. Never throws.
 */
export async function sendMail(mail: Mail, log: FastifyBaseLogger): Promise<boolean> {
  const t = transport();
  if (!t) return noteMailOff(log);
  const message = {
    from: fromHeader(mail.fromName),
    to: mail.to,
    cc: mail.cc,
    replyTo: mail.replyTo,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    attachments: mail.attachments,
  };
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await t.sendMail(message);
      return true;
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err), attempt, subject: mail.subject }, 'mail send failed');
      if (attempt === 1) await new Promise((r) => setTimeout(r, 3000));
    }
  }
  return false;
}
