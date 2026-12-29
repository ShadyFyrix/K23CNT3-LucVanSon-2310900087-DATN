import { useEffect, useRef } from 'react';

interface UseAntiCheatOptions {
  enabled: boolean;
  onViolation: (eventType: string, details?: any) => void;
  isFullscreen: boolean;
  setIsFullscreen: (val: boolean) => void;
  allowInternalCopyPaste?: boolean;
  enableWindowBlur?: boolean;
  windowBlurGraceMs?: number;
  enableFullscreenCheck?: boolean;
  fullscreenGraceMs?: number;
  onFullscreenGraceChange?: (secondsLeft: number | null) => void;
  onFullscreenExitedChange?: (exited: boolean) => void;
}

function isEditableExamTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'INPUT' || target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[data-allow-exam-editor="true"], .monaco-editor, .cm-editor'));
}

/**
 * Custom Hook theo dõi & ngăn chặn gian lận trình duyệt (Anti-Cheat Security)
 * - Cho phép Copy/Cut/Paste NỘI BỘ trong ô tự luận/code (chống chặn oan khi thí sinh sửa code của mình),
 *   chỉ chặn & phạt khi Paste nội dung từ clipboard bên ngoài bài thi.
 * - Bắt sự kiện mất tiêu điểm cửa sổ (window.blur) kéo dài cho màn hình phụ / cửa sổ nổi.
 */
