/** Couple onboarding and wedding profile (spec §3). */
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';

import {
  coupleOnboardingSchema,
  todayIso,
  weddingUpdateSchema,
  type RegionSlug,
  type WeddingDTO,
} from '@soon/shared';

import { db, type DB } from '../db';
import { category, user, wedding, weddingCategory, weddingMember } from '../db/schema';
import { badRequest, conflict, isUniqueViolation } from '../http';
import { findWeddingForUser, parseBody, requireCoupleUser, requireWedding, type WeddingRow } from '../session';
import { syncChecklist } from '../services/checklist';
import { ensureHandle, freeHandle } from '../services/handles';
import { applyWeddingDateChange, lockWeddingDate } from '../services/wedding-date';
import { storage } from '../storage';
import { weddingScope } from './uploads';

/** Curated home backgrounds the app offers (Unsplash). */
const CURATED_PHOTO_BASE = 'https://images.unsplash.com/';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

export async function loadWedding(row: WeddingRow): Promise<WeddingDTO> {
  const cats = await db
    .select({ slug: weddingCategory.categorySlug, status: weddingCategory.status, label: category.labelHe })
    .from(weddingCategory)
    .innerJoin(category, eq(category.slug, weddingCategory.categorySlug))
    .where(eq(weddingCategory.weddingId, row.id))
    .orderBy(category.sortOrder);
  return {
    id: row.id,
    partner1Name: row.partner1Name,
    partner2Name: row.partner2Name,
    weddingDate: row.weddingDate,
    region: row.region as RegionSlug | null,
    venueName: row.venueName,
    budgetTotalAgorot: row.budgetTotalAgorot,
    coverImageUrl: row.coverImageUrl,
    handle: row.handle,
    categories: cats,
  };
}

/** Replaces the wedding's closed/needed category lists. A slug in both counts as closed. */
async function setCategories(tx: Tx, weddingId: string, closed: string[], needed: string[]) {
  await tx.delete(weddingCategory).where(eq(weddingCategory.weddingId, weddingId));
  const closedSet = new Set(closed);
  const rows = [
    ...[...closedSet].map((slug) => ({ weddingId, categorySlug: slug, status: 'closed' as const })),
    ...[...new Set(needed)]
      .filter((slug) => !closedSet.has(slug))
      .map((slug) => ({ weddingId, categorySlug: slug, status: 'needed' as const })),
  ];
  if (rows.length) await tx.insert(weddingCategory).values(rows);
}

