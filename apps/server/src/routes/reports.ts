/**
 * User reports (App Store 1.2, Google Play user-generated content): anyone signed in can report a
 * chat, a review, a business page or a community couple. Admins get an email (when mail is on),
 * see open reports in the panel, and can hide a review, ban the user, or close the report.
 */
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { REPORT_REASONS, reportSchema, type AdminReportDTO, type ReportInput, type ReportReason } from '@soon/shared';

import { db } from '../db';
import { contentReport, conversation, coupleChat, coupleChatMessage, message, review, user, vendor, wedding, weddingMember } from '../db/schema';
import { env } from '../env';
import { isUuid, notFound } from '../http';
import { findWeddingForUser, parseBody, requireAdmin, requireUser, type SessionUser } from '../session';
import { sendMail } from '../services/mailer';

const REPORTS_PER_DAY = 20;
const SNAPSHOT_MESSAGES = 20;

type Found = { snapshot: string; subjectUserId: string | null };

/** The first partner of a wedding (the subject when a couple is reported). */
async function partnerOf(weddingId: string): Promise<string | null> {
  const [m] = await db
    .select({ id: weddingMember.userId })
    .from(weddingMember)
    .where(and(eq(weddingMember.weddingId, weddingId), eq(weddingMember.role, 'partner')))
    .orderBy(weddingMember.createdAt)
    .limit(1);
  return m?.id ?? null;
}

/** "name: text" lines, oldest first. */
function transcript(rows: { name: string | null; body: string | null; at: Date }[]) {
  return rows
    .reverse()
    .map((r) => `${r.name ?? '—'}: ${r.body ?? '[קובץ מצורף]'}`)
    .join('\n');
}

/**
 * Checks that the reporter may see the target and captures what was reported.
 * Returns null when the target does not exist or is not theirs to report.
 */
async function findTarget(reporter: SessionUser, b: ReportInput): Promise<Found | null> {
  if (b.kind === 'vendor_chat') {
    const [c] = await db
      .select({ id: conversation.id, vendorId: conversation.vendorId, weddingId: conversation.weddingId, owner: vendor.ownerUserId })
      .from(conversation)
      .innerJoin(vendor, eq(vendor.id, conversation.vendorId))
      .where(eq(conversation.id, b.targetId));
    if (!c) return null;
    const myWedding = await findWeddingForUser(reporter.id);
    const isVendor = c.owner === reporter.id;
    if (!isVendor && myWedding?.id !== c.weddingId) return null;
    const rows = await db
      .select({ name: user.name, body: message.body, at: message.createdAt, sender: message.senderUserId })
      .from(message)
      .leftJoin(user, eq(user.id, message.senderUserId))
      .where(eq(message.conversationId, c.id))
      .orderBy(desc(message.createdAt))
      .limit(SNAPSHOT_MESSAGES);
    const subject = isVendor
      ? (rows.find((r) => r.sender !== reporter.id)?.sender ?? (await partnerOf(c.weddingId)))
      : c.owner;
    return { snapshot: transcript(rows), subjectUserId: subject };
  }
  if (b.kind === 'couple_chat') {
    const myWedding = await findWeddingForUser(reporter.id);
    if (!myWedding) return null;
    const [c] = await db
      .select()
      .from(coupleChat)
      .where(and(eq(coupleChat.id, b.targetId), or(eq(coupleChat.weddingAId, myWedding.id), eq(coupleChat.weddingBId, myWedding.id))));
    if (!c) return null;
    const otherId = c.weddingAId === myWedding.id ? c.weddingBId : c.weddingAId;
    const members = (await db.select({ id: weddingMember.userId }).from(weddingMember).where(eq(weddingMember.weddingId, otherId))).map(
      (m) => m.id,
    );
    const rows = await db
      .select({ name: user.name, body: coupleChatMessage.body, at: coupleChatMessage.createdAt, sender: coupleChatMessage.senderUserId })
      .from(coupleChatMessage)
      .leftJoin(user, eq(user.id, coupleChatMessage.senderUserId))
      .where(eq(coupleChatMessage.chatId, c.id))
      .orderBy(desc(coupleChatMessage.createdAt))
      .limit(SNAPSHOT_MESSAGES);
    const subject = rows.find((r) => members.includes(r.sender))?.sender ?? members[0] ?? null;
    return { snapshot: transcript(rows), subjectUserId: subject };
  }
  if (b.kind === 'review') {
    const [r] = await db
      .select({ body: review.body, reply: review.vendorReply, author: review.authorUserId, business: vendor.businessName })
      .from(review)
      .innerJoin(vendor, eq(vendor.id, review.vendorId))
      .where(eq(review.id, b.targetId));
    if (!r) return null;
    const text = `ביקורת על ${r.business}:\n${r.body}${r.reply ? `\n\nתגובת העסק:\n${r.reply}` : ''}`;
    return { snapshot: text, subjectUserId: r.author };
  }
  if (b.kind === 'vendor') {
    const [v] = await db
      .select({ name: vendor.businessName, about: vendor.about, owner: vendor.ownerUserId })
      .from(vendor)
      .where(eq(vendor.id, b.targetId));
    if (!v) return null;
    return { snapshot: `${v.name}\n\n${v.about ?? ''}`.trim(), subjectUserId: v.owner };
  }
  const [w] = await db
    .select({ p1: wedding.partner1Name, p2: wedding.partner2Name, bio: wedding.communityBio, optIn: wedding.communityOptIn })
    .from(wedding)
    .where(eq(wedding.id, b.targetId));
  if (!w?.optIn) return null;
  return { snapshot: `${w.p1} ו${w.p2}${w.bio ? `\n\n${w.bio}` : ''}`, subjectUserId: await partnerOf(b.targetId) };
}

