import { Component, type ReactNode } from 'react';

type ErrorBoundaryState = { message: string | null };

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { message: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  render() {
    if (this.state.message !== null) {
      return (
        <main className="viewer-empty" role="alert">
          <h1>ui-review-kit report</h1>
          <p>The report could not be rendered.</p>
          <pre className="console-message">{this.state.message}</pre>
        </main>
      );
    }
    return this.props.children;
  }
}
