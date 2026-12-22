import { statement, transaction } from '../db/client';

export interface Session { sub: string; iat?: number; issuedMs: number; sid: string; exp: number; generation: number }
export function sessionKey(s: Session): string {
  return s.sid;
}
export async function revoked(s: Session): Promise<boolean> {
  return !!await statement('SELECT 1 FROM device_sessions WHERE session_id = $1 AND revoked').first(sessionKey(s));
}
export const bind = transaction(async (s: Session, device: string) => {
  await statement('DELETE FROM device_sessions WHERE expires <= $1').write(Math.floor(Date.now() / 1000));
  await statement('INSERT INTO device_sessions(session_id,user_id,device_id,expires) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING')
    .write(sessionKey(s), s.sub, device, s.exp);
  if (device) {
    await statement(`UPDATE device_sessions SET device_id=$1
      WHERE session_id=$2 AND user_id=$3 AND device_id='' AND NOT revoked`).write(device, s.sid, s.sub);
  }
  if (!await statement('SELECT 1 FROM device_sessions WHERE session_id=$1 AND user_id=$2 AND device_id=$3 AND NOT revoked')
    .first(sessionKey(s), s.sub, device)) throw Error('session unavailable');
});
export async function revoke(user: string, device: string): Promise<void> {
  await statement('UPDATE device_sessions SET revoked=true WHERE user_id=$1 AND device_id=$2').write(user, device);
}

export async function revokeSession(s: Session): Promise<void> {
  await statement(`INSERT INTO device_sessions(session_id,user_id,device_id,expires,revoked)
    VALUES ($1,$2,$3,$4,true) ON CONFLICT(session_id) DO UPDATE SET revoked=true`)
    .write(sessionKey(s), s.sub, 'logout', s.exp);
}