export async function weddingRoutes(app: FastifyInstance) {
  app.get('/api/weddings/me', async (request, reply) => {
    const u = await requireCoupleUser(request, reply);
    if (!u) return;
    const row = await findWeddingForUser(u.id);
    if (row && !row.handle) row.handle = await ensureHandle(row);
    return { wedding: row ? await loadWedding(row) : null };
  });

  /** Onboarding: creates the wedding and links the signed-in partner to it. */
  app.post('/api/weddings', async (request, reply) => {
    const u = await requireCoupleUser(request, reply);
    if (!u) return;
    const body = await parseBody(coupleOnboardingSchema, request.body, reply);
    if (!body) return;
    if (await findWeddingForUser(u.id)) return conflict(reply, 'Wedding already exists');
    const handle = await freeHandle(body.partner1Name, body.partner2Name);

    const created = await db.transaction(async (tx) => {
      const [w] = await tx
        .insert(wedding)
        .values({
          partner1Name: body.partner1Name,
          partner2Name: body.partner2Name,
          weddingDate: body.weddingDate ?? null,
          region: body.region ?? null,
          venueName: body.venueName ?? null,
          budgetTotalAgorot: body.budgetTotal ?? null,
          handle,
        })
        .returning();
      await tx.insert(weddingMember).values({ weddingId: w!.id, userId: u.id, role: 'partner' });
      await setCategories(tx, w!.id, body.closedCategories, body.neededCategories);
      if (body.phone) await tx.update(user).set({ phone: body.phone }).where(eq(user.id, u.id));
      await syncChecklist(tx, w!);
      return w!;
    });

    return reply.status(201).send(await loadWedding(created));
  });

  app.patch('/api/weddings/me', async (request, reply) => {
    const ctx = await requireWedding(request, reply);
    if (!ctx) return;
    const body = await parseBody(weddingUpdateSchema, request.body, reply);
    if (!body) return;
    // A new date must not be in the past; an unchanged (already past) date still lets the couple edit the rest.
    if (body.weddingDate && body.weddingDate !== ctx.wedding.weddingDate && body.weddingDate < todayIso()) {
      return badRequest(reply, 'תאריך החתונה כבר עבר', 'weddingDate');
    }

    const set: Partial<typeof wedding.$inferInsert> = {};
    if (body.partner1Name !== undefined) set.partner1Name = body.partner1Name;
    if (body.partner2Name !== undefined) set.partner2Name = body.partner2Name;
    if (body.weddingDate !== undefined) set.weddingDate = body.weddingDate;
    if (body.region !== undefined) set.region = body.region;
    if (body.venueName !== undefined) set.venueName = body.venueName || null;
    if (body.budgetTotal !== undefined) set.budgetTotalAgorot = body.budgetTotal;
    if (body.handle !== undefined) set.handle = body.handle;
    if (body.coverImageUrl !== undefined) {
      // Only our curated photos or the couple's own upload (under their wedding folder).
      const url = body.coverImageUrl;
      const coverScope = `${weddingScope(ctx.wedding.id)}/cover`;
      if (url && !url.startsWith(CURATED_PHOTO_BASE) && !storage.keyIfOwned(url, coverScope)) {
        return badRequest(reply, 'תמונה לא חוקית', 'coverImageUrl');
      }
      set.coverImageUrl = url;
    }

    const save = db.transaction(async (tx) => {
      // The date as stored now (locked): the vendors' leads move from it (SOON-011).
      const oldDate = body.weddingDate !== undefined ? await lockWeddingDate(tx, ctx.wedding.id) : null;
      const [w] = Object.keys(set).length
        ? await tx.update(wedding).set(set).where(eq(wedding.id, ctx.wedding.id)).returning()
        : [ctx.wedding];
      if (body.closedCategories || body.neededCategories) {
        const current = await tx.select().from(weddingCategory).where(eq(weddingCategory.weddingId, ctx.wedding.id));
        const closed = body.closedCategories ?? current.filter((c) => c.status === 'closed').map((c) => c.categorySlug);
        const needed = body.neededCategories ?? current.filter((c) => c.status === 'needed').map((c) => c.categorySlug);
        await setCategories(tx, ctx.wedding.id, closed, needed);
      }
      if (body.phone !== undefined) await tx.update(user).set({ phone: body.phone }).where(eq(user.id, ctx.user.id));
      // A new wedding date re-plans the auto-generated, still-open checklist items.
      if (body.weddingDate !== undefined) await syncChecklist(tx, w!);
      // …and tells the vendors: open leads move to it, booked ones get "check availability",
      // every thread gets a notice. Clearing the date changes nothing for them.
      if (body.weddingDate && body.weddingDate !== oldDate) {
        await applyWeddingDateChange(tx, { weddingId: ctx.wedding.id, oldDate, newDate: body.weddingDate, byUserId: ctx.user.id });
      }
      return w!;
    });
    let updated: WeddingRow;
    try {
      updated = await save;
    } catch (err) {
      if (isUniqueViolation(err) && body.handle !== undefined) return conflict(reply, 'שם המשתמש הזה תפוס. נסו שם אחר.', { field: 'handle' });
      throw err;
    }

    // Replaced an uploaded cover: delete the old file (best effort).
    const oldCover = ctx.wedding.coverImageUrl;
    if (body.coverImageUrl !== undefined && oldCover && oldCover !== body.coverImageUrl) {
      void storage.remove(oldCover, `${weddingScope(ctx.wedding.id)}/cover`);
    }

    return loadWedding(updated);
  });
}
