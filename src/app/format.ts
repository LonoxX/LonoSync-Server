import { locale, t } from './i18n';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

function humanBytes(n: number): { value: string; unit: string } {
  if (!n || n <= 0) return { value: '0', unit: 'B' };
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), UNITS.length - 1);
  const v = n / Math.pow(1024, i);
  const digits = i === 0 || v >= 100 ? 0 : 1;
  const value = v.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return { value, unit: UNITS[i] };
}

export function humanBytesStr(n: number): string {
  const { value, unit } = humanBytes(n);
  return `${value} ${unit}`;
}

export function relativeTime(ms: number | null): string {
  if (!ms) return t('time.never');
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return t('time.now');
  const m = Math.round(s / 60);
  if (m < 60) return t('time.minutes', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('time.hours', { n: h });
  const d = Math.round(h / 24);
  if (d < 30) return t('time.days', { n: d });
  const mo = Math.round(d / 30);
  if (mo < 12) return t('time.months', { n: mo });
  return t('time.years', { n: Math.round(mo / 12) });
}

export function formatDate(ms: number): string {
  if (!ms) return '-';
  return new Date(ms).toLocaleDateString(locale(), { day: '2-digit', month: 'short', year: 'numeric' });
}

export function quotaWarning(data: Pick<import('../shared/protocol').UsageResponse,
  'quotaBytes' | 'usedBytes' | 'quotaGraceUntil' | 'quotaGraceBytes'>): string {
  if (!data.quotaBytes || data.usedBytes < data.quotaBytes) return '';
  const grace = data.quotaGraceUntil ?? 0;
  if (grace <= Date.now()) return t('quota.full');
  const extra = data.quotaGraceBytes ?? 0;
  if (data.usedBytes >= data.quotaBytes + extra) return t('quota.graceFull');
  return t('quota.grace', { size: humanBytesStr(extra), date: new Date(grace).toLocaleString(locale()) });
}
