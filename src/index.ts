import { secureHttp, trustProxy } from './http';
import Fastify from 'fastify';
import { MAX_PAYLOAD } from './ws/validate';
import websocket from '@fastify/websocket';
import compress from '@fastify/compress';
import rateLimit from '@fastify/rate-limit';
import { eq } from 'drizzle-orm';
import { env } from './env';
import { db } from './db/client';
import { users } from './db/schema';
import { seedSettings } from './quota';
import { prepareSetupCode } from './setup';
import { ensureBucket } from './storage/s3';
import { registerAuth } from './auth/jwt';
import { authRoutes } from './routes/auth';
import { blobRoutes } from './routes/blob';
import { usageRoutes } from './routes/usage';
import { deletedRoutes } from './routes/deleted';
import { versionRoutes } from './routes/versions';
import { devicesRoutes } from './routes/devices';
import { settingsRoutes } from './routes/settings';
import { adminRoutes } from './routes/admin';
import { shareRoutes } from './routes/shares';
import { identityRoutes } from './routes/identity';
import { folderShareRoutes } from './routes/folderShares';
import { registerWs } from './ws/handler';
import { serveWeb } from './web';
import { scheduleDeletes } from './gc/storageDeletes';
import { runChunkGc } from './gc/chunkGc';
import { runChangelogGc, runTombstoneGc } from './gc/tombstoneGc';
import { runNoteShareGc } from './gc/noteShareGc';

if (![env.JWT_SECRET, env.S3.accessKey, env.S3.secretKey].every(value => value.trim())) {
  throw Error('JWT_SECRET, S3_ACCESS_KEY and S3_SECRET_KEY are required');
}

const app = Fastify({
  logger: true,
  bodyLimit: 8 * 1024 * 1024,
  trustProxy,
});
secureHttp(app);


await seedSettings();
// Bootstrap only without admins to prevent privilege escalation after a rename.
if (env.ADMIN_USERNAME && !(await db.select({ id: users.id }).from(users).where(eq(users.role, 'admin')).limit(1))[0]) {
  await db.update(users).set({ role: 'admin' }).where(eq(users.username, env.ADMIN_USERNAME)).execute();
}
{
  const code = await prepareSetupCode();
  if (code) app.log.warn(`No admin account yet. One-time setup code: ${code} - register with it as the invite code; that account becomes admin.`);
}
{
  let lastErr: unknown;
  let ok = false;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      await ensureBucket();
      ok = true;
      break;
    } catch (e) {
      lastErr = e;
      const wait = Math.min(1000 * 2 ** (attempt - 1), 15_000);
      app.log.warn(`ensureBucket failed (attempt ${attempt}/6), retrying in ${wait}ms`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  if (!ok) {
    app.log.error({ err: lastErr }, 'object storage unreachable after retries');
    process.exit(1);
  }
}
await registerAuth(app);
await app.register(rateLimit, { global: false });
// Compression changes the body length. A stale Content-Length stalls clients.
await app.register(compress, {
  global: true,
  threshold: 1024,
  encodings: ['gzip', 'deflate'],
});
await app.register(websocket, { options: { maxPayload: MAX_PAYLOAD, perMessageDeflate: { threshold: 1024 } } });

app.get('/api/health', async () => ({ ok: true }));
await app.register(authRoutes);
await app.register(blobRoutes);
await app.register(usageRoutes);
await app.register(deletedRoutes);
await app.register(versionRoutes);
await app.register(devicesRoutes);
await app.register(settingsRoutes);
await app.register(adminRoutes);
await app.register(shareRoutes);
await app.register(identityRoutes);
await app.register(folderShareRoutes);
registerWs(app);
if (!(await serveWeb(app, env.WEB_DIR))) app.log.info(`No web app found in ${env.WEB_DIR}, serving the API only`);

const gcTimer = setInterval(
  async () => {
    try {
      const n = await runChunkGc();
      if (n) app.log.info(`chunkGc: removed ${n} chunks`);
      await runChangelogGc(env.CHANGELOG_RETENTION_DAYS);
      const t = await runTombstoneGc(env.TOMBSTONE_RETENTION_DAYS);
      if (t) app.log.info(`tombstoneGc: removed ${t} tombstones`);
      const s = await runNoteShareGc();
      if (s) app.log.info(`noteShareGc: removed ${s} expired note shares`);
    } catch (err) {
      app.log.error({ err }, 'garbage collection failed');
    }
  },
  60 * 60 * 1000,
);
gcTimer.unref();

try {
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  scheduleDeletes();
  app.log.info(`LonoSync server listening on :${env.PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
