import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected UI error' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('SentinelFS UI ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-100 dark:bg-[#111318] text-slate-800 dark:text-slate-100 p-6 text-center">
          <div className="max-w-md w-full rounded-md border border-slate-300 dark:border-[#2d3446] bg-white dark:bg-[#181b24] p-5 shadow-md space-y-3">
            <h2 className="text-sm font-semibold text-rose-600 dark:text-rose-400">SentinelFS encountered a display error</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 font-mono break-words">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="h-7 px-3 rounded-[4px] bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
            >
              Reload Window
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>
);
