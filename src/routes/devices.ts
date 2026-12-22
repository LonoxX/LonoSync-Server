import { revoke } from '../auth/sessions';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { statement, transaction } from '../db/client';
import * as registry from '../ws/registry';
import type { DevicesResponse } from '../shared/protocol';

const listStmt = statement(`SELECT id, label, hostname, platform, last_ip, last_seq, last_seen_at, created_at, pending_action
   FROM devices WHERE user_id = $1 AND platform IS DISTINCT FROM 'HTTP' ORDER BY last_seen_at DESC NULLS LAST`);
const counterStmt = statement('SELECT seq FROM counters WHERE user_id = $1');
const ownStmt = statement('SELECT id FROM devices WHERE id = $1 AND user_id = $2');
const setPending = statement('UPDATE devices SET pending_action = $1, revoked_before = $2 WHERE id = $3 AND user_id = $4');
const clearPending = statement('UPDATE devices SET pending_action = NULL WHERE id = $1 AND user_id = $2');
const delStmt = statement('DELETE FROM devices WHERE id = $1 AND user_id = $2');

interface DeviceRow {
  id: string;
  label: string | null;
  hostname: string | null;
  platform: string | null;
  last_ip: string | null;
  last_seq: number;
  last_seen_at: number | null;
  created_at: number;
  pending_action: string | null;
}

export async function devicesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/devices', { preHandler: [app.authenticate] }, async (req): Promise<DevicesResponse> => {
    const u = req.user.sub;
    const serverSeq = (await counterStmt.first(u) as { seq: number } | undefined)?.seq ?? 0;
    const online = registry.onlineDeviceIds(u);
    const rows = await listStmt.rows(u) as DeviceRow[];
    return {
      devices: rows.map((r) => ({
        id: r.id,
        label: r.label,
        hostname: r.hostname,
        platform: r.platform,
        lastIp: r.last_ip,
        lastSeenAt: r.last_seen_at,
        createdAt: r.created_at,
        lastSeq: r.last_seq,
        online: online.has(r.id),
        synced: r.last_seq >= serverSeq,
        pendingAction: (r.pending_action as 'logout' | 'data' | null) ?? null,
      })),
    };
  });

  const queueAction = async (req: FastifyRequest, reply: FastifyReply, action: 'logout' | 'data') => {
    const u = req.user.sub;
    const { id } = req.params as { id: string };
    if (!await ownStmt.first(id, u)) return reply.code(404).send({ error: 'device not found' });
    await transaction(async () => {
      await setPending.write(action, Date.now(), id, u);
      await revoke(u, id);
    })();
    if (registry.sendToDevice(u, id, JSON.stringify({ t: 'wipe', mode: action }))) {
      await clearPending.write(id, u);
    }
    registry.disconnect({ userId: u, deviceId: id });
    return { ok: true, queued: action };
  };

  app.post('/api/devices/:id/logout', { preHandler: [app.authenticate] }, async (req, reply) =>
    await queueAction(req, reply, 'logout'),
  );
  app.post('/api/devices/:id/wipe', { preHandler: [app.authenticate] }, async (req, reply) =>
    await queueAction(req, reply, 'data'),
  );

  app.delete('/api/devices/:id', { preHandler: [app.authenticate] }, async (req, reply) => {
    const u = req.user.sub;
    const { id } = req.params as { id: string };
    if (!await ownStmt.first(id, u)) return reply.code(404).send({ error: 'device not found' });
    await transaction(async () => {
      await delStmt.write(id, u);
      await revoke(u, id);
    })();
    registry.disconnect({ userId: u, deviceId: id });
    return { ok: true };
  });
}
