import React, { useEffect, useRef } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../api/apiClient';

/**
 * ProtectedRoute
 *
 * Ngoài việc kiểm tra xác thực, còn chủ động xác minh token
 * với server MỖI KHI CHUYỂN ROUTE — để phát hiện force logout ngay lập tức.
 */
export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isInitialized } = useAuth();
  const location = useLocation();
  const lastCheckedPath = useRef<string | null>(null);

  useEffect(() => {
    if (!isInitialized || !isAuthenticated) return;
    if (lastCheckedPath.current === location.pathname) return;
    lastCheckedPath.current = location.pathname;

    apiClient.get('/auth/me').catch(() => {
      // Lỗi 401 FORCE_LOGGED_OUT đã được interceptor trong apiClient.ts xử lý
    });
  }, [location.pathname, isInitialized, isAuthenticated]);

  if (!isInitialized) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)]">
        <div className="text-center space-y-4">
          <div className="relative w-14 h-14 mx-auto">
            <div className="w-14 h-14 border-4 border-[var(--color-rule)] rounded-full" />
            <div className="absolute inset-0 w-14 h-14 border-4 border-[var(--color-accent)] border-t-transparent rounded-full animate-spin" />
          </div>
          <p className="text-[var(--color-muted)] font-medium text-sm">Đang xác thực tài khoản…</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}
