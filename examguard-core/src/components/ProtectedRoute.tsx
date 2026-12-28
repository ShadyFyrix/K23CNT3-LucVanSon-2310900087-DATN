import React, { useEffect, useRef } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../api/apiClient';
import { useAuthStore } from '../store/useAuthStore';

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: string[];
  requiredPermission?: string | string[];
  matchMode?: 'all' | 'any';
}

/**
 * ProtectedRoute
 *
 * Ngoài việc kiểm tra xác thực và phân quyền RBAC tuyến frontend,
 * còn chủ động xác minh token với server MỖI KHI CHUYỂN ROUTE —
 * đồng bộ user mới nhất từ /auth/me để phát hiện force logout / đổi quyền ngay lập tức.
 */
export function ProtectedRoute({
  children,
  allowedRoles,
  requiredPermission,
  matchMode = 'all',
}: ProtectedRouteProps) {
  const { isAuthenticated, isInitialized, hasRole, can } = useAuth();
  const location = useLocation();
  const lastCheckedPath = useRef<string | null>(null);

  useEffect(() => {
    if (!isInitialized || !isAuthenticated) return;
    if (lastCheckedPath.current === location.pathname) return;
    lastCheckedPath.current = location.pathname;

    apiClient
      .get('/auth/me')
      .then((res) => {
        const freshUser = res.data?.user || res.data?.data;
        if (freshUser && freshUser._id) {
          useAuthStore.getState().setUser(freshUser);
        }
      })
      .catch(() => {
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

  const isPrivileged = hasRole('admin') || hasRole('superadmin') || can('all');
  if (!isPrivileged) {
    const hasRolesGate = Boolean(allowedRoles && allowedRoles.length > 0);
    const permList = Array.isArray(requiredPermission)
      ? requiredPermission.filter(Boolean)
      : requiredPermission
      ? [requiredPermission]
      : [];
    const hasPermGate = permList.length > 0;

    const roleMatched = hasRolesGate ? allowedRoles!.some((r) => hasRole(r)) : false;
    const permMatched = hasPermGate ? permList.some((p) => can(p)) : false;

    if (matchMode === 'any' && (hasRolesGate || hasPermGate)) {
      if (!roleMatched && !permMatched) {
        return <Navigate to="/" replace />;
      }
    } else {
      if (hasRolesGate && !roleMatched) {
        return <Navigate to="/" replace />;
      }
      if (hasPermGate && !permMatched) {
        return <Navigate to="/" replace />;
      }
    }
  }

  return <>{children}</>;
}
