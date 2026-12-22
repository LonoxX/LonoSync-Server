import { useCallback, useEffect, useRef, useState } from 'react';
import { logoutSession, getMe, SessionExpired, type Role } from '../api';
import { navigate, useHashRoute, type Route } from '../router';
import { Logo } from './Logo';
import { Tile, Icon, ZoneContext, type IconName, type Zone } from './Icon';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Dashboard } from '../pages/Dashboard';
import { Collab } from '../pages/Collab';
import { Settings } from '../pages/Settings';
import { Admin } from '../pages/Admin';
import { t, type MessageKey } from '../i18n';

interface NavItem {
  route: Route;
  label: MessageKey;
  icon: IconName;
  zone: Zone;
  adminOnly?: boolean;
}

const NAV: NavItem[] = [
  { route: 'dashboard', label: 'nav.dashboard', icon: 'overview', zone: 'blue' },
  { route: 'collab', label: 'nav.collab', icon: 'shares', zone: 'orange' },
  { route: 'settings', label: 'nav.settings', icon: 'settings', zone: 'silver' },
  { route: 'admin', label: 'nav.admin', icon: 'admin', zone: 'night', adminOnly: true },
];

export function AppShell({ onLogout }: { onLogout: () => void }) {
  const route = useHashRoute();
  const [role, setRole] = useState<Role | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getMe()
      .then((me) => {
        setRole(me.role);
        setUsername(me.username);
      })
      .catch((e) => {
        if (e instanceof SessionExpired) onLogout();
      });
  }, [onLogout]);

  useEffect(() => {
    if (route === 'admin' && role && role !== 'admin') navigate('dashboard');
  }, [route, role]);

  useEffect(() => setDrawerOpen(false), [route]);

  useEffect(() => {
    if (!drawerOpen) return;
    const nav = drawerRef.current;
    nav?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawerOpen(false);
        menuBtnRef.current?.focus();
      } else if (e.key === 'Tab' && nav) {
        const nodes = nav.querySelectorAll<HTMLElement>('button');
        if (nodes.length === 0) return;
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
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const logout = async () => {
    await logoutSession();
    onLogout();
  };

  const refresh = useCallback(() => {
    setReloadNonce((n) => n + 1);
    setRefreshing(true);
  }, []);
  useEffect(() => {
    if (!refreshing) return;
    const t = setTimeout(() => setRefreshing(false), 700);
    return () => clearTimeout(t);
  }, [refreshing]);

  const items = NAV.filter((i) => !i.adminOnly || role === 'admin');
  const zone = NAV.find((i) => i.route === route)?.zone ?? 'blue';

  return (
    <ZoneContext.Provider value={zone}>
    <div className="min-h-screen" data-zone={zone}>
      <header className="sticky top-0 z-30 border-b border-border bg-background">
        <div className="mx-auto flex h-14 max-w-384 items-center gap-3 px-4 sm:px-6">
          <button
            ref={menuBtnRef}
            type="button"
            className="-ml-1 grid size-9 place-items-center rounded-sm text-foreground hover:bg-accent lg:hidden"
            aria-label={t('shell.menu')}
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <Icon name={drawerOpen ? 'close' : 'menu'} />
          </button>

          <div className="flex items-center gap-2.5">
            <Logo className="h-6 w-6" />
            <span className="text-[1.05rem] font-bold tracking-tight">LonoSync</span>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {username && <span className="mr-2 hidden text-sm font-medium text-muted-foreground sm:inline">{username}</span>}
            <Button variant="ghost" size="icon" onClick={refresh} disabled={refreshing} aria-label={t('shell.reload')} title={t('shell.reload')}>
              <Icon name="reload" className={cn('size-[1.1rem]', refreshing && 'animate-spin')} />
            </Button>
            <Button variant="ghost" size="icon" onClick={logout} aria-label={t('shell.logout')} title={t('shell.logout')}>
              <Icon name="logout" className="size-[1.1rem]" />
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-384">
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-56 shrink-0 border-r border-border px-3 py-6 lg:block">
          <nav aria-label={t('shell.mainNav')}>
            <NavLinks items={items} active={route} />
          </nav>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-24 pt-8 sm:px-8">
          <div key={`${route}-${reloadNonce}`} className="mx-auto max-w-6xl">
            {route === 'dashboard' && <Dashboard onLogout={onLogout} />}
            {route === 'collab' && <Collab onLogout={onLogout} />}
            {route === 'settings' && <Settings onLogout={onLogout} />}
            {route === 'admin' && role === 'admin' && <Admin onLogout={onLogout} />}
          </div>
        </main>
      </div>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-foreground/30"
            onClick={() => {
              setDrawerOpen(false);
              menuBtnRef.current?.focus();
            }}
            aria-hidden
          />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label={t('shell.menu')}
            className="absolute bottom-0 left-0 top-14 flex w-72 flex-col border-r border-border bg-background px-3 py-5 shadow-[0_8px_24px_hsl(var(--foreground)/0.12)]"
          >
            <nav aria-label={t('shell.mainNav')}>
              <NavLinks items={items} active={route} />
            </nav>
            <div className="mt-auto flex items-center justify-between border-t border-border px-2 pt-4 text-sm">
              <span className="truncate text-muted-foreground">{username}</span>
              <button
                type="button"
                className="rounded-sm px-2 py-1 font-medium hover:bg-accent"
                onClick={() => {
                  setDrawerOpen(false);
                  menuBtnRef.current?.focus();
                }}
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </ZoneContext.Provider>
  );
}

function NavLinks({ items, active }: { items: NavItem[]; active: Route }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map(({ route, label, icon, zone }) => {
        const isActive = active === route;
        return (
          <li key={route} data-zone={zone}>
            <button
              type="button"
              onClick={() => navigate(route)}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-[0.95rem] transition-colors',
                isActive ? 'zone-tint zone-ink font-semibold' : 'text-foreground/80 hover:bg-accent hover:text-foreground',
              )}
            >
              <Tile name={icon} zone={zone} />
              {t(label)}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
