import type { DeviceInfo } from '../../shared/protocol';
import { locale, t } from '../i18n';

export interface DeviceRow {
  key: string;
  ids: string[];
  label: string;
  detail?: string;
  platform: string | null;
  lastIp: string | null;
  lastSeenAt: number | null;
  online: boolean;
  synced: boolean;
  pendingAction: DeviceInfo['pendingAction'];
}

const isWeb = (d: DeviceInfo): boolean => d.platform === 'Web';

export function toRows(devices: DeviceInfo[]): DeviceRow[] {
  const web = devices.filter(isWeb);
  const rows: DeviceRow[] = devices.filter((d) => !isWeb(d)).map((d) => ({
    key: d.id,
    ids: [d.id],
    label: d.label || d.hostname || t('device.unnamed'),
    detail: d.label ? (d.hostname ?? undefined) : undefined,
    platform: d.platform,
    lastIp: d.lastIp,
    lastSeenAt: d.lastSeenAt,
    online: d.online,
    synced: d.synced,
    pendingAction: d.pendingAction,
  }));

  if (web.length > 0) {
    const recent = [...web].sort((a, b) => (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0));
    const head = recent[0];
    const host = recent.find((d) => d.hostname)?.hostname;
    rows.push({
      key: 'web',
      ids: recent.map((d) => d.id),
      label: 'Browser',
      detail: [host, web.length > 1 ? t('device.sessions', { count: web.length.toLocaleString(locale()) }) : undefined].filter(Boolean).join(', ') || undefined,
      platform: 'Web',
      lastIp: recent.find((d) => d.lastIp)?.lastIp ?? null,
      lastSeenAt: head.lastSeenAt,
      online: web.some((d) => d.online),
      synced: web.every((d) => d.synced),
      pendingAction: recent.find((d) => d.pendingAction)?.pendingAction ?? null,
    });
  }
  return rows;
}
