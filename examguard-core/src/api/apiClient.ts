/**
 * apiClient.ts - Axios instance bảo mật
 *
 * Token Strategy:
 * • Access Token  → Lấy từ Zustand store (RAM) - không từ localStorage
 * • Refresh Token → Gửi tự động qua httpOnly cookie (withCredentials: true)
 * • Khi 401 + FORCE_LOGGED_OUT → clear store + redirect login
 * • Khi 401 bình thường → thử refresh token qua cookie → lấy access token mới
 */

import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '../store/useAuthStore';
import { getSafeErrorMessage } from '../utils/errorSanitizer';

// ─── Callbacks từ AuthContext ──────────────────────────────────────
let _onForceLogout: (() => void) | null = null;
let _onRefreshFailed: (() => void) | null = null;

export function configureApiClient(
  onForceLogout: () => void,
  onRefreshFailed: () => void
) {
  _onForceLogout = onForceLogout;
  _onRefreshFailed = onRefreshFailed;
}

// ─── Axios Instance ───────────────────────────────────────────────
export const apiClient = axios.create({
  baseURL: '/api',
  timeout: 15000,
  withCredentials: true,  // Tự động gửi httpOnly cookie (refresh token)
});

export function getDeviceSessionId(): string {
  try {
    const key = 'examguard_device_session_id';
    let id = window.sessionStorage.getItem(key);
    if (!id) {
      id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem(key, id);
    }
    return id;
  } catch {
    return 'dev-fallback';
  }
}

// ─── Request Interceptor ──────────────────────────────────────────
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // Tránh bị duplicate /api/api khi gọi url có sẵn tiền tố /api
    if (config.url && config.url.startsWith('/api/')) {
      config.url = config.url.replace(/^\/api\//, '/');
    }

    // Lấy access token từ Zustand RAM - KHÔNG từ localStorage
    const token = useAuthStore.getState().accessToken;
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    config.headers['x-device-session-id'] = getDeviceSessionId();
    return config;
  },
  (error) => Promise.reject(error)
);

// ─── Response Interceptor ─────────────────────────────────────────
const SKIP_AUTO_REFRESH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
];

function shouldSkipAutoRefresh(url?: string): boolean {
  if (!url) return false;
  const normalized = url
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/^\/api(?=\/)/, '')
    .split('?')[0];
  return SKIP_AUTO_REFRESH_PATHS.some((p) => normalized === p || normalized.endsWith(p));
}

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (token: string) => void;
  reject: (err: any) => void;
}> = [];

function processQueue(error: any, token: string | null) {
  failedQueue.forEach((p) => {
    if (error) p.reject(error);
    else p.resolve(token!);
  });
  failedQueue = [];
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<any>) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
    const status = error.response?.status;
    const data = error.response?.data;
    const skipRefresh = shouldSkipAutoRefresh(originalRequest?.url);

    // ── 1. Force Logout (Admin thu hồi session) ──
    if (status === 401 && data?.code === 'FORCE_LOGGED_OUT') {
      _onForceLogout?.();
      const safeMsg = getSafeErrorMessage(error);
      error.message = safeMsg;
      if (error.response && error.response.data && typeof error.response.data === 'object') {
        error.response.data.message = safeMsg;
        if (typeof error.response.data.error === 'string') {
          error.response.data.error = safeMsg;
        }
      }

      return Promise.reject(error);
    }

    // ── 2. Auto Refresh Token (Bỏ qua cho các endpoint đăng nhập/đăng ký/refresh/logout) ──
    if (status === 401 && !originalRequest?._retry && !skipRefresh) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({
            resolve: (token: string) => {
              originalRequest.headers.Authorization = `Bearer ${token}`;
              resolve(apiClient(originalRequest));
            },
            reject
          });
        });
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const refreshRes = await axios.post(
          '/api/auth/refresh',
          {},
          { withCredentials: true, timeout: 10000 }
        );

        const newAccessToken = refreshRes.data?.data?.accessToken || refreshRes.data?.accessToken;
        if (!newAccessToken) throw new Error('Không nhận được access token mới');

        // Cập nhật vào Zustand RAM
        useAuthStore.getState().setAccessToken(newAccessToken);

        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        processQueue(null, newAccessToken);
        return apiClient(originalRequest);

      } catch (refreshError: any) {
        const expiredMsg = 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
        if (refreshError && typeof refreshError === 'object') {
          refreshError.message = expiredMsg;
          if (refreshError.response?.data && typeof refreshError.response.data === 'object') {
            refreshError.response.data.message = expiredMsg;
          }
        }
        processQueue(refreshError, null);
        _onRefreshFailed?.();
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    // Chuẩn hóa thông điệp lỗi thân thiện trước khi trả về UI (tránh lộ Network Error / timeout / API / 5xx)
    const safeMsg =
      skipRefresh && status === 401 && !data?.message && !data?.error
        ? 'Sai email hoặc mật khẩu.'
        : getSafeErrorMessage(error);
    error.message = safeMsg;
    if (error.response && error.response.data && typeof error.response.data === 'object') {
      error.response.data.message = safeMsg;
      if (typeof error.response.data.error === 'string') {
        error.response.data.error = safeMsg;
      }
    }

    return Promise.reject(error);
  }
);