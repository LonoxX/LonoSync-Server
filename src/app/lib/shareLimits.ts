import { locale, t, tn } from '../i18n';

export interface ShareLimits {
  maxViews: number | null;
  expiresAt: number | null;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MAX_VIEWS = 1_000_000;
export const MAX_LIFETIME = 365 * DAY;

export const VIEW_OPTIONS: { value: string; text: () => string }[] = [
  { value: 'unlimited', text: () => t('limits.unlimited') },
  ...[1, 5, 10, 25].map((n) => ({ value: String(n), text: () => viewCountText(n) })),
  { value: 'custom', text: () => t('limits.custom') },
];
export const EXPIRY_OPTIONS: { value: string; text: () => string; duration?: number }[] = [
  { value: 'never', text: () => t('limits.never') },
  { value: '1h', text: () => t('limits.hour'), duration: HOUR },
  { value: '1d', text: () => t('limits.day'), duration: DAY },
  { value: '7d', text: () => t('limits.days', { count: 7 }), duration: 7 * DAY },
  { value: '30d', text: () => t('limits.days', { count: 30 }), duration: 30 * DAY },
  { value: 'date', text: () => t('limits.date') },
];

export function viewCountText(n: number): string {
  return tn('views.one', 'views.many', n, { count: n.toLocaleString(locale()) });
}

export function viewsFrom(choice: string, custom: string): number | null | string {
  if (choice === 'unlimited') return null;
  const raw = choice === 'custom' ? custom.trim() : choice;
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_VIEWS) return t('limits.badNumber');
  return n;
}

// date comes from <input type="datetime-local"> (local time).
export function expiryFrom(choice: string, date: string, now: number): number | null | string {
  if (choice === 'never') return null;
  const duration = EXPIRY_OPTIONS.find((o) => o.value === choice)?.duration;
  if (duration) return now + duration;
  const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(date) ? new Date(date).getTime() : NaN;
  if (Number.isNaN(ms)) return t('limits.pickDate');
  if (ms <= now + 60_000) return t('limits.tooSoon');
  if (ms > now + MAX_LIFETIME) return t('limits.tooLate');
  return ms;
}

export type LimitState = 'active' | 'expired' | 'used-up';
export function limitState(s: ShareLimits & { viewCount: number }, now: number): LimitState {
  if (s.expiresAt !== null && s.expiresAt <= now) return 'expired';
  if (s.maxViews !== null && s.viewCount >= s.maxViews) return 'used-up';
  return 'active';
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function viewsText(s: { viewCount: number; maxViews: number | null }): string {
  if (s.maxViews !== null) return tn('views.ofOne', 'views.ofMany', s.maxViews, { count: s.viewCount.toLocaleString(locale()), max: s.maxViews.toLocaleString(locale()) });
  return viewCountText(s.viewCount);
}

export function limitsText(s: ShareLimits & { viewCount: number }, now: number): string {
  const parts = [viewsText(s)];
  const state = limitState(s, now);
  if (state === 'expired') parts.push(t('limits.expiredOn', { date: formatTime(s.expiresAt!) }));
  else if (state === 'used-up') parts.push(t('limits.usedUp'));
  else if (s.expiresAt !== null) parts.push(t('limits.validUntilDate', { date: formatTime(s.expiresAt) }));
  return parts.join(' · ');
}

export function choicesFrom(l: ShareLimits): { views: string; custom: string; expiry: string; date: string } {
  const preset = l.maxViews === null ? 'unlimited' : VIEW_OPTIONS.some((o) => o.value === String(l.maxViews)) ? String(l.maxViews) : 'custom';
  return {
    views: preset,
    custom: preset === 'custom' ? String(l.maxViews) : '',
    expiry: l.expiresAt === null ? 'never' : 'date',
    date: l.expiresAt === null ? '' : localDateTime(l.expiresAt),
  };
}

export function localDateTime(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}
