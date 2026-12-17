import cors from '@fastify/cors';
import { fromNodeHeaders } from 'better-auth/node';
import { sql } from 'drizzle-orm';
import Fastify from 'fastify';

import { adminAuth, auth, enabledSocialProviders } from './auth';
import { db } from './db';
import { category } from './db/schema';
import { env, isDev } from './env';
import { adminRoutes } from './routes/admin';
import { boardRoutes } from './routes/boards';
import { businessRoutes } from './routes/business';
import { coupleSocialRoutes } from './routes/couple-social';
import { matchCallRoutes } from './routes/match-calls';
import { adminPanelRoutes } from './routes/admin-panel';
import { advisorRoutes } from './routes/advisor';
import { googleCalendarRoutes } from './routes/google-calendar';
import { billingRoutes, startRenewals } from './routes/billing';
import { paymentRoutes } from './routes/payments';
import { weddingSiteRoutes } from './routes/wedding-site';
import { inviteSiteRoutes } from './routes/invite-sites';
import { coupleToolRoutes } from './routes/couple-tools';
import { contractRoutes } from './routes/contracts';
import { conversationRoutes } from './routes/conversations';
import { coupleHomeRoutes } from './routes/couple-home';
import { crmRoutes } from './routes/crm';
import { demoRoutes } from './routes/demo';
import { exploreRoutes } from './routes/explore';
import { guideRoutes } from './routes/guides';
import { meRoutes } from './routes/me';
import { planningRoutes } from './routes/planning';
import { reportRoutes } from './routes/reports';
import { uploadRoutes } from './routes/uploads';
import { vendorRoutes } from './routes/vendors';
import { weddingRoutes } from './routes/weddings';

export async function buildApp() {
  const app = Fastify({
    logger: { level: isDev ? 'debug' : 'info' },
    trustProxy: true, // behind Caddy in production
  });

  // A JSON content type with an empty body (some clients send the header on body-less PUT /
  // DELETE) is treated as "no body" instead of a 400. Non-empty bodies use Fastify's own
  // parser, which keeps its prototype-poisoning protection.
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    const text = body.toString(); // parseAs 'string' gives a string; the type also allows Buffer
    if (text.trim() === '') return done(null, undefined);
    parseJson(request, text, done);
  });

  // 5xx: log the full error, return a generic body. Drizzle's message includes the SQL text and
  // its parameters (guest names, ids), which must never reach the client.
  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) {
      request.log.error(error);
      return reply.status(status).send({ error: 'Internal Server Error' });
    }
    return reply.status(status).send({ error: error.message });
  });

  await app.register(cors, {
    origin: env.WEB_ORIGINS,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  });

  // ---- Better Auth: hand /api/auth/* (app) and /api/admin-auth/* (admin panel) to their
  // Web-standard handlers ----
  for (const [url, instance] of [['/api/auth/*', auth], ['/api/admin-auth/*', adminAuth]] as const) {
    app.route({
      method: ['GET', 'POST'],
      url,
      async handler(request, reply) {
        try {
          const full = new URL(request.url, `${request.protocol}://${request.headers.host}`);
          const body = request.body;
          const req = new Request(full.toString(), {
            method: request.method,
            headers: fromNodeHeaders(request.headers),
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
          const response = await instance.handler(req);
          reply.status(response.status);
          response.headers.forEach((value, key) => reply.header(key, value));
          return reply.send(response.body ? await response.text() : null);
        } catch (err) {
          request.log.error(err, 'auth handler failed');
          return reply.status(500).send({ error: 'Internal authentication error' });
        }
      },
    });
  }

  await app.register(meRoutes);
  await app.register(guideRoutes);
  await app.register(uploadRoutes);
  await app.register(vendorRoutes);
  await app.register(adminRoutes);
  await app.register(weddingRoutes);
  await app.register(exploreRoutes);
  await app.register(coupleHomeRoutes);
  await app.register(planningRoutes);
  await app.register(conversationRoutes);
  await app.register(reportRoutes);
  await app.register(contractRoutes);
  await app.register(crmRoutes);
  await app.register(boardRoutes);
  await app.register(coupleToolRoutes);
  await app.register(businessRoutes);
  await app.register(coupleSocialRoutes);
  await app.register(matchCallRoutes);
  await app.register(weddingSiteRoutes);
  await app.register(inviteSiteRoutes);
  await app.register(paymentRoutes);
  await app.register(billingRoutes);
  await app.register(adminPanelRoutes);
  await app.register(advisorRoutes);
  await app.register(googleCalendarRoutes);
  const stopRenewals = startRenewals(app.log);
  app.addHook('onClose', async () => stopRenewals());
  if (env.DEMO_TOOLS) await app.register(demoRoutes);

  // ---- Health / meta ----
  app.get('/health', async () => {
    await db.execute(sql`select 1`);
    return { ok: true };
  });

  /** Lets the app know which sign-in buttons to show. */
  app.get('/api/meta', async () => ({ authProviders: enabledSocialProviders }));

  app.get('/api/categories', async () =>
    db
      .select({ slug: category.slug, label: category.labelHe })
      .from(category)
      .where(sql`${category.active} = true`)
      .orderBy(category.sortOrder),
  );

  return app;
}
