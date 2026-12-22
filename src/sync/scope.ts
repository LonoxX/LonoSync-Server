import { statement } from '../db/client';


export type ShareRole = 'owner' | 'editor';

const memberRoleStmt = statement(`SELECT role FROM folder_share_members WHERE share_id = $1 AND user_id = $2 AND status = 'accepted'`);

export async function memberRole(shareId: string, userId: string): Promise<ShareRole | null> {
  const row = await memberRoleStmt.first(shareId, userId) as { role: ShareRole } | undefined;
  return row?.role ?? null;
}

export async function canAccessShare(shareId: string, userId: string): Promise<boolean> {
  return await memberRole(shareId, userId) !== null;
}
