import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../../../api/apiClient';

export type ScreenShareStatus = 'idle' | 'starting' | 'sharing' | 'stopped' | 'error';

interface UseScreenShareMonitorOptions {
  /** Ca thi có yêu cầu chia sẻ màn hình và thí sinh đã qua cổng điểm danh */
  enabled: boolean;
  sessionStudentId?: string;
  intervalSec: number;
  /** Ghi vi phạm lên server (SCREEN_SHARE_STOPPED / SCREEN_SHARE_NOT_FULL) */
  reportEvent: (type: string, details?: Record<string, unknown>) => void;
  /** Gọi sau khi snapshot ĐẦU TIÊN gửi thành công (để tải lại đề) */
  onFirstSnapshot?: () => void;
}

const MAX_WIDTH = 960;

/**
 * Giám sát toàn màn hình nhẹ: thay vì stream video, chỉ chụp 1 khung hình nén WebP (~40–60 KB)
 * mỗi `intervalSec` giây và ngay khi cửa sổ thi mất tiêu điểm (Alt+Tab). Server giữ ảnh mới nhất
 * trong RAM, Giám thị chỉ tải ảnh khi mở bàn thi.
 */
export function useScreenShareMonitor({
  enabled,
  sessionStudentId,
  intervalSec,
  reportEvent,
  onFirstSnapshot,
}: UseScreenShareMonitorOptions) {
  const [status, setStatus] = useState<ScreenShareStatus>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sendingRef = useRef(false);
  const lastSentRef = useRef(0);
  const surfaceRef = useRef('');
  const firstSentRef = useRef(false);
  const cbRef = useRef({ reportEvent, onFirstSnapshot });
  cbRef.current = { reportEvent, onFirstSnapshot };

  const teardown = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current = null;
    }
  }, []);

  const capture = useCallback(
    async (reason: 'INTERVAL' | 'BLUR' | 'FIRST') => {
      const v = videoRef.current;
      if (!v || !sessionStudentId || sendingRef.current) return false;
      if (v.readyState < 2 || !v.videoWidth) return false;
      const now = Date.now();
      if (reason !== 'FIRST' && now - lastSentRef.current < (reason === 'BLUR' ? 5000 : 2500)) return false;

      sendingRef.current = true;
      try {
        const scale = Math.min(1, MAX_WIDTH / v.videoWidth);
        const w = Math.max(1, Math.round(v.videoWidth * scale));
        const h = Math.max(1, Math.round(v.videoHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return false;
        ctx.drawImage(v, 0, 0, w, h);

        let blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/webp', 0.6));
        let fileName = 'screen.webp';
        if (!blob || blob.type !== 'image/webp') {
          blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.6));
          fileName = 'screen.jpg';
        }
        if (!blob) return false;

        const form = new FormData();
        form.append('frame', blob, fileName);
        form.append('sessionStudentId', sessionStudentId);
        form.append('displaySurface', surfaceRef.current);
        form.append('reason', reason);
        form.append('width', String(w));
        form.append('height', String(h));
        await apiClient.post('/api/proctor/screen-snapshot', form, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        lastSentRef.current = Date.now();
        if (!firstSentRef.current) {
          firstSentRef.current = true;
          cbRef.current.onFirstSnapshot?.();
        }
        return true;
      } catch (err: any) {
        const code = err?.response?.data?.code;
        if (code === 'SCREEN_SHARE_NOT_FULL') {
          teardown();
          setStatus('error');
          setErrorMsg(err.response.data.message || 'Chỉ chấp nhận chia sẻ TOÀN BỘ màn hình.');
        }
        return false;
      } finally {
        sendingRef.current = false;
      }
    },
    [sessionStudentId, teardown]
  );

  const start = useCallback(async (): Promise<boolean> => {
    setErrorMsg('');
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setStatus('error');
      setErrorMsg('Trình duyệt này không hỗ trợ chia sẻ màn hình. Hãy dùng Chrome / Edge bản mới.');
      return false;
    }
    setStatus('starting');
    teardown();
    firstSentRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'monitor', frameRate: 2 } as MediaTrackConstraints,
        audio: false,
        selfBrowserSurface: 'exclude',
        monitorTypeSurfaces: 'include',
      } as DisplayMediaStreamOptions);

      const track = stream.getVideoTracks()[0];
      const settings = (track?.getSettings?.() || {}) as MediaTrackSettings & { displaySurface?: string };
      const surface = String(settings.displaySurface || '');
      surfaceRef.current = surface;

      // Bắt buộc TOÀN MÀN HÌNH. Nếu trình duyệt báo cửa sổ / tab → từ chối & ghi vi phạm.
      if (surface && surface !== 'monitor') {
        stream.getTracks().forEach((t) => t.stop());
        cbRef.current.reportEvent('SCREEN_SHARE_NOT_FULL', { displaySurface: surface });
        setStatus('error');
        setErrorMsg('Bạn đang chia sẻ một CỬA SỔ hoặc TAB. Hãy chọn thẻ "Toàn bộ màn hình" (Entire screen).');
        return false;
      }

      streamRef.current = stream;
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      videoRef.current = video;
      await video.play().catch(() => {});

      track.onended = () => {
        teardown();
        setStatus('stopped');
        cbRef.current.reportEvent('SCREEN_SHARE_STOPPED', { reason: 'USER_STOPPED_SHARING' });
      };

      // đợi khung hình đầu tiên rồi gửi ngay (mở khóa phát đề)
      for (let i = 0; i < 20 && (video.readyState < 2 || !video.videoWidth); i++) {
        await new Promise((r) => setTimeout(r, 150));
      }
      setStatus('sharing');
      await capture('FIRST');
      return true;
    } catch (err: any) {
      teardown();
      setStatus('error');
      setErrorMsg(
        err?.name === 'NotAllowedError'
          ? 'Bạn đã từ chối chia sẻ màn hình. Ca thi bắt buộc phải chia sẻ toàn bộ màn hình.'
          : `Không thể bật chia sẻ màn hình: ${err?.message || 'lỗi không xác định'}`
      );
      return false;
    }
  }, [capture, teardown]);

  // Chụp định kỳ + chụp ngay khi cửa sổ thi mất tiêu điểm (Alt+Tab sang ứng dụng khác)
  useEffect(() => {
    if (!enabled || status !== 'sharing') return;
    const id = window.setInterval(() => {
      capture('INTERVAL');
    }, Math.max(10, intervalSec) * 1000);
    const onBlur = () => {
      capture('BLUR');
    };
    window.addEventListener('blur', onBlur);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('blur', onBlur);
    };
  }, [enabled, status, intervalSec, capture]);

  useEffect(() => {
    if (!enabled) {
      teardown();
      setStatus('idle');
    }
  }, [enabled, teardown]);

  useEffect(() => () => teardown(), [teardown]);

  return { status, errorMsg, start, isSharing: status === 'sharing' };
}
