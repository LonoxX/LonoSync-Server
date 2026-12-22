import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Tile, Icon, type IconName } from '../components/Icon';
import {
  getUsage,
  getDevices,
  logoutDevice,
  wipeDevice,
  removeDevice,
  listMyNoteShares,
  listMyFolderShares,
  listIncomingFolderShares,
  type IncomingFolderShare,
  SessionExpired,
} from '../api';
import { navigate } from '../router';
import type { UsageResponse, DeviceInfo } from '../../shared/protocol';
import { PageHeader } from '../components/PageHeader';
import { humanBytesStr, quotaWarning, relativeTime } from '../format';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { ActionMenu } from '@/components/ui/action-menu';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { cn } from '@/lib/utils';
import { toRows, type DeviceRow } from '../lib/devices';
import { Invitations } from '../components/Invitations';
import { errorMessage } from '../lib/errors';
import { locale, t, tn } from '../i18n';

export function Dashboard({ onLogout }: { onLogout: () => void }) {
  const [data, setData] = useState<UsageResponse | null>(null);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [shareCounts, setShareCounts] = useState<ShareCounts | null>(null);
  const [incomingShares, setIncomingShares] = useState<IncomingFolderShare[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [u, d] = await Promise.all([getUsage(), getDevices()]);
      setData(u);
      setDevices(d.devices);
      const [notes, mine, incoming] = await Promise.allSettled([
        listMyNoteShares(),
        listMyFolderShares(),
        listIncomingFolderShares(),
      ]);
      setShareCounts({
        notes: notes.status === 'fulfilled' ? notes.value.shares.length : null,
        folders: mine.status === 'fulfilled' ? mine.value.shares.length : null,
        incoming: incoming.status === 'fulfilled' ? incoming.value.shares.length : null,
      });
      setIncomingShares(incoming.status === 'fulfilled' ? incoming.value.shares : []);
    } catch (e) {
      if (e instanceof SessionExpired) {
        onLogout();
        return;
      }
      setError(errorMessage(e, t('common.loadError')));
    } finally {
      setLoading(false);
    }
  }, [onLogout]);

  useEffect(() => {
    void load();
  }, [load]);

  const deviceAction = async (ids: string | string[], action: 'logout' | 'wipe' | 'remove') => {
    const targets = Array.isArray(ids) ? ids : [ids];
    const prompts = {
      logout: {
        title: t('device.logoutTitle'),
        description: t('device.logoutBody'),
        confirmLabel: t('device.logout'),
        done: t('device.logoutDone'),
      },
      wipe: {
        title: t('device.wipeTitle'),
        description: t('device.wipeBody'),
        confirmLabel: t('device.wipeConfirm'),
        done: t('device.wipeDone'),
      },
      remove: {
        title: t('device.removeTitle'),
        description: t('device.removeBody'),
        confirmLabel: t('device.removeConfirm'),
        done: t('device.removeDone'),
      },
    }[action];
    if (!(await confirm({ title: prompts.title, description: prompts.description, confirmLabel: prompts.confirmLabel, variant: 'destructive' })))
      return;
    try {
      for (const id of targets) {
        if (action === 'logout') await logoutDevice(id);
        else if (action === 'wipe') await wipeDevice(id);
        else await removeDevice(id);
      }
      await load();
      toast({ title: prompts.done, variant: 'success' });
    } catch (e) {
      toast({ title: t('device.actionFailed'), description: errorMessage(e), variant: 'destructive' });
    }
  };

  const rows = toRows(devices);
  const apps = rows.filter((r) => r.platform !== 'Web');
  const behind = apps.filter((r) => !r.synced);
  const state: 'empty' | 'synced' | 'pending' = apps.length === 0 ? 'empty' : behind.length === 0 ? 'synced' : 'pending';
  const headline =
    state === 'empty'
      ? t('dash.noDevice')
      : state === 'synced'
        ? apps.length === 1
          ? t('dash.oneSynced')
          : t('dash.allSynced', { count: apps.length })
        : t(apps.length === 1 ? 'dash.waitingOne' : behind.length === 1 ? 'dash.waitingOneOfMany' : 'dash.waitingMany', { behind: behind.length, total: apps.length });
  const detail =
    state === 'empty'
      ? t('dash.noDeviceDetail')
      : state === 'synced'
        ? t('dash.syncedDetail')
        : t(behind.length === 1 ? 'dash.waitingDetailOne' : 'dash.waitingDetailMany', { names: behind.map((b) => b.label).join(', ') });

  return (
    <div>
      {data ? (
        <section className="mb-10 flex items-start gap-4 sm:items-center sm:gap-5" aria-live="polite">
          <Tile
            name={state === 'pending' ? 'pending' : state === 'synced' ? 'synced' : 'connect'}
            zone={state === 'pending' ? 'orange' : 'blue'}
            size="xl"
          />
          <div className="min-w-0">
            <h1 className="text-[clamp(1.6rem,3vw,2.4rem)] font-bold leading-[1.1] tracking-[-0.025em] text-balance">{headline}</h1>
            <p className="mt-1.5 text-[0.95rem] text-muted-foreground">{detail}</p>
          </div>
        </section>
      ) : (
        <PageHeader icon="overview" title={t('nav.dashboard')} />
      )}

      {error && (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span>{error}</span>
          <button className="font-medium underline underline-offset-2" type="button" onClick={() => void load()}>
            {t('dash.retry')}
          </button>
        </div>
      )}

      {!data && loading && (
        <div className="space-y-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      )}

      {data && (
        <div className="space-y-10">
          <Invitations shares={incomingShares} onChanged={() => void load()} onSessionExpired={onLogout} />

          <Figures data={data} shares={shareCounts} />

          <section aria-labelledby="devices-heading">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="devices-heading" className="text-lg font-bold tracking-[-0.01em]">{t('dash.devices')}</h2>
              <span className="text-sm text-muted-foreground">{tn('dash.deviceCountOne', 'dash.deviceCountMany', apps.length)}</span>
            </div>
            {rows.length === 0 ? (
              <div className="border border-border">
                <EmptyState
                  icon={<Icon name="laptop" />}
                  title={t('dash.noDevice')}
                  text={t('dash.setupHint', { origin: window.location.origin })}
                />
              </div>
            ) : (
              <div className="border border-border">
                <Table wrapperClassName="relative w-full">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="pl-4">{t('dash.colDevice')}</TableHead>
                      <TableHead className="hidden sm:table-cell">{t('dash.colState')}</TableHead>
                      <TableHead className="hidden md:table-cell">{t('dash.colConnection')}</TableHead>
                      <TableHead className="hidden lg:table-cell">{t('dash.colPlatform')}</TableHead>
                      <TableHead className="hidden xl:table-cell">{t('dash.colIp')}</TableHead>
                      <TableHead className="w-12"><span className="sr-only">{t('dash.colActions')}</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((d) => (
                      <DeviceRowView key={d.key} device={d} onAction={(a) => void deviceAction(d.ids, a)} />
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function platformIcon(platform: string | null): IconName {
  const p = (platform ?? '').toLowerCase();
  if (p === 'web') return 'web';
  if (p.includes('android') || p.includes('ios') || p.includes('iphone') || p.includes('ipad')) return 'phone';
  return 'laptop';
}

function DeviceRowView({ device: d, onAction }: { device: DeviceRow; onAction: (a: 'logout' | 'wipe' | 'remove') => void }) {
  const isWeb = d.platform === 'Web';
  return (
    <TableRow>
      <TableCell className="py-3.5 pl-4">
        <div className="flex items-center gap-3">
          <Icon name={platformIcon(d.platform)} className="size-[1.3rem] text-muted-foreground" />
          <div className="min-w-0 max-w-[calc(100vw-10rem)] sm:max-w-[16rem] xl:max-w-[24rem]">
            <div className="truncate font-semibold" title={d.label}>{d.label}</div>
            {d.detail && <div className="truncate text-xs text-muted-foreground">{d.detail}</div>}
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs sm:hidden">
              <SyncState d={d} isWeb={isWeb} />
              <Connection d={d} />
            </div>
          </div>
        </div>
        {d.pendingAction && (
          <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-destructive">
            <Icon name="warning" className="size-3.5" />
            {d.pendingAction === 'data' ? t('device.pendingWipe') : t('device.pendingLogout')}
          </div>
        )}
      </TableCell>
      <TableCell className="hidden sm:table-cell"><SyncState d={d} isWeb={isWeb} /></TableCell>
      <TableCell className="hidden md:table-cell"><Connection d={d} /></TableCell>
      <TableCell className="hidden text-muted-foreground lg:table-cell">{d.platform ?? t('device.unknownPlatform')}</TableCell>
      <TableCell className="hidden tabular-nums text-muted-foreground xl:table-cell">{d.lastIp ?? ''}</TableCell>
      <TableCell className="pr-3 text-right">
        <ActionMenu
          label={t('device.actionsFor', { name: d.label })}
          items={[
            { label: t('device.logout'), onSelect: () => onAction('logout') },
            { label: t('device.wipe'), destructive: true, onSelect: () => onAction('wipe') },
            { label: t('device.remove'), hidden: d.online, onSelect: () => onAction('remove') },
          ]}
        />
      </TableCell>
    </TableRow>
  );
}

function SyncState({ d, isWeb }: { d: DeviceRow; isWeb: boolean }) {
  if (isWeb) return <span className="text-muted-foreground">{t('device.web')}</span>;
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-medium', d.synced ? 'text-success' : 'text-admin')}>
      <Icon name={d.synced ? 'synced' : 'pending'} className="size-3.5" />
      {d.synced ? t('device.synced') : t('device.waiting')}
    </span>
  );
}

function Connection({ d }: { d: DeviceRow }) {
  return d.online ? (
    <span className="inline-flex items-center gap-1.5 text-foreground">
      <span className="size-2 rounded-full bg-success" aria-hidden />
      {t('device.online')}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <span className="size-2 rounded-full border border-muted-foreground" aria-hidden />
      {t('device.lastSeen', { time: relativeTime(d.lastSeenAt) })}
    </span>
  );
}

function EmptyState({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center px-6 py-8 text-center">
      <span className="mb-3 grid size-11 place-items-center rounded-sm border border-border text-foreground">{icon}</span>
      <div className="font-medium">{title}</div>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{text}</p>
    </div>
  );
}

interface ShareCounts {
  notes: number | null;
  folders: number | null;
  incoming: number | null;
}

function Figures({ data, shares }: { data: UsageResponse; shares: ShareCounts | null }) {
  const fmt = (v: number | null | undefined) => (v === null || v === undefined ? '–' : v.toLocaleString(locale()));
  const folders = shares && shares.folders !== null && shares.incoming !== null ? shares.folders + shares.incoming : null;
  const limited = data.quotaBytes > 0;
  const warning = quotaWarning(data);
  const pct = limited ? Math.min(100, Math.round((data.usedBytes / data.quotaBytes) * 100)) : 0;
  const cell = 'flex min-w-0 flex-col justify-start gap-3 px-3.5 py-4 text-left sm:px-5';
  const link = `${cell} transition-colors hover:bg-accent`;
  return (
    <div className="grid grid-cols-2 border border-border lg:grid-cols-4 [&>*]:border-border max-lg:[&>*:nth-child(-n+2)]:border-b max-lg:[&>*:nth-child(odd)]:border-r lg:[&>*:not(:last-child)]:border-r">
      <div className={cell}>
        <span className="text-sm text-muted-foreground">{t('dash.files')}</span>
        <span className="text-2xl sm:text-[1.75rem] font-bold leading-none tracking-[-0.02em] tabular-nums">{fmt(data.fileCount)}</span>
      </div>
      <div className={cell}>
        <span className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm text-muted-foreground">
          {t('dash.storage')}
          <span className="text-xs tabular-nums">{limited ? t('dash.of', { total: humanBytesStr(data.quotaBytes) }) : t('common.noLimit')}</span>
        </span>
        <span className="text-2xl sm:text-[1.75rem] font-bold leading-none tracking-[-0.02em] tabular-nums">{humanBytesStr(data.usedBytes)}</span>
        {data.metaBytes != null && <span className="text-xs">{t('common.metadata', { size: humanBytesStr(data.metaBytes) })}</span>}
        {warning && <span role="status" className="text-sm font-medium">{warning}</span>}
        <span className="text-xs text-muted-foreground">{t('dash.trashSpace')}</span>
        {limited && (
          <span className="block h-1.5 w-full bg-muted" role="meter" aria-label={t('dash.storageMeter')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <span className={cn('block h-full', pct >= 90 ? 'bg-admin' : 'bg-primary')} style={{ width: `${Math.max(pct, 1)}%` }} />
          </span>
        )}
      </div>
      <button type="button" className={link} onClick={() => navigate('collab')} aria-label={t('dash.noteLinksAria', { count: fmt(shares?.notes) })}>
        <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">{t('dash.noteLinks')}<Icon name="next" className="size-3.5" /></span>
        <span className="text-2xl sm:text-[1.75rem] font-bold leading-none tracking-[-0.02em] tabular-nums">{fmt(shares?.notes)}</span>
      </button>
      <button type="button" className={link} onClick={() => navigate('collab')} aria-label={t('dash.foldersAria', { count: fmt(folders) })}>
        <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">{t('dash.folders')}<Icon name="next" className="size-3.5" /></span>
        <span className="text-2xl sm:text-[1.75rem] font-bold leading-none tracking-[-0.02em] tabular-nums">{fmt(folders)}</span>
      </button>
    </div>
  );
}

