import type { FastifyInstance } from 'fastify';
import { statement } from '../db/client';
import { effectiveQuota } from '../quota';
import type { UsageResponse } from '../shared/protocol';

const aggStmt = statement(`
  SELECT
    a.content_bytes + a.meta_bytes AS "usedBytes", a.meta_bytes AS "metaBytes",
    u.quota_grace_bytes AS "quotaGraceBytes", u.quota_grace_until AS "quotaGraceUntil",
    (SELECT COUNT(*)               FROM chunks  WHERE user_id = $1
        OR user_id IN (SELECT share_id FROM folder_shares WHERE owner_id = $1))   AS "chunkCount",
    (SELECT COUNT(*)               FROM files   WHERE user_id = $1 AND deleted=false) AS "fileCount",
    (SELECT COUNT(*)               FROM devices WHERE user_id = $1)               AS "deviceCount"
  FROM users u JOIN account_usage a USING(id) WHERE u.id=$1
`, ["u"]);
const userStmt = statement('SELECT username, created_at, role, quota_bytes FROM users WHERE id = $1');
const devicesStmt = statement('SELECT label, last_seen_at, created_at FROM devices WHERE user_id = $1 ORDER BY last_seen_at DESC NULLS LAST');

interface Agg {
  usedBytes: number;
  metaBytes: number;
  quotaGraceBytes: number;
  quotaGraceUntil: number | null;
  chunkCount: number;
  fileCount: number;
  deviceCount: number;
}
interface UserRow {
  username: string;
  created_at: number;
  role: string;
  quota_bytes: number | null;
}
interface DeviceRow {
  label: string | null;
  last_seen_at: number | null;
  created_at: number;
}

export async function usageRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/usage', { preHandler: [app.authenticate] }, async (req): Promise<UsageResponse> => {
    const u = req.user.sub;
    const agg = await aggStmt.first({ u }) as Agg;
    const user = await userStmt.first(u) as UserRow | undefined;
    const devices = await devicesStmt.rows(u) as DeviceRow[];
    return {
      username: user?.username ?? '',
      createdAt: user?.created_at ?? 0,
      ...agg,
      quotaBytes: await effectiveQuota(user?.role ?? 'user', user?.quota_bytes ?? null),
      devices: devices.map((d) => ({ label: d.label, lastSeenAt: d.last_seen_at, createdAt: d.created_at })),
    };
  });
}
