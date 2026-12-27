import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './ui/Button';

interface Props {
  children: ReactNode;
}

interface State {
  crashed: boolean;
}

/**
 * Catches a render crash anywhere in the app, reports it (ADR 0025) and shows
 * a reload screen instead of a blank page. Saved data is safe: it lives in
 * Firestore's offline cache and the persisted store, both of which survive a
 * reload.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { crashed: false };

  static getDerivedStateFromError(): State {
    return { crashed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
    // Loaded only when needed: it brings in Firebase, which public pages never load (ADR 0028).
    import('../lib/errorReporting').then(({ reportError }) => reportError(error, 'render')).catch(() => {});
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div role="alert" className="fixed inset-0 bg-slate-50 flex flex-col items-center justify-center px-6 text-center gap-4">
        <h1 className="text-xl font-bold text-slate-800">Something went wrong</h1>
        <p className="text-sm text-slate-500 max-w-sm">
          The app hit an unexpected problem. Your recipes and lists are saved. Reload to carry on.
        </p>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    );
  }
}
