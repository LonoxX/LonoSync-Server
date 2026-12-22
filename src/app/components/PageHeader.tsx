import type { ReactNode } from 'react';
import { Tile, type IconName } from './Icon';

export function PageHeader({
  title,
  subtitle,
  icon,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  icon?: IconName;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-start gap-4">
      {icon && <Tile name={icon} size="lg" />}
      <div className="min-w-0 flex-1">
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-[-0.02em] text-balance">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-[0.95rem] text-muted-foreground">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}
