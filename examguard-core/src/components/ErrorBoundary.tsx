import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCw, Home } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  showDetails: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      showDetails: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ExamGuard ErrorBoundary]', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    this.setState({ hasError: false, error: null, showDetails: false });
    window.location.assign('/');
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] flex items-center justify-center p-4 font-sans">
          <div className="w-full max-w-md rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] p-6 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-base font-bold text-[var(--color-ink)]">
                  Đã xảy ra sự cố hiển thị
                </h1>
                <p className="text-sm text-[var(--color-muted)] mt-1 leading-relaxed">
                  Phân hệ gặp lỗi ngoài ý muốn khi kết xuất giao diện. Dữ liệu đã lưu trên máy chủ vẫn được bảo toàn.
                </p>
              </div>
            </div>

            {import.meta.env.DEV && this.state.error && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
                  className="text-xs font-semibold text-[var(--color-accent)] hover:underline cursor-pointer"
                >
                  {this.state.showDetails ? 'Ẩn chi tiết kỹ thuật' : 'Xem chi tiết kỹ thuật'}
                </button>
                {this.state.showDetails && (
                  <pre className="mt-2 p-3 rounded-xl bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-xs font-mono text-[var(--color-ink-2)] overflow-x-auto max-h-40 whitespace-pre-wrap break-words">
                    {this.state.error.message}
                  </pre>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="flex-1 min-h-[40px] px-4 py-2 rounded-xl bg-[var(--color-accent)] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 transition cursor-pointer"
              >
                <RotateCw className="w-4 h-4" />
                <span>Tải lại trang</span>
              </button>
              <button
                type="button"
                onClick={this.handleGoHome}
                className="flex-1 min-h-[40px] px-4 py-2 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-3)] text-[var(--color-ink)] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 transition cursor-pointer"
              >
                <Home className="w-4 h-4" />
                <span>Về trang chủ</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
