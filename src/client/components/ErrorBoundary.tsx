import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null };

/** Keeps a render failure from leaving an empty game view. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Game view crashed', error, info);
  }

  override render() {
    const error = this.state.error;
    if (!error) return this.props.children;
    return (
      <div
        role="alert"
        className="flex min-h-screen items-center justify-center bg-neutral-50 p-6 dark:bg-neutral-950"
      >
        <div className="max-w-sm rounded-card border border-red-200 bg-red-50 p-5 text-center text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
          <p className="font-bold">The game view stopped working.</p>
          <p className="mt-1 break-words">{error.message}</p>
        </div>
      </div>
    );
  }
}
