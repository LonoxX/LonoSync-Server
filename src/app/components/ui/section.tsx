import * as React from 'react';
import { cn } from '@/lib/utils';

const Card = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(({ className, ...props }, ref) => (
  <section
    ref={ref}
    className={cn('grid gap-x-12 gap-y-4 border-t border-border py-8 md:grid-cols-[17rem_minmax(0,1fr)]', className)}
    {...props}
  />
));
Card.displayName = 'Section';

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn('flex min-w-0 flex-col gap-1.5 [&>p]:text-sm [&>p]:text-muted-foreground', className)} {...props} />
));
CardHeader.displayName = 'SectionHeader';

const CardTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(({ className, ...props }, ref) => (
  <h2 ref={ref} className={cn('text-base font-bold tracking-[-0.01em]', className)} {...props} />
));
CardTitle.displayName = 'SectionTitle';

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn('min-w-0', className)} {...props} />
));
CardContent.displayName = 'SectionContent';

export { Card, CardHeader, CardTitle, CardContent };
