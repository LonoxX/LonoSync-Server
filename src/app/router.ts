import { useEffect, useState } from 'react';

export type Route = 'dashboard' | 'collab' | 'settings' | 'admin';

const ROUTES: readonly Route[] = ['dashboard', 'collab', 'settings', 'admin'];
const DEFAULT: Route = 'dashboard';

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return (ROUTES as readonly string[]).includes(raw) ? (raw as Route) : DEFAULT;
}

export function navigate(route: Route): void {
  if (window.location.hash === `#/${route}`) return;
  window.location.hash = `#/${route}`;
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash());
      const want = `#/${parseHash()}`;
      if (window.location.hash !== want) window.location.replace(want);
    };
    const normalise = () => {
      const want = `#/${parseHash()}`;
      if (window.location.hash !== want) window.location.replace(want);
    };
    normalise();
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
