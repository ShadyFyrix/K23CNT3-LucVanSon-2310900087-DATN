import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  GripHorizontal,
  Minimize2,
  Maximize2,
  RotateCcw,
  ShieldCheck,
  FlipHorizontal2
} from 'lucide-react';

type SizePreset = 'S' | 'M' | 'L';

const SIZE_WIDTHS: Record<SizePreset, number> = {
  S: 190,
  M: 256,
  L: 340,
};

const MIN_WIDTH = 168;
const MAX_WIDTH = 440;
const COLLAPSED_WIDTH = 152;
const COLLAPSED_HEIGHT = 38;

interface FloatingProctorCameraProps {
  bindVideoRef: (el: HTMLVideoElement | null) => void;
  cameraActive: boolean;
  studentName: string;
  trustScore: number;
  defaultMirrored?: boolean;
  onRetryCamera: () => void;
}

/**
 * Khung Camera AI Giám Sát dạng PiP nổi (Draggable + Resizable + Collapsible)
 * - Kéo thả tự do bằng thanh tiêu đề (tự kẹp trong viewport, hỗ trợ chuột & cảm ứng)
 * - Đổi kích cỡ bằng kéo góc dưới-phải hoặc 3 nút nhanh S / M / L
 * - Khi thu gọn thành pill nhỏ, vẫn giữ <video> mounted để luồng AI Proctoring không bị gián đoạn
 */
