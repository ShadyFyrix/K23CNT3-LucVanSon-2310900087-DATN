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
}: UseAntiCheatOptions) {
  const onViolationRef = useRef(onViolation);
  const isFullscreenRef = useRef(isFullscreen);
  const setIsFullscreenRef = useRef(setIsFullscreen);
  const allowInternalRef = useRef(allowInternalCopyPaste);
  const enableBlurRef = useRef(enableWindowBlur);
  const blurGraceRef = useRef(windowBlurGraceMs);
  const enableFsCheckRef = useRef(enableFullscreenCheck);
  const internalClipboardRef = useRef<string | null>(null);

  useEffect(() => {
    onViolationRef.current = onViolation;
    isFullscreenRef.current = isFullscreen;
    setIsFullscreenRef.current = setIsFullscreen;
    allowInternalRef.current = allowInternalCopyPaste;
    enableBlurRef.current = enableWindowBlur;
    blurGraceRef.current = windowBlurGraceMs;
    enableFsCheckRef.current = enableFullscreenCheck;
  }, [
    onViolation,
    isFullscreen,
    setIsFullscreen,
    allowInternalCopyPaste,
    enableWindowBlur,
    windowBlurGraceMs,
    enableFullscreenCheck,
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

    // 2. Chặn chuột phải ngoài vùng soạn thảo (cho phép thao tác trong ô code/văn bản nếu cần, chặn phần đề thi)
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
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
          return;
        }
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
        if (
          internalClipboardRef.current !== null &&
          pasted.length > 0 &&
          pasted === internalClipboardRef.current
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

    // 5. Thoát toàn màn hình
    const handleFullscreenChange = () => {
      const isNowFull = Boolean(document.fullscreenElement);
      const wasFull = isFullscreenRef.current;
      isFullscreenRef.current = isNowFull;
      setIsFullscreenRef.current(isNowFull);
      if (enableFsCheckRef.current && !isNowFull && wasFull) {
        onViolationRef.current('FULLSCREEN_EXIT', {
          reason: 'Thí sinh thoát chế độ toàn màn hình',
          timestamp: new Date()
        });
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
