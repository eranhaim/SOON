import { buildApp } from './app';
import { pool } from './db';
import { env } from './env';
import { syncAdminAccount } from './services/admin-account';

const app = await buildApp();

// Migrations already ran (the container's migrate step). A failure here must not stop the API.
try {
  await syncAdminAccount(app.log);
} catch (err) {
  app.log.error(err, 'admin login account sync failed');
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
