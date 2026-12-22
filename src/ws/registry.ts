export interface WsConn {
  socket: { send: (data: string) => void };
  close: () => void;
  session?: string;
  deviceId: string;
  userId: string;
}

const byUser = new Map<string, Set<WsConn>>();

const configuredLimit = Number(process.env.MAX_SOCKETS_PER_USER);
const socketLimit = Number.isSafeInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 64;
const counts = new Map<string, number>();
export function add(userId: string, conn: WsConn): boolean {
  const count = counts.get(conn.userId) ?? 0;
  if (count >= socketLimit) return false;
  let set = byUser.get(userId);
  if (!set) {
    set = new Set();
    byUser.set(userId, set);
  }
  if (!set.has(conn)) counts.set(conn.userId, count + 1);
  set.add(conn);
  return true;
}

export function remove(userId: string, conn: WsConn): void {
  const set = byUser.get(userId);
  if (!set) return;
  if (!set.delete(conn)) return;
  const count = counts.get(conn.userId)! - 1;
  if (count) counts.set(conn.userId, count);
  else counts.delete(conn.userId);
  if (set.size === 0) byUser.delete(userId);
}

export function onlineDeviceIds(userId: string): Set<string> {
  const ids = new Set<string>();
  const set = byUser.get(userId);
  if (set) for (const conn of set) ids.add(conn.deviceId);
  return ids;
}

export function sendToDevice(userId: string, deviceId: string, payload: string): boolean {
  const set = byUser.get(userId);
  if (!set) return false;
  let sent = false;
  for (const conn of set) {
    if (conn.deviceId !== deviceId) continue;
    try {
      conn.socket.send(payload);
      sent = true;
    } catch {
    }
  }
  return sent;
}

export function sendToShareMember(shareId: string, userId: string, payload: string): void {
  const set = byUser.get(`share:${shareId}`);
  if (!set) return;
  for (const conn of set) {
    if (conn.userId !== userId) continue;
    try {
      conn.socket.send(payload);
    } catch {
    }
  }
}

export function broadcast(userId: string, originDeviceId: string, payload: string, originUserId?: string): void {
  const set = byUser.get(userId);
  if (!set) return;
  for (const conn of set) {
    if (conn.deviceId === originDeviceId && (!originUserId || conn.userId === originUserId)) continue;
    try {
      conn.socket.send(payload);
    } catch {
    }
  }
}

export function disconnect(filter: { session?: string; userId?: string; deviceId?: string; shareId?: string }): void {
  for (const [key, connections] of byUser) {
    if (filter.shareId && key !== 'share:' + filter.shareId) continue;
    for (const conn of connections) {
      if (filter.userId && conn.userId !== filter.userId) continue;
      if (filter.session && conn.session !== filter.session) continue;
      if (filter.deviceId && conn.deviceId !== filter.deviceId) continue;
      remove(key, conn);
      try {
        conn.close();
      } catch {
      }
    }
  }
}
