import { setTimeout as delay } from 'node:timers/promises';
import { bind, sessionKey, revoked, type Session } from '../auth/sessions';
import { validFrame } from './validate';
import type { FastifyInstance } from 'fastify';
import type { ClientMessage, ServerMessage } from '../shared/protocol';
import * as registry from './registry';
import { commit } from './commit';
import { changesSince } from '../sync/syncCheck';
import { canAccessShare } from '../sync/scope';
import { statement } from '../db/client';
import { loginStillValid } from '../auth/jwt';

const COMMIT_BURST = 2000;
const COMMIT_RATE = 100;
const MAX_QUEUED_BYTES = 16 * 1024 * 1024;
const budgets = new Map<string, { tokens: number; at: number }>();
export async function commitBudget(userId: string, signal: AbortSignal): Promise<void> {
  const now = Date.now();
  const b = budgets.get(userId) ?? { tokens: COMMIT_BURST, at: now };
  b.tokens = Math.min(COMMIT_BURST, b.tokens + ((now - b.at) / 1000) * COMMIT_RATE);
  b.at = now;
  b.tokens -= 1;
  budgets.set(userId, b);
  if (budgets.size > 10000) {
    for (const [k, v] of budgets) if (v.tokens + ((now - v.at) / 1000) * COMMIT_RATE >= COMMIT_BURST) budgets.delete(k);
  }
  if (b.tokens < 0) {
    try {
      await delay((-b.tokens / COMMIT_RATE) * 1000, undefined, { signal });
    } catch (err) {
      if (!signal.aborted) throw err;
    }
  }
}

const getCounter = statement('SELECT seq FROM counters WHERE user_id = $1');
const upsertDevice = statement(`
  INSERT INTO devices (id, user_id, label, hostname, platform, last_ip, last_seq, last_seen_at, created_at)
  VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $7)
  ON CONFLICT(user_id, id) DO UPDATE SET
    last_seen_at = $7,
    label = $3,
    hostname = COALESCE($4, devices.hostname),
    platform = COALESCE($5, devices.platform),
    last_ip = COALESCE($6, devices.last_ip)
`, ["id", "user_id", "label", "hostname", "platform", "last_ip", "now"]);
const updateDeviceSeq = statement('UPDATE devices SET last_seq = GREATEST(last_seq, $1), last_seen_at = $2 WHERE id = $3 AND user_id = $4');
const upsertScopeCursor = statement(`
  INSERT INTO scope_cursors (scope_id, device_id, user_id, last_seq, updated_at)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT(scope_id, device_id, user_id) DO UPDATE SET last_seq = GREATEST(scope_cursors.last_seq, $4), updated_at = $5
`, ["scope_id", "device_id", "user_id", "seq", "now"]);
const getPending = statement('SELECT pending_action FROM devices WHERE id = $1 AND user_id = $2');
const clearPending = statement('UPDATE devices SET pending_action = NULL WHERE id = $1 AND user_id = $2');
const getRevokedBefore = statement('SELECT revoked_before FROM devices WHERE id = $1 AND user_id = $2');

const AUTH_TIMEOUT_MS = 5000;

