/**
 * Premium animated invitation sites (contract: apps/server/invite-sites/README.md).
 *  - Guests:  GET /s/<slug>                      the template the couple bought (no purchase → /i/<slug>)
 *  - Couple:  GET /s/<slug>?preview=<templateId>  their data in any template (session or preview token)
 *  - Anyone:  GET /s/demo/<templateId>            the built-in demo couple
 *  - Couple API: purchase state, checkout (one payment unlocks every template), template switch.
 */
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';

import { isPremiumTemplateId, premiumCheckoutSchema, premiumSiteUpdateSchema, type PremiumSiteDTO, type PremiumTemplateId } from '@soon/shared';

import { db } from '../db';
import { premiumSitePurchase, weddingSite } from '../db/schema';
import { badRequest, conflict } from '../http';
import { getUser, parseBody, requireWedding } from '../session';
import { createCheckout, payments } from '../services/payments';
import {
  availableTemplates,
  demoData,
  notFoundPage,
  premiumSitePriceAgorot,
  previewToken,
  renderInviteSite,
  siteData,
  templateHtml,
  verifyPreviewToken,
} from '../services/invite-sites';
import { premiumSiteDescription, premiumSiteReturnUrl } from './payments';
import { ensureSite, isWeddingMember, siteRowBySlug, toPublicSiteDTO } from './wedding-site';

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/i;

/** Whether the wedding has a paid animated-site purchase. */
export async function hasPremiumSite(weddingId: string): Promise<boolean> {
  const n = await db.$count(premiumSitePurchase, and(eq(premiumSitePurchase.weddingId, weddingId), eq(premiumSitePurchase.status, 'paid')));
  return n > 0;
}

/** The template guests see: the couple's choice, else the first ready one. Null if none is ready. */
function liveTemplate(chosen: string | null): PremiumTemplateId | null {
  const ready = availableTemplates();
  if (isPremiumTemplateId(chosen) && ready.includes(chosen)) return chosen;
  return ready[0] ?? null;
}

const sendHtml = (reply: FastifyReply, html: string, cache: string) =>
  reply.type('text/html; charset=utf-8').header('Cache-Control', cache).header('X-Robots-Tag', 'noindex, nofollow').send(html);

const notFound = (reply: FastifyReply) => reply.status(404).type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(notFoundPage());

async function premiumSiteOf(weddingId: string): Promise<PremiumSiteDTO> {
  const site = await ensureSite(weddingId);
  const [rows, price] = await Promise.all([
    db.select().from(premiumSitePurchase).where(eq(premiumSitePurchase.weddingId, weddingId)).orderBy(desc(premiumSitePurchase.createdAt)).limit(10),
    premiumSitePriceAgorot(),
  ]);
  const purchased = rows.some((p) => p.status === 'paid');
  const chosen = isPremiumTemplateId(site.premiumTemplate) ? site.premiumTemplate : null;
  return {
    purchased,
    templateId: purchased ? (liveTemplate(chosen) ?? chosen) : chosen,
    priceAgorot: price,
    slug: site.slug,
    published: site.published,
    availableTemplates: availableTemplates(),
    purchases: rows.map((p) => ({
      id: p.id,
      status: p.status,
      amountAgorot: p.amountAgorot,
      createdAt: p.createdAt.toISOString(),
      paidAt: p.paidAt?.toISOString() ?? null,
    })),
    paymentsAvailable: payments.available,
    paymentsLive: payments.live,
    previewToken: previewToken(weddingId),
  };
}

