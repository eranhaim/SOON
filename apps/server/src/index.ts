import { buildApp } from './app';
import { pool } from './db';
import { env } from './env';
import { syncAdminAccount } from './services/admin-account';
import { backfillWeddingHandles } from './services/handles';

const app = await buildApp();

// Migrations already ran (the container's migrate step). A failure here must not stop the API.
try {
  await syncAdminAccount(app.log);
} catch (err) {
  app.log.error(err, 'admin login account sync failed');
}
// Vendors no longer wait for admin approval: businesses left in the old flow go live.
try {
  await pool.query(`update vendor set status = 'approved', status_reason = null where status in ('draft', 'pending', 'rejected')`);
} catch (err) {
  app.log.error(err, 'vendor status update failed');
}

// Every couple has a public handle vendors can find them by (weddings from before handles existed).
try {
  const n = await backfillWeddingHandles();
  if (n) app.log.info(`gave ${n} weddings a handle`);
} catch (err) {
  app.log.error(err, 'wedding handle backfill failed');
}

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
