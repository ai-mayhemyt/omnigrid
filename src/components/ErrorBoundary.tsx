import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0A0D14] p-6 text-[#F1F5F9]">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-red-500/30 bg-[#111622] p-6 shadow-2xl">
            <div className="flex items-center gap-3 text-red-400">
              <AlertTriangle size={22} />
              <h1 className="font-display text-lg font-bold text-white">
                OmniGrid Recovery
              </h1>
            </div>
            <p className="text-sm text-[#94A3B8]">
              A rendering error interrupted playback or view loading:
            </p>
            <p className="rounded-lg border border-[#1E293B] bg-[#07090F] p-3 font-mono-data text-xs text-red-300 break-words">
              {this.state.error.message}
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="flex-1 rounded-lg border border-[#1E293B] bg-[#161D2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
              >
                <RefreshCw size={14} />
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