export function useAntiCheat({
  enabled,
  onViolation,
  isFullscreen,
  setIsFullscreen,
  allowInternalCopyPaste = true,
  enableWindowBlur = true,
  windowBlurGraceMs = 4000,
  enableFullscreenCheck = true,
  fullscreenGraceMs = 5000,
  onFullscreenGraceChange,
  onFullscreenExitedChange,
}: UseAntiCheatOptions) {
  const onViolationRef = useRef(onViolation);
  const isFullscreenRef = useRef(isFullscreen);
  const setIsFullscreenRef = useRef(setIsFullscreen);
  const allowInternalRef = useRef(allowInternalCopyPaste);
  const enableBlurRef = useRef(enableWindowBlur);
  const blurGraceRef = useRef(windowBlurGraceMs);
  const enableFsCheckRef = useRef(enableFullscreenCheck);
  const fsGraceMsRef = useRef(fullscreenGraceMs);
  const onFsGraceChangeRef = useRef(onFullscreenGraceChange);
  const onFsExitedChangeRef = useRef(onFullscreenExitedChange);
  const internalClipboardRef = useRef<string | null>(
    typeof window !== 'undefined' ? window.sessionStorage?.getItem('eg_internal_clipboard') : null
  );

  useEffect(() => {
    onViolationRef.current = onViolation;
    isFullscreenRef.current = isFullscreen;
    setIsFullscreenRef.current = setIsFullscreen;
    allowInternalRef.current = allowInternalCopyPaste;
    enableBlurRef.current = enableWindowBlur;
    blurGraceRef.current = windowBlurGraceMs;
    enableFsCheckRef.current = enableFullscreenCheck;
    fsGraceMsRef.current = fullscreenGraceMs;
    onFsGraceChangeRef.current = onFullscreenGraceChange;
    onFsExitedChangeRef.current = onFullscreenExitedChange;
  }, [
    onViolation,
    isFullscreen,
    setIsFullscreen,
    allowInternalCopyPaste,
    enableWindowBlur,
    windowBlurGraceMs,
    enableFullscreenCheck,
    fullscreenGraceMs,
    onFullscreenGraceChange,
    onFullscreenExitedChange,
  ]);

  useEffect(() => {
    if (!enabled) return;

    let blurTimer: ReturnType<typeof setTimeout> | null = null;
    const clearBlurTimer = () => {
      if (blurTimer) {
        clearTimeout(blurTimer);
        blurTimer = null;
      }
    };

    // 1. Chuyển tab / Ẩn trang
    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearBlurTimer();
        onViolationRef.current('TAB_SWITCH', {
          reason: 'Thí sinh chuyển sang tab hoặc ứng dụng khác ngoài trang thi',
          timestamp: new Date()
        });
      }
    };

    // 1b. Mất tiêu điểm cửa sổ kéo dài (cửa sổ nổi / màn hình phụ)
    const handleWindowBlur = () => {
      if (!enableBlurRef.current) return;
      clearBlurTimer();
      const graceMs = Math.max(1000, Number(blurGraceRef.current || 4000));
      blurTimer = setTimeout(() => {
        if (!document.hidden && !document.hasFocus()) {
          onViolationRef.current('WINDOW_BLUR', {
            reason: `Cửa sổ bài thi mất tiêu điểm quá ${Math.round(graceMs / 1000)} giây`,
            timestamp: new Date()
          });
        }
      }, graceMs);
    };

    const handleWindowFocus = () => {
      clearBlurTimer();
    };

    // 2. Chặn chuột phải ngoài vùng soạn thảo & nút gạch loại trừ đáp án
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (e.target instanceof HTMLElement && e.target.closest('[data-allow-strikethrough="true"]')) {
        return;
      }
      if (allowInternalRef.current && isEditableExamTarget(e.target)) {
        return;
      }
      onViolationRef.current('RIGHT_CLICK', {
        reason: 'Thao tác click chuột phải bị chặn theo quy chế',
        timestamp: new Date()
      });
    };

    // 3. Copy / Cut / Paste thông minh: cho phép nội bộ trong bài làm, chặn & phạt nguồn bên ngoài
    const handleCopyOrCut = (e: ClipboardEvent) => {
      if (allowInternalRef.current && isEditableExamTarget(e.target)) {
        const selected = window.getSelection()?.toString() || '';
        const targetEl = e.target as HTMLTextAreaElement | HTMLInputElement | null;
        let textToStore = selected;
        if (!textToStore && targetEl && typeof targetEl.selectionStart === 'number' && typeof targetEl.selectionEnd === 'number') {
          textToStore = (targetEl.value || '').slice(targetEl.selectionStart, targetEl.selectionEnd);
        }
        if (textToStore.trim().length > 0) {
          internalClipboardRef.current = textToStore;
          try {
            window.sessionStorage?.setItem('eg_internal_clipboard', textToStore);
          } catch (_) {}
        }
        // Không bao giờ phạt oan khi nhấn Ctrl+C/Ctrl+X rỗng hoặc chỉ khoảng trắng trong ô làm bài hợp lệ
        return;
      }
      e.preventDefault();
      onViolationRef.current('COPY_PASTE', {
        action: e.type,
        source: 'EXTERNAL_OR_PROMPT',
        timestamp: new Date()
      });
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (allowInternalRef.current && isEditableExamTarget(e.target)) {
        const pasted = e.clipboardData?.getData('text/plain') || '';
        let storedInternal = internalClipboardRef.current;
        if (storedInternal === null) {
          try {
            storedInternal = window.sessionStorage?.getItem('eg_internal_clipboard') || null;
          } catch (_) {}
        }
        if (
          storedInternal !== null &&
          pasted.length > 0 &&
          pasted === storedInternal
        ) {
          return;
        }
      }
      e.preventDefault();
      onViolationRef.current('COPY_PASTE', {
        action: 'paste',
        source: 'EXTERNAL_CLIPBOARD',
        timestamp: new Date()
      });
    };

    // 4. Bắt các phím tắt DevTools, Reload, Save Page
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F12' || e.keyCode === 123) {
        e.preventDefault();
        onViolationRef.current('DEVTOOLS_OPEN', {
          trigger: 'F12',
          timestamp: new Date()
        });
        return;
      }

      if (e.ctrlKey && e.shiftKey && ['I', 'J', 'C', 'i', 'j', 'c'].includes(e.key)) {
        e.preventDefault();
        onViolationRef.current('DEVTOOLS_OPEN', {
          trigger: `Ctrl+Shift+${e.key.toUpperCase()}`,
          timestamp: new Date()
        });
        return;
      }

      if (e.ctrlKey && ['U', 'u'].includes(e.key)) {
        e.preventDefault();
        onViolationRef.current('DEVTOOLS_OPEN', {
          trigger: 'Ctrl+U',
          timestamp: new Date()
        });
        return;
      }

      if (e.ctrlKey && ['S', 's'].includes(e.key)) {
        e.preventDefault();
        return;
      }
    };

    // 5. Thoát toàn màn hình (có thời gian ân hạn 5s trước khi ghi nhận vi phạm)
    let fsGraceTimer: ReturnType<typeof setInterval> | null = null;
    const clearFsGraceTimer = () => {
      if (fsGraceTimer) {
        clearInterval(fsGraceTimer);
        fsGraceTimer = null;
      }
    };

    const handleFullscreenChange = () => {
      const isNowFull = Boolean(document.fullscreenElement);
      const wasFull = isFullscreenRef.current;
      isFullscreenRef.current = isNowFull;
      setIsFullscreenRef.current(isNowFull);

      if (isNowFull) {
        clearFsGraceTimer();
        onFsGraceChangeRef.current?.(null);
        onFsExitedChangeRef.current?.(false);
        return;
      }

      if (enableFsCheckRef.current && !isNowFull && wasFull) {
        onFsExitedChangeRef.current?.(true);
        const graceSeconds = Math.max(0, Math.ceil((fsGraceMsRef.current || 0) / 1000));
        if (graceSeconds <= 0) {
          onFsGraceChangeRef.current?.(0);
          onViolationRef.current('FULLSCREEN_EXIT', {
            reason: 'Thí sinh thoát chế độ toàn màn hình',
            timestamp: new Date()
          });
          return;
        }

        let remaining = graceSeconds;
        onFsGraceChangeRef.current?.(remaining);
        clearFsGraceTimer();
        fsGraceTimer = setInterval(() => {
          remaining -= 1;
          if (remaining <= 0) {
            clearFsGraceTimer();
            onFsGraceChangeRef.current?.(0);
            if (!document.fullscreenElement) {
              onViolationRef.current('FULLSCREEN_EXIT', {
                reason: `Thí sinh thoát chế độ toàn màn hình quá ${graceSeconds}s`,
                timestamp: new Date()
              });
            }
          } else {
            onFsGraceChangeRef.current?.(remaining);
          }
        }, 1000);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('copy', handleCopyOrCut);
    document.addEventListener('cut', handleCopyOrCut);
    document.addEventListener('paste', handlePaste);
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      clearBlurTimer();
      clearFsGraceTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('copy', handleCopyOrCut);
      document.removeEventListener('cut', handleCopyOrCut);
      document.removeEventListener('paste', handlePaste);
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [enabled]);
}
