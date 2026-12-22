import { cn } from '@/lib/utils';

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('text-primary', className)} role="img" aria-label="LonoSync">
      <path d="M8 3h8l5 5v13a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z" className="fill-current" fillOpacity={0.45} />
      <path d="M15 8h8l5 5v13a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3V11a3 3 0 0 1 3-3z" className="fill-current" />
      <path d="M23 8v3.5a1.5 1.5 0 0 0 1.5 1.5H28" className="fill-background" fillOpacity={0.35} />
      <g fill="none" strokeWidth={2.6} strokeLinecap="round" transform="translate(20 20.5) scale(.78) translate(-20 -20.5)">
        <path d="M20 20.5c-1.3-1.8-2.3-3-3.9-3a3 3 0 0 0 0 6c1.6 0 2.6-1.2 3.9-3" className="stroke-background" strokeOpacity={0.55} />
        <path d="M20 20.5c1.3 1.8 2.3 3 3.9 3a3 3 0 0 0 0-6c-1.6 0-2.6 1.2-3.9 3" className="stroke-background" />
      </g>
    </svg>
  );
}