export function registerWs(app: FastifyInstance): void {
  app.register(async (f) => {
    f.get('/ws', { websocket: true, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, (socket, req) => {
      const remoteIp = req.ip ?? null;
      let userId: string | null = null;
      let deviceId: string | null = null;
      let scopeId: string | null = null;
      let scopeKey: string | null = null;
      let isShare = false;
      let conn: registry.WsConn | null = null;
      let expiry: NodeJS.Timeout | undefined;
      let authenticated = false;
      const send = (m: ServerMessage) => socket.send(JSON.stringify(m));

      const authTimer = setTimeout(() => {
        if (!userId) {
          try {
            socket.close();
          } catch {
          }
        }
      }, AUTH_TIMEOUT_MS);

      let alive = true;
      socket.on('pong', () => {
        alive = true;
      });
      const heartbeat = setInterval(() => {
        if (!alive) {
          try {
            socket.terminate();
          } catch {
          }
          clearInterval(heartbeat);
          return;
        }
        alive = false;
        try {
          socket.ping();
        } catch {
        }
      }, 30000);

      let closed = false;
      const lifetime = new AbortController();
      let windowStart = Date.now();
      let checks = 0;
      async function waitForDrain(): Promise<boolean> {
        const deadline = Date.now() + 10_000;
        while (!closed && socket.readyState === socket.OPEN) {
          if (socket.bufferedAmount <= 8 * 1024 * 1024) return true;
          if (Date.now() >= deadline) {
            socket.close(1008, 'sync buffer timeout');
            return false;
          }
          await delay(50);
        }
        return false;
      }
      let pending = Promise.resolve();
      let queued = 0;
      const handle = async (raw: Buffer) => {
        if (closed || socket.readyState !== socket.OPEN) return;
        let msg: ClientMessage;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          send({ t: 'error', code: 'bad-op', message: 'invalid JSON' });
          return;
        }

        if (!validFrame(msg)) return socket.close(1008, 'invalid message');
        if (msg.t === 'auth') {
          if (conn && scopeKey) {
            registry.remove(scopeKey, conn);
            return socket.close(1008, 'already authenticated');
          }
          try {
            const payload = app.jwt.verify<Session>(msg.jwt);
            if (!await loginStillValid(payload)) throw new Error('login revoked');
            const scopeReq = (msg as { scope?: unknown }).scope;
            {
              const revokedBefore = (await getRevokedBefore.first(msg.deviceId, payload.sub) as { revoked_before: number | null } | undefined)
                ?.revoked_before;
              if (revokedBefore != null && payload.issuedMs <= revokedBefore) {
                const pending = (await getPending.first(msg.deviceId, payload.sub) as { pending_action: string | null } | undefined)
                  ?.pending_action;
                if (!scopeReq && (pending === 'logout' || pending === 'data')) {
                  send({ t: 'wipe', mode: pending });
                  await clearPending.write(msg.deviceId, payload.sub);
                }
                throw new Error('device logged out');
              }
            }
            userId = payload.sub;
            deviceId = msg.deviceId;
            const scope = (msg as { scope?: unknown }).scope;
            if (typeof scope === 'string' && scope) {
              if (!await canAccessShare(scope, userId)) {
                send({ t: 'auth-fail', reason: 'not a member of this share' });
                try {
                  socket.close();
                } catch {
                }
                return;
              }
              scopeId = scope;
              scopeKey = `share:${scope}`;
              isShare = true;
            } else {
              scopeId = userId;
              scopeKey = userId;
            }
            await bind(payload, deviceId);
            const now = Date.now();
            if (!isShare) {
              const result = await upsertDevice.write({
                id: deviceId,
                user_id: userId,
                label: msg.deviceLabel ?? null,
                hostname: msg.hostname ?? null,
                platform: msg.platform ?? null,
                last_ip: remoteIp,
                now,
              });
              if (!result.changes) throw Error('device unavailable');
            }
            if (closed || socket.readyState !== socket.OPEN) return;
            conn = { session: sessionKey(payload), close: () => { lifetime.abort(); closed = true; socket.close(); }, socket: { send: (d: string) => {
              if (!authenticated || closed) throw Error('socket unavailable');
              socket.send(d);
            } }, deviceId, userId };
            if (!registry.add(scopeKey, conn)) return socket.close(1008, 'socket limit');
            // Recheck after registry.add to catch revocations during the handshake.
            if (!await loginStillValid(payload) || await revoked(payload) ||
                (isShare && !await canAccessShare(scopeId, userId))) throw Error('access revoked');
            if (closed) return;
            if (payload.exp) {
              const end = payload.exp * 1000;
              const expire = () => {
                if (closed) return;
                const remaining = end - Date.now();
                if (remaining > 0) expiry = setTimeout(expire, Math.min(remaining, 2147483647));
                else conn?.close();
              };
              expire();
            }
            const c = await getCounter.first(scopeId) as { seq: number } | undefined;
            if (closed) return;
            authenticated = true;
            send({ t: 'auth-ok', userId, serverSeq: c?.seq ?? 0 });

            if (!isShare) {
              const pending = (await getPending.first(deviceId, userId) as { pending_action: string | null } | undefined)
                ?.pending_action;
              if (pending === 'logout' || pending === 'data') {
                send({ t: 'wipe', mode: pending });
                await clearPending.write(deviceId, userId);
              }
            }
          } catch {
            closed = true;
            if (scopeKey && conn) registry.remove(scopeKey, conn);
            send({ t: 'auth-fail', reason: 'invalid token' });
            try {
              socket.close();
            } catch {
            }
          }
          return;
        }

        if (!authenticated || !userId || !deviceId || !scopeId || !scopeKey) {
          send({ t: 'error', code: 'unauthorized' });
          return;
        }

        // Check every message so share revocations take effect immediately.
        if (isShare && !await canAccessShare(scopeId, userId)) {
          send({ t: 'auth-fail', reason: 'not a member of this share' });
          try {
            socket.close();
          } catch {
          }
          return;
        }

        switch (msg.t) {
          case 'ping':
            send({ t: 'pong' });
            return;

          case 'sync-check': {
            if (Date.now() - windowStart >= 60_000) {
              windowStart = Date.now();
              checks = 0;
            }
            if (++checks > 30) return socket.close(1008, 'sync-check limit');
            const BATCH = 500;
            let from = msg.lastSeq;
            for (;;) {
              if (!await waitForDrain()) return;
              const changes = await changesSince(scopeId, from, BATCH);
              if (!await waitForDrain()) return;
              const toSeq = changes.length ? changes[changes.length - 1].seq : from;
              const done = changes.length < BATCH;
              send({ t: 'sync-batch', fromSeq: from, toSeq, changes, done });
              if (done) return;
              from = toSeq;
            }
          }

          case 'ack':
            if (!isShare) await updateDeviceSeq.write(msg.seq, Date.now(), deviceId, userId);
            else await upsertScopeCursor.write({ scope_id: scopeId, device_id: deviceId, user_id: userId, seq: msg.seq, now: Date.now() });
            return;

          case 'file-change': {
            await commitBudget(userId, lifetime.signal);
            if (closed || socket.readyState !== socket.OPEN) return;
            if (isShare && !await canAccessShare(scopeId, userId)) return;
            const replyPathId = msg.op === 'rename' ? msg.newPathId : msg.pathId;
            if (msg.metaBlob && Buffer.byteLength(msg.metaBlob) > 65536) {
              send({ t: 'error', code: 'meta-too-large', pathId: replyPathId });
              return;
            }
            const res = await commit({
              userId: scopeId,
              deviceId,
              // Only the verified JWT may supply the actor identity.
              authorId: userId,
              op: msg.op,
              pathId: msg.op === 'rename' ? undefined : msg.pathId,
              oldPathId: msg.op === 'rename' ? msg.oldPathId : undefined,
              newPathId: msg.op === 'rename' ? msg.newPathId : undefined,
              baseRev: msg.baseRev,
              metaBlob: msg.metaBlob,
              chunkIds: msg.chunkIds,
              size: msg.size,
              mtimeHint: msg.mtimeHint,
            });

            if (!res.ok && res.conflict) {
              send({
                t: 'conflict',
                pathId: res.pathId,
                currentRev: res.current.rev,
                metaBlob: res.current.metaBlob,
                chunkIds: res.current.chunkIds,
                size: res.current.size,
              });
              return;
            }
            if (!res.ok) {
              send({ t: 'error', code: res.error, pathId: replyPathId, missing: res.missing });
              return;
            }
            send({ t: 'committed', pathId: res.pathId, rev: res.rev, seq: res.seq });
            if (res.broadcast) registry.broadcast(scopeKey, deviceId, JSON.stringify({ t: 'change', ...res.broadcast }), userId);
            return;
          }
        }
      };

      socket.on('message', (raw: Buffer) => {
        queued += raw.length;
        if (queued > MAX_QUEUED_BYTES) {
          closed = true;
          socket.close(1008, 'too many pending messages');
          return;
        }
        pending = pending.then(() => handle(raw)).finally(() => { queued -= raw.length; }).catch((err) => {
          req.log.error({ err }, 'WebSocket message failed');
          closed = true;
          socket.close(1011, 'message processing failed');
        });
      });

      socket.on('close', () => {
        closed = true;
        lifetime.abort();
        clearTimeout(expiry);
        clearTimeout(authTimer);
        clearInterval(heartbeat);
        if (scopeKey && conn) registry.remove(scopeKey, conn);
      });
    });
  });
}