const KIND_LABEL: Record<ReportInput['kind'], string> = {
  vendor_chat: 'צ׳אט זוג–ספק',
  couple_chat: 'צ׳אט בין זוגות',
  review: 'ביקורת',
  vendor: 'דף עסק',
  couple: 'זוג בקהילה',
};

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export async function reportRoutes(app: FastifyInstance) {
  app.post('/api/reports', async (request, reply) => {
    const reporter = await requireUser(request, reply);
    if (!reporter) return;
    const b = await parseBody(reportSchema, request.body, reply);
    if (!b) return;
    const today = await db.$count(
      contentReport,
      and(eq(contentReport.reporterUserId, reporter.id), gte(contentReport.createdAt, new Date(Date.now() - 86_400_000))),
    );
    if (today >= REPORTS_PER_DAY) return reply.status(429).send({ error: 'שלחתם הרבה דיווחים היום. נבדוק אותם ונחזור אליכם.' });
    const found = await findTarget(reporter, b);
    if (!found) return notFound(reply);
    // One open report per person and target is enough.
    const open = await db.$count(
      contentReport,
      and(
        eq(contentReport.reporterUserId, reporter.id),
        eq(contentReport.kind, b.kind),
        eq(contentReport.targetId, b.targetId),
        isNull(contentReport.resolvedAt),
      ),
    );
    if (!open) {
      await db.insert(contentReport).values({
        reporterUserId: reporter.id,
        kind: b.kind,
        targetId: b.targetId,
        subjectUserId: found.subjectUserId,
        reason: b.reason,
        details: b.details || null,
        snapshot: found.snapshot.slice(0, 8000),
      });
      void notifyAdmins(b, found.snapshot, request.log);
    }
    return reply.status(201).send({ ok: true });
  });

  /** Admin: reports, open first. */
  app.get<{ Querystring: { all?: string } }>('/api/admin/reports', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    const subject = sql<string | null>`(select u.name from "user" u where u.id = ${contentReport.subjectUserId})`;
    const subjectEmail = sql<string | null>`(select u.email from "user" u where u.id = ${contentReport.subjectUserId})`;
    const rows = await db
      .select({ r: contentReport, reporterName: user.name, reporterEmail: user.email, subject, subjectEmail })
      .from(contentReport)
      .leftJoin(user, eq(user.id, contentReport.reporterUserId))
      .where(request.query.all ? undefined : isNull(contentReport.resolvedAt))
      .orderBy(sql`${contentReport.resolvedAt} is not null`, desc(contentReport.createdAt))
      .limit(200);
    // Business pages link to the admin vendor screen.
    const vendorIds = rows.filter((x) => x.r.kind === 'vendor').map((x) => x.r.targetId);
    const known = vendorIds.length
      ? new Set((await db.select({ id: vendor.id }).from(vendor).where(inArray(vendor.id, vendorIds))).map((v) => v.id))
      : new Set<string>();
    const list: AdminReportDTO[] = rows.map(({ r, reporterName, reporterEmail, subject: name, subjectEmail: email }) => ({
      id: r.id,
      kind: r.kind,
      targetId: r.targetId,
      reason: REPORT_REASONS[r.reason as ReportReason] ?? r.reason,
      details: r.details,
      snapshot: r.snapshot,
      subject: {
        userId: r.subjectUserId,
        name,
        email,
        link: r.kind === 'vendor' && known.has(r.targetId) ? `/admin/vendors/${r.targetId}` : null,
      },
      reporter: { name: reporterName, email: reporterEmail },
      createdAt: r.createdAt.toISOString(),
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
    }));
    return list;
  });

  /** Admin: close or reopen a report. */
  app.put<{ Params: { id: string } }>('/api/admin/reports/:id', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const b = await parseBody(z.object({ resolved: z.boolean() }), request.body, reply);
    if (!b) return;
    const [row] = await db
      .update(contentReport)
      .set(b.resolved ? { resolvedAt: new Date(), resolvedByUserId: admin.id } : { resolvedAt: null, resolvedByUserId: null })
      .where(eq(contentReport.id, request.params.id))
      .returning({ id: contentReport.id });
    if (!row) return notFound(reply);
    return { ok: true };
  });

  /** Admin: hide or show a review (it stays in the database). Closes its open reports when hidden. */
  app.put<{ Params: { id: string } }>('/api/admin/reviews/:id', async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;
    if (!isUuid(request.params.id)) return notFound(reply);
    const b = await parseBody(z.object({ hidden: z.boolean() }), request.body, reply);
    if (!b) return;
    const [row] = await db
      .update(review)
      .set({ status: b.hidden ? 'hidden' : 'published' })
      .where(eq(review.id, request.params.id))
      .returning({ id: review.id });
    if (!row) return notFound(reply);
    if (b.hidden) {
      await db
        .update(contentReport)
        .set({ resolvedAt: new Date(), resolvedByUserId: admin.id })
        .where(and(eq(contentReport.kind, 'review'), eq(contentReport.targetId, row.id), isNull(contentReport.resolvedAt)));
    }
    return { ok: true };
  });
}

/** Emails the admins about a new report. Never throws; skipped when mail is off. */
async function notifyAdmins(b: ReportInput, snapshot: string, log: FastifyInstance['log']) {
  if (!env.ADMIN_EMAILS.length) return;
  const origin = env.WEB_ORIGINS[0] ?? '';
  const reason = REPORT_REASONS[b.reason];
  const lines = [`סוג: ${KIND_LABEL[b.kind]}`, `סיבה: ${reason}`, b.details ? `פירוט: ${b.details}` : '', '', snapshot.slice(0, 2000)];
  const text = `${lines.filter((l, i) => l || i === 3).join('\n')}\n\nלטיפול (עד 24 שעות): ${origin}/admin/reports`;
  try {
    await sendMail(
      {
        to: env.ADMIN_EMAILS,
        subject: `דיווח חדש ב-SOON: ${KIND_LABEL[b.kind]}`,
        text,
        html: `<div dir="rtl" style="font-family:sans-serif;white-space:pre-wrap">${escapeHtml(text)}</div>`,
      },
      log,
    );
  } catch (err) {
    log.warn({ err }, 'report email failed');
  }
}
