import { useCallback, useEffect, useState } from 'react';
import {
  adminListUsers,
  adminUpdateUser,
  adminGetSettings,
  adminUpdateSettings,
  adminListInvites,
  adminCreateInvite,
  adminDeleteInvite,
  SessionExpired,
  type AdminUser,
  type Role,
  type AdminSettings,
  type Invite,
} from '../api';
import { humanBytesStr } from '../format';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { errorMessage } from '../lib/errors';
import { locale, t, tx } from '../i18n';

const GB = 1024 ** 3;
const toGbInput = (b: number | null): string => (b == null ? '' : String(+(b / GB).toFixed(3)));
const gbToBytes = (s: string): number | null => {
  const t = s.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * GB) : null;
};
const fmtQuota = (b: number): string => (b > 0 ? humanBytesStr(b) : t('common.unlimited'));

const ROLE_VARIANT: Record<Role, 'secondary' | 'default' | 'success'> = {
  user: 'secondary',
  premium: 'default',
  admin: 'success',
};

const selectCls =
  'h-9 rounded-md border border-input bg-background px-2 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

const errMsg = (e: unknown, fallback: string): string => errorMessage(e, fallback);

export function AdminPanel({ onSessionExpired }: { onSessionExpired?: () => void }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [defaults, setDefaults] = useState<AdminSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [u, d] = await Promise.all([adminListUsers(), adminGetSettings()]);
      setUsers(u.users);
      setDefaults(d);
    } catch (e) {
      if (e instanceof SessionExpired) onSessionExpired?.();
      else toast({ title: t('common.loadFailed'), description: errMsg(e, ''), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast, onSessionExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex flex-col">
      {defaults && <DefaultsCard defaults={defaults} onSaved={setDefaults} />}

      <InvitesCard />

      <Card className="md:grid-cols-1">
        <CardHeader>
          <CardTitle className="text-base">{t('admin.users')}</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2 px-1 py-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-2/3" />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('admin.colUser')}</TableHead>
                  <TableHead>{t('admin.colRole')}</TableHead>
                  <TableHead>{t('admin.colStorage')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('admin.colOverride')}</TableHead>
                  <TableHead className="text-right">{t('admin.colAction')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => (
                  <UserRow key={u.id} user={u} onSaved={load} />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function DefaultsCard({ defaults, onSaved }: { defaults: AdminSettings; onSaved: (d: AdminSettings) => void }) {
  const [user, setUser] = useState(toGbInput(defaults.defaultQuotaUser));
  const [premium, setPremium] = useState(toGbInput(defaults.defaultQuotaPremium));
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const save = async () => {
    setBusy(true);
    try {
      const d = await adminUpdateSettings({
        defaultQuotaUser: gbToBytes(user) ?? 0,
        defaultQuotaPremium: gbToBytes(premium) ?? 0,
      });
      setUser(toGbInput(d.defaultQuotaUser));
      setPremium(toGbInput(d.defaultQuotaPremium));
      onSaved(d);
      toast({ title: t('admin.limitsSaved'), variant: 'success' });
    } catch (e) {
      toast({ title: t('common.saveFailed'), description: errMsg(e, ''), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('admin.limits')}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {tx('admin.limitsHint', { zero: <strong className="font-medium text-foreground">{t('admin.zeroNoLimit')}</strong> })}
        </p>
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t('admin.roleUser')}</span>
            <Input
              className="w-32 tabular-nums"
              inputMode="decimal"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              placeholder="0"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t('admin.rolePremium')}</span>
            <Input
              className="w-32 tabular-nums"
              inputMode="decimal"
              value={premium}
              onChange={(e) => setPremium(e.target.value)}
              placeholder="0"
            />
          </label>
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? t('admin.saving') : t('common.save')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function InvitesCard() {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState('');
  const [maxUses, setMaxUses] = useState('1');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setInvites((await adminListInvites()).invites);
    } catch (e) {
      toast({ title: t('admin.invitesLoadFailed'), description: errMsg(e, ''), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    try {
      const n = Math.max(0, Math.trunc(Number(maxUses) || 0));
      await adminCreateInvite({ code: code.trim() || undefined, maxUses: n, note: note.trim() || undefined });
      setCode('');
      setNote('');
      setMaxUses('1');
      await load();
      toast({ title: t('admin.codeCreated'), variant: 'success' });
    } catch (e) {
      toast({ title: t('admin.createFailed'), description: errMsg(e, ''), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: string) => {
    const ok = await confirm({
      title: t('admin.deleteInviteTitle'),
      description: t('admin.deleteInviteBody', { code: c }),
      confirmLabel: t('common.delete'),
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await adminDeleteInvite(c);
      await load();
      toast({ title: t('admin.inviteDeleted'), variant: 'success' });
    } catch (e) {
      toast({ title: t('common.deleteFailed'), description: errMsg(e, ''), variant: 'destructive' });
    }
  };

  return (
    <Card className="md:grid-cols-1">
      <CardHeader>
        <CardTitle className="text-base">{t('admin.invites')}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {t('admin.invitesHint')}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t('admin.code')}</span>
            <Input
              className="w-44 font-mono"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={t('admin.codeAuto')}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t('admin.maxUses')}</span>
            <Input
              className="w-24 tabular-nums"
              inputMode="numeric"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
            />
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1.5">
            <span className="text-sm font-medium">{t('admin.note')}</span>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('admin.notePlaceholder')} />
          </label>
          <Button onClick={() => void create()} disabled={busy}>
            {busy ? t('common.creating') : t('admin.createCode')}
          </Button>
        </div>

        {loading ? (
          <div className="space-y-2 py-1">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
          </div>
        ) : invites.length === 0 ? (
          <div className="px-1 py-2 text-sm text-muted-foreground">{t('admin.noInvites')}</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('admin.code')}</TableHead>
                <TableHead>{t('admin.colUsed')}</TableHead>
                <TableHead className="hidden md:table-cell">{t('admin.note')}</TableHead>
                <TableHead className="text-right">{t('admin.colAction')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invites.map((inv) => {
                const exhausted = inv.maxUses > 0 && inv.uses >= inv.maxUses;
                return (
                  <TableRow key={inv.code}>
                    <TableCell className="font-mono">{inv.code}</TableCell>
                    <TableCell>
                      <Badge variant={exhausted ? 'destructive' : 'secondary'}>
                        {inv.uses} / {inv.maxUses === 0 ? '∞' : inv.maxUses}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden tabular-nums text-xs text-muted-foreground md:table-cell">
                      {inv.note || ''}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive hover:bg-destructive hover:text-destructive-foreground"
                        onClick={() => void remove(inv.code)}
                      >
                        {t('common.delete')}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function UserRow({ user, onSaved }: { user: AdminUser; onSaved: () => void | Promise<void> }) {
  const [role, setRole] = useState<Role>(user.role);
  const [override, setOverride] = useState(toGbInput(user.quotaBytes));
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const [grace, setGrace] = useState<'extend' | 'remove'>();
  const dirty = !!grace || role !== user.role || override !== toGbInput(user.quotaBytes);

  const save = async () => {
    setBusy(true);
    try {
      await adminUpdateUser(user.id, { grace, role, ...(override !== toGbInput(user.quotaBytes) && { quotaBytes: gbToBytes(override) }) });
      setGrace(undefined);
      await onSaved();
      toast({ title: t('admin.userSaved', { name: user.username }), variant: 'success' });
    } catch (e) {
      toast({ title: t('common.saveFailed'), description: errMsg(e, ''), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2">
          <span className="font-medium">@{user.username}</span>
          <Badge variant={ROLE_VARIANT[user.role]}>{user.role}</Badge>
        </div>
        <div className="mt-0.5 tabular-nums text-xs text-muted-foreground">
          {t('admin.userStats', { files: user.fileCount.toLocaleString(locale()), devices: user.deviceCount.toLocaleString(locale()) })}
        </div>
      </TableCell>
      <TableCell>
        <select className={selectCls} aria-label={t('admin.roleOf', { name: user.username })} value={role} onChange={(e) => setRole(e.target.value as Role)}>
          <option value="user">user</option>
          <option value="premium">premium</option>
          <option value="admin">admin</option>
        </select>
      </TableCell>
      <TableCell className="tabular-nums text-xs text-muted-foreground">
        {t('admin.usage', { used: humanBytesStr(user.usedBytes), quota: fmtQuota(user.effectiveQuota) })}
        {user.metaBytes != null && <div>{t('common.metadata', { size: humanBytesStr(user.metaBytes) })}</div>}
        {user.quotaGraceUntil != null && (
          <div className="mt-1 whitespace-normal">
            {t(user.quotaGraceUntil > Date.now() ? 'admin.graceUntil' : 'admin.graceExpired', { size: humanBytesStr(user.quotaGraceBytes), date: new Date(user.quotaGraceUntil).toLocaleString(locale()) })}
            <select aria-label={t('admin.graceFor', { name: user.username })} disabled={busy} className="block bg-background"
              value={grace ?? ''} onChange={(e) => setGrace(e.target.value === 'extend' ? 'extend' : e.target.value === 'remove' ? 'remove' : undefined)}>
              <option value="">{t('admin.graceKeep')}</option>
              <option value="extend">{t('admin.graceExtend')}</option>
              <option value="remove">{t('admin.graceRemove')}</option>
            </select>
          </div>
        )}
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <Input
          className="w-24 tabular-nums"
          inputMode="decimal"
          value={override}
          onChange={(e) => setOverride(e.target.value)}
          placeholder={t('admin.overridePlaceholder')}
          aria-label={t('admin.overrideFor', { name: user.username })}
        />
      </TableCell>
      <TableCell className="text-right">
        <Button
          size="sm"
          variant={dirty ? 'default' : 'outline'}
          disabled={busy || !dirty}
          onClick={() => void save()}
          className={cn(!dirty && 'opacity-60')}
        >
          {busy ? '…' : t('common.save')}
        </Button>
      </TableCell>
    </TableRow>
  );
}