export const FloatingProctorCamera: React.FC<FloatingProctorCameraProps> = ({
  bindVideoRef,
  cameraActive,
  studentName,
  trustScore,
  defaultMirrored = false,
  onRetryCamera,
}) => {
  const [width, setWidth] = useState<number>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    if (vw < 1024) return MIN_WIDTH;
    if (vw < 1400) return MIN_WIDTH;
    return SIZE_WIDTHS.M;
  });
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    return vw < 640 || vw < 1400;
  });
  const [mirrored, setMirrored] = useState<boolean>(defaultMirrored);

  useEffect(() => {
    setMirrored(defaultMirrored);
  }, [defaultMirrored]);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    // Trên laptop/tablet/mobile (< 1400px, gồm 1366x768 & 1280x720): ghim pill thu gọn sát dưới thanh header góc phải
    // để không che danh sách câu hỏi (1, 2, 3...) ở cột trái lẫn đáp án C/D và nút điều hướng ở đáy
    if (vw < 1400) {
      return {
        x: Math.max(8, vw - COLLAPSED_WIDTH - 12),
        y: 68,
      };
    }
    // Trên màn hình rộng (>= 1400px): ghim cột trái phía trên thẻ trạng thái đồng bộ
    const initW = SIZE_WIDTHS.M;
    const boxH = Math.round((initW * 9) / 16) + 40;
    return {
      x: 16,
      y: Math.max(72, vh - boxH - 96),
    };
  });

  const prevIsMobileRef = useRef<boolean>(
    typeof window !== 'undefined' ? window.innerWidth < 1400 : false
  );

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 });

  const resizeRef = useRef<{
    active: boolean;
    startX: number;
    originWidth: number;
  }>({ active: false, startX: 0, originWidth: SIZE_WIDTHS.M });

  const containerRef = useRef<HTMLDivElement | null>(null);

  const clampPos = (x: number, y: number, curWidth: number, isCollapsed: boolean) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const boxW = isCollapsed ? COLLAPSED_WIDTH : curWidth;
    const boxH = isCollapsed ? COLLAPSED_HEIGHT : Math.round((curWidth * 9) / 16) + 40;
    return {
      x: Math.min(Math.max(8, x), Math.max(8, vw - boxW - 8)),
      y: Math.min(Math.max(60, y), Math.max(60, vh - boxH - 8)),
    };
  };

  // Kẹp lại vị trí khi cửa sổ đổi kích thước hoặc vào/thoát Fullscreen (tự thu gọn khi sang laptop/tablet/mobile < 1400px)
  useEffect(() => {
    const handleWindowResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const nowMobile = vw < 1400;
      if (nowMobile !== prevIsMobileRef.current) {
        prevIsMobileRef.current = nowMobile;
        if (nowMobile) {
          const nextW = MIN_WIDTH;
          setWidth(nextW);
          setCollapsed(true);
          setPos(clampPos(vw - COLLAPSED_WIDTH - 12, 68, nextW, true));
          return;
        }
        const nextW = SIZE_WIDTHS.M;
        const boxH = Math.round((nextW * 9) / 16) + 40;
        setWidth(nextW);
        setCollapsed(false);
        setPos(clampPos(16, vh - boxH - 96, nextW, false));
        return;
      }
      setPos((prev) => clampPos(prev.x, prev.y, width, collapsed));
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [width, collapsed]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (dragRef.current.active) {
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        setPos(clampPos(dragRef.current.originX + dx, dragRef.current.originY + dy, width, collapsed));
      } else if (resizeRef.current.active) {
        const dx = e.clientX - resizeRef.current.startX;
        const nextW = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(resizeRef.current.originWidth + dx)));
        setWidth(nextW);
        setPos((prev) => clampPos(prev.x, prev.y, nextW, false));
      }
    };

    const handlePointerUp = () => {
      dragRef.current.active = false;
      resizeRef.current.active = false;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [width, collapsed]);

  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
    };
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    resizeRef.current = {
      active: true,
      startX: e.clientX,
      originWidth: width,
    };
  };

  const applyPreset = (preset: SizePreset) => {
    const nextW = SIZE_WIDTHS[preset];
    setWidth(nextW);
    setCollapsed(false);
    setPos((prev) => clampPos(prev.x, prev.y, nextW, false));
  };

  const activePreset: SizePreset | null =
    Math.abs(width - SIZE_WIDTHS.S) <= 12
      ? 'S'
      : Math.abs(width - SIZE_WIDTHS.M) <= 12
      ? 'M'
      : Math.abs(width - SIZE_WIDTHS.L) <= 12
      ? 'L'
      : null;

  return (
    <div
      ref={containerRef}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: collapsed ? `${COLLAPSED_WIDTH}px` : `${width}px`,
      }}
      className="fixed z-40 select-none rounded-2xl border border-slate-700/80 bg-slate-950/92 text-slate-100 shadow-2xl shadow-black/40 backdrop-blur-md overflow-hidden transition-[box-shadow] hover:border-blue-500/60"
    >
      {/* Thanh tiêu đề kéo thả */}
      <div
        onPointerDown={startDrag}
        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-900/95 border-b border-slate-800 cursor-grab active:cursor-grabbing"
        title="Kéo để di chuyển khung Camera"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className={`w-2 h-2 rounded-full shrink-0 ${cameraActive ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
          <span className="text-[11px] font-semibold text-slate-200 truncate">
            {collapsed ? `Cam AI · ${trustScore}đ` : 'Camera AI'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!collapsed && (
            <div className="hidden sm:flex items-center bg-slate-950/90 rounded-md p-0.5 border border-slate-800 mr-0.5">
              {(['S', 'M', 'L'] as SizePreset[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`px-1.5 py-0.5 text-[10px] font-bold rounded transition cursor-pointer ${
                    activePreset === p
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title={`Kích thước ${p}`}
                >
                  {p}
                </button>
              ))}
            </div>
          )}

          {!collapsed && (
            <>
              <button
                type="button"
                onClick={() => setMirrored((m) => !m)}
                className={`p-1 rounded transition cursor-pointer ${
                  mirrored ? 'text-blue-400 bg-blue-500/15' : 'text-slate-400 hover:text-white'
                }`}
                title={mirrored ? 'Đang bật lật gương · Bấm để xem đúng chiều thực tế' : 'Đang xem đúng chiều thực tế · Bấm để lật gương'}
                aria-label="Lật gương Camera"
              >
                <FlipHorizontal2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onRetryCamera}
                className="p-1 text-slate-400 hover:text-white rounded transition cursor-pointer"
                title="Làm mới Webcam"
                aria-label="Làm mới Webcam"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !collapsed;
              setCollapsed(next);
              setPos((prev) => clampPos(prev.x, prev.y, width, next));
            }}
            className="p-1 text-slate-400 hover:text-white rounded transition cursor-pointer"
            title={collapsed ? 'Mở rộng khung Camera' : 'Thu gọn khung Camera'}
            aria-label={collapsed ? 'Mở rộng khung Camera' : 'Thu gọn khung Camera'}
          >
            {collapsed ? <Maximize2 className="w-3 h-3" /> : <Minimize2 className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Luồng Video — luôn giữ mounted kể cả khi thu gọn để AI capture không bị ngắt */}
      <div className={collapsed ? 'w-px h-px overflow-hidden opacity-0 pointer-events-none' : 'relative aspect-video bg-slate-950'}>
        <video
          ref={bindVideoRef}
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          controlsList="nodownload noplaybackrate"
          className={`w-full h-full object-cover ${mirrored ? 'transform -scale-x-100' : ''}`}
        />

        {!cameraActive && !collapsed && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/95 text-slate-300 p-3 text-center z-10">
            <Camera className="w-5 h-5 mb-1.5 text-amber-400" />
            <span className="text-[11px] mb-2">Mất tín hiệu Webcam</span>
            <button
              type="button"
              onClick={onRetryCamera}
              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold rounded-lg transition cursor-pointer"
            >
              Bật lại
            </button>
          </div>
        )}

        {!collapsed && (
          <>
            <div className="absolute bottom-1.5 left-2 right-7 flex items-center justify-between pointer-events-none">
              <span className="px-2 py-0.5 rounded-full bg-slate-950/75 text-[10px] font-medium text-slate-200 truncate max-w-[75%] backdrop-blur-xs">
                {studentName}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded-full bg-slate-950/80 text-[10px] font-mono font-bold inline-flex items-center gap-0.5 ${
                  trustScore >= 80
                    ? 'text-emerald-400'
                    : trustScore >= 50
                    ? 'text-amber-400'
                    : 'text-rose-400'
                }`}
              >
                <ShieldCheck className="w-2.5 h-2.5" />
                {trustScore}
              </span>
            </div>

            {/* Góc kéo thay đổi kích cỡ tự do */}
            <div
              onPointerDown={startResize}
              title="Kéo góc để thay đổi kích thước Camera"
              className="absolute bottom-0 right-0 w-5 h-5 cursor-nwse-resize flex items-end justify-end p-1 text-slate-400 hover:text-blue-400"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
