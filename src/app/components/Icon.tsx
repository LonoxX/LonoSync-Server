import { createContext, useContext, type ReactElement } from 'react';
import { cn } from '@/lib/utils';

export type Zone = 'blue' | 'orange' | 'silver' | 'night';

export const ZoneContext = createContext<Zone>('blue');
const useZone = () => useContext(ZoneContext);

export type IconName =
  | 'overview'
  | 'folder'
  | 'shares'
  | 'settings'
  | 'admin'
  | 'laptop'
  | 'phone'
  | 'web'
  | 'synced'
  | 'pending'
  | 'unlocked'
  | 'logout'
  | 'reload'
  | 'warning'
  | 'connect'
  | 'menu'
  | 'close'
  | 'next';

const SHAPES: Record<IconName, ReactElement> = {
  overview: (
    <g fill="currentColor" stroke="none">
      <rect x="4" y="4" width="7" height="7" />
      <rect x="13" y="4" width="7" height="7" />
      <rect x="4" y="13" width="7" height="7" />
      <rect x="13" y="13" width="7" height="7" />
    </g>
  ),
  folder: <path d="M3 5h7l3 3h8v12H3z" fill="currentColor" stroke="none" />,
  shares: (
    <g fill="currentColor" stroke="none">
      <circle cx="8" cy="5.5" r="2.5" />
      <circle cx="16" cy="5.5" r="2.5" />
      <path d="M5 10h6v11H5zM13 10h6v11h-6z" />
    </g>
  ),
  settings: (
    <>
      <path d="M3 7h18M3 17h18" />
      <rect x="6" y="4" width="5" height="6" fill="currentColor" stroke="none" />
      <rect x="13" y="14" width="5" height="6" fill="currentColor" stroke="none" />
    </>
  ),
  admin: (
    <>
      <circle cx="7.5" cy="12" r="4" />
      <path d="M11.5 12H21M18 12v4M21 12v3" />
    </>
  ),
  laptop: (
    <>
      <path d="M5 5h14v10H5z" />
      <path d="M2 19h20" />
    </>
  ),
  phone: (
    <>
      <path d="M7 3h10v18H7z" />
      <path d="M11 17h2" />
    </>
  ),
  web: (
    <>
      <path d="M3 5h18v14H3z" />
      <path d="M3 9h18" />
    </>
  ),
  synced: <path d="M4 12l5 5L20 6" />,
  pending: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7v5h4" />
    </>
  ),
  unlocked: (
    <>
      <path d="M8.5 11V7.5a3.5 3.5 0 0 1 7 0V8" />
      <path d="M5 11h14v10H5z" fill="currentColor" stroke="none" />
    </>
  ),
  logout: (
    <>
      <path d="M13 3H4v18h9" />
      <path d="M10 12h11M17 8l4 4-4 4" />
    </>
  ),
  reload: (
    <>
      <path d="M4 8h14M14 4l4 4-4 4" />
      <path d="M20 16H6M10 12l-4 4 4 4" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4v10" />
      <rect x="10.5" y="17" width="3" height="3" fill="currentColor" stroke="none" />
    </>
  ),
  connect: <path d="M12 4v16M4 12h16" />,
  menu: <path d="M3 6h18M3 12h18M3 18h18" />,
  close: <path d="M5 5l14 14M19 5L5 19" />,
  next: <path d="M9 5l7 7-7 7" />,
};

export function Icon({ name, className, title }: { name: IconName; className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn('size-5 shrink-0', className)}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="square"
      strokeLinejoin="miter"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {SHAPES[name]}
    </svg>
  );
}

export function Tile({
  name,
  zone,
  size = 'md',
  title,
  className,
}: {
  name: IconName;
  zone?: Zone;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  title?: string;
  className?: string;
}) {
  const current = useZone();
  const z = zone ?? current;
  return (
    <span
      data-zone={z}
      className={cn(
        'tile grid shrink-0 place-items-center',
        size === 'sm' && 'size-6 [&_svg]:size-3.5',
        size === 'md' && 'size-8 [&_svg]:size-[1.15rem]',
        size === 'lg' && 'size-11 [&_svg]:size-6',
        size === 'xl' && 'size-16 [&_svg]:size-9',
        className,
      )}
    >
      <Icon name={name} title={title} />
    </span>
  );
}
