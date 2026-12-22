import { useEffect, useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { choicesFrom, EXPIRY_OPTIONS, expiryFrom, localDateTime, VIEW_OPTIONS, viewCountText, viewsFrom, type ShareLimits } from '../lib/shareLimits';
import { locale, t } from '../i18n';

const selectCls =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

export function ShareLimitsDialog({ title, initial, viewCount, onSave, onClose }: {
  title: string;
  initial: ShareLimits;
  viewCount: number;
  // Returns an error message if saving fails; the dialog then stays open.
  onSave: (limits: ShareLimits) => Promise<string | null>;
  onClose: () => void;
}) {
  const [start] = useState(() => choicesFrom(initial));
  const [views, setViews] = useState(start.views);
  const [custom, setCustom] = useState(start.custom);
  const [expiry, setExpiry] = useState(start.expiry);
  const [date, setDate] = useState(start.date);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>('select')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab') {
        const nodes = dialogRef.current?.querySelectorAll<HTMLElement>('select, input, button:not([disabled])');
        if (!nodes || nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, []);

  const chosenViews = viewsFrom(views, custom);
  const usedUpAtOnce = typeof chosenViews === 'number' && chosenViews <= viewCount;

  const save = async () => {
    const maxViews = viewsFrom(views, custom);
    if (typeof maxViews === 'string') return setError(maxViews);
    const expiresAt = expiryFrom(expiry, date, Date.now());
    if (typeof expiresAt === 'string') return setError(expiresAt);
    setSaving(true);
    const problem = await onSave({ maxViews, expiresAt });
    setSaving(false);
    if (problem) setError(problem);
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto p-4">
      <div className="fixed inset-0 bg-background/70 backdrop-blur-xs" onClick={() => close.current()} aria-hidden />
      <Card ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="limits-title" className="relative z-10 w-full min-w-0 max-w-md p-6">
        <h2 id="limits-title" className="text-base font-semibold tracking-tight [overflow-wrap:anywhere]">{t('limits.title', { title })}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {t('limits.intro', { views: viewCountText(viewCount) })}
        </p>
        <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="space-y-1.5">
            <Label htmlFor="limits-views">{t('limits.views')}</Label>
            <select id="limits-views" className={selectCls} value={views} onChange={(e) => { setViews(e.target.value); setError(null); }}>
              {VIEW_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.text()}</option>)}
            </select>
            {views === 'custom' && (
              <Input aria-label={t('limits.viewCount')} inputMode="numeric" value={custom} placeholder={t('limits.viewPlaceholder')} onChange={(e) => { setCustom(e.target.value); setError(null); }} />
            )}
            {usedUpAtOnce && (
              <p className="text-xs text-muted-foreground">{t('limits.usedUpNow', { times: viewCount === 1 ? t('limits.once') : t('limits.times', { count: viewCount.toLocaleString(locale()) }) })}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="limits-time">{t('limits.validity')}</Label>
            <select id="limits-time" className={selectCls} value={expiry} onChange={(e) => {
              setExpiry(e.target.value);
              if (e.target.value === 'date' && !date) setDate(localDateTime(Date.now() + 7 * 86_400_000));
              setError(null);
            }}>
              {EXPIRY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.text()}</option>)}
            </select>
            {expiry === 'date' && (
              <Input aria-label={t('limits.validUntil')} type="datetime-local" value={date} onChange={(e) => { setDate(e.target.value); setError(null); }} />
            )}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('limits.copyHint')}
          </p>
          {error && <div className="text-sm text-destructive" role="alert">{error}</div>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => close.current()}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? t('limits.saving') : t('common.save')}</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
