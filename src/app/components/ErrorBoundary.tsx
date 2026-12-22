import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { t } from '../i18n';

interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[lonosync] render error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <Card className="p-6">
          <div className="mb-2 text-sm font-medium text-destructive">{t('crash.title')}</div>
          <p className="mb-1 text-sm text-muted-foreground">{t('crash.body')}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => this.setState({ error: null })}>
              {t('crash.retry')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
              {t('shell.reload')}
            </Button>
          </div>
        </Card>
      </div>
    );
  }
}