export async function inviteSiteRoutes(app: FastifyInstance) {
  // ----- the pages -----
  app.get<{ Params: { templateId: string } }>('/s/demo/:templateId', async (request, reply) => {
    const id = request.params.templateId;
    const html = templateHtml(id);
    if (!html) return notFound(reply);
    return sendHtml(reply, renderInviteSite(html, demoData(), `/s/demo/${id}`), 'public, max-age=300');
  });

  app.get<{ Params: { slug: string }; Querystring: { preview?: string; t?: string } }>('/s/:slug', async (request, reply) => {
    const { slug } = request.params;
    if (!SLUG_RE.test(slug)) return notFound(reply);
    const row = await siteRowBySlug(slug);
    if (!row) return notFound(reply);
    const preview = request.query.preview;

    // The couple tries a template with their own details (before or after buying).
    if (preview !== undefined) {
      const owner = verifyPreviewToken(row.w.id, request.query.t) || (await isWeddingMember(row.w.id, (await getUser(request))?.id));
      const html = owner ? templateHtml(preview) : null;
      if (!html) return notFound(reply);
      const data = siteData(await toPublicSiteDTO(row), 'preview');
      return sendHtml(reply, renderInviteSite(html, data, `/s/${row.s.slug}`), 'private, no-store');
    }

    // Guests: a published site; the couple may also open their own unpublished one (as a preview).
    const owner = row.s.published ? false : await isWeddingMember(row.w.id, (await getUser(request))?.id);
    if (!row.s.published && !owner) return notFound(reply);
    const tpl = (await hasPremiumSite(row.w.id)) ? liveTemplate(row.s.premiumTemplate) : null;
    const html = tpl ? templateHtml(tpl) : null;
    if (!html) return reply.header('Cache-Control', 'no-store').redirect(`/i/${encodeURIComponent(row.s.slug)}`, 302);
    const data = siteData(await toPublicSiteDTO(row), row.s.published ? 'live' : 'preview');
    // Revalidate on every open: the couple may change details or the template at any time.
    return sendHtml(reply, renderInviteSite(html, data, `/s/${row.s.slug}`), row.s.published ? 'no-cache' : 'private, no-store');
  });

  // ----- the couple -----
  app.get('/api/weddings/me/premium-site', async (request, reply) => {
    const ctx = await requireWedding(request, reply);
    if (!ctx) return;
    return premiumSiteOf(ctx.wedding.id);
  });

  /** Switch the template (after purchase; any number of times). */
  app.put('/api/weddings/me/premium-site', async (request, reply) => {
    const ctx = await requireWedding(request, reply);
    if (!ctx) return;
    const b = await parseBody(premiumSiteUpdateSchema, request.body, reply);
    if (!b) return;
    if (!(await hasPremiumSite(ctx.wedding.id))) return reply.status(403).send({ error: 'ההזמנה באנימציה עוד לא נרכשה' });
    if (!availableTemplates().includes(b.templateId)) return badRequest(reply, 'העיצוב הזה עוד לא מוכן', 'templateId');
    await ensureSite(ctx.wedding.id);
    await db.update(weddingSite).set({ premiumTemplate: b.templateId }).where(eq(weddingSite.weddingId, ctx.wedding.id));
    return premiumSiteOf(ctx.wedding.id);
  });

  /** Start the one-time payment. Returns the payment page; the IPN (or the test page) unlocks the site. */
  app.post('/api/weddings/me/premium-site/checkout', async (request, reply) => {
    const ctx = await requireWedding(request, reply);
    if (!ctx) return;
    const b = await parseBody(premiumCheckoutSchema, request.body ?? {}, reply);
    if (!b) return;
    if (!payments.available) return reply.status(503).send({ error: 'התשלומים עוד לא פעילים' });
    if (await hasPremiumSite(ctx.wedding.id)) return conflict(reply, 'כבר רכשתם את ההזמנה באנימציה');
    await ensureSite(ctx.wedding.id);
    if (b.templateId) {
      await db.update(weddingSite).set({ premiumTemplate: b.templateId }).where(eq(weddingSite.weddingId, ctx.wedding.id));
    }
    const price = await premiumSitePriceAgorot();
    const [purchase] = await db
      .insert(premiumSitePurchase)
      .values({ weddingId: ctx.wedding.id, templateId: b.templateId ?? null, amountAgorot: price, provider: payments.provider })
      .returning({ id: premiumSitePurchase.id });
    try {
      const { url, providerRef } = await createCheckout({
        kind: 'site',
        id: purchase!.id,
        amountAgorot: price,
        description: premiumSiteDescription(ctx.wedding.partner1Name, ctx.wedding.partner2Name),
        returnUrl: premiumSiteReturnUrl(purchase!.id),
        payerPhone: ctx.user.phone ?? null,
      });
      if (providerRef) await db.update(premiumSitePurchase).set({ providerRef }).where(eq(premiumSitePurchase.id, purchase!.id));
      return reply.status(201).send({ purchaseId: purchase!.id, url, amountAgorot: price });
    } catch (err) {
      request.log.error({ err }, 'premium site checkout failed');
      await db.update(premiumSitePurchase).set({ status: 'failed' }).where(eq(premiumSitePurchase.id, purchase!.id));
      return reply.status(502).send({ error: 'לא הצלחנו לפתוח את דף התשלום. נסו שוב בעוד רגע.' });
    }
  });
}
