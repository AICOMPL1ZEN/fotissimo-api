import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';

const REQUIRED = [
  'DATABASE_URL',
  'APP_URL',
  'TOKEN_PEPPER',
  'SMTP_HOST',
  'SMTP_USER',
  'SMTP_PASS',
  'MAIL_FROM',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
];
const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Fehlende Umgebungsvariablen: ${missing.join(', ')}`);
  process.exit(1);
}
if (process.env.TOKEN_PEPPER.length < 32) {
  console.error('TOKEN_PEPPER muss mindestens 32 Zeichen lang sein.');
  process.exit(1);
}

const { migrate, pool } = await import('./db.js');
const { default: authRoutes, cleanup } = await import('./auth.js');
const { default: kbRoutes } = await import('./kb.js');
const { default: mediaRoutes } = await import('./media.js');

const app = Fastify({ logger: true, trustProxy: true, bodyLimit: 16 * 1024 });

await app.register(cookie);
await app.register(cors, {
  origin: process.env.APP_URL.replace(/\/$/, ''),
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
});
await app.register(rateLimit, { global: false });

app.get('/health/live', async () => ({ ok: true }));
await app.register(authRoutes);
await app.register(kbRoutes);
await app.register(mediaRoutes);

await migrate();
await cleanup();
const timer = setInterval(
  () => cleanup().catch((e) => app.log.error(e, 'Aufraeumen fehlgeschlagen')),
  5 * 60 * 1000,
);

const shutdown = async () => {
  clearInterval(timer);
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT || 3000) });