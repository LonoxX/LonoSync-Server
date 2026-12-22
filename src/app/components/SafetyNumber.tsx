import { useEffect, useState } from 'react';
import { safetyNumber } from '../lib/trust';
import { t } from '../i18n';

export function SafetyNumber({ ownPub, pubKey, name }: { ownPub: string | null; pubKey: string | null | undefined; name: string }) {
  const [open, setOpen] = useState(false);
  const [num, setNum] = useState<string | null>(null);
  useEffect(() => {
    setNum(null);
    if (!open || !ownPub || !pubKey) return;
    let alive = true;
    safetyNumber(ownPub, pubKey)
      .then((n) => alive && setNum(n))
      .catch(() => alive && setNum(t('safety.unreadable')));
    return () => {
      alive = false;
    };
  }, [open, ownPub, pubKey]);
  if (!pubKey) return null;
  return (
    <span className="basis-full text-xs text-muted-foreground">
      <button
        type="button"
        className="underline underline-offset-2 hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {t('safety.with', { name })}
      </button>
      {open && (
        <span className="mt-1 block">
          {ownPub ? (
            <>
              <span className="select-all font-mono text-sm tracking-wide text-foreground">{num ?? '…'}</span>
              <span className="block">
                {t('safety.compare')}
              </span>
            </>
          ) : (
            t('safety.locked')
          )}
        </span>
      )}
    </span>
  );
}
