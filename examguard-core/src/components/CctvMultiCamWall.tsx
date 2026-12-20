import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Eye,
  EyeOff,
  Grid2x2,
  Grid3x3,
  Maximize2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sliders,
  Square,
  Users,
  Video,
  VideoOff,
  X
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../api/apiClient';
import { Modal } from './Modal';

export interface CctvAlertItem {
  roomId: string;
  cameraId?: string;
  cameraName?: string;
  seatKey?: string;
  eventType: string;
  severity?: string;
  peopleCount?: number;
  detectedObjects?: string[];
  snapshotUrl?: string;
  time: string;
}

interface CctvStreamStatus {
  camera_id: string;
  room_id: string;
  camera_name: string;
  position: string;
  stream_url: string;
  source_type?: string;
  resolution?: string;
  is_running: boolean;
  connection_status: string;
  actual_ai_fps: number;
  inference_ms: number;
  people_count: number;
  detected_objects_count: number;
  current_state: string;
  last_error?: string;
}

interface CctvMultiCamWallProps {
  room: any;
  cctvAlerts: CctvAlertItem[];
  onOpenConfig: () => void;
  onViewSnapshot: (url: string) => void;
}

export const CctvMultiCamWall: React.FC<CctvMultiCamWallProps> = ({
  room,
  cctvAlerts,
  onOpenConfig,
  onViewSnapshot
}) => {
  const [streams, setStreams] = useState<CctvStreamStatus[]>([]);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [gridMode, setGridMode] = useState<'1x1' | '2x2' | '3x3'>('2x2');
  const [showOverlay, setShowOverlay] = useState(true);
  const [streamNonce, setStreamNonce] = useState(() => Date.now());
  const [streamTicket, setStreamTicket] = useState<string>('');
  const [expandedCamera, setExpandedCamera] = useState<{ cameraId: string; name: string } | null>(null);

  const fetchStreamTicket = useCallback(async () => {
    try {
      const res = await apiClient.post('/api/proctor/cctv/stream-ticket');
      if (res.data?.success && res.data?.ticket) {
        setStreamTicket(String(res.data.ticket));
      }
    } catch {
      // ignore ticket refresh errors when offline
    }
  }, []);

  useEffect(() => {
    fetchStreamTicket();
    const t = setInterval(fetchStreamTicket, 45000);
    return () => clearInterval(t);
  }, [fetchStreamTicket]);

  // Quick-add test camera (dành cho test nhanh không cần lưu trước vào phòng)
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickCamName, setQuickCamName] = useState('Camera Test');
  const [quickCamUrl, setQuickCamUrl] = useState('usb://0');
  const [defaultCctvFps, setDefaultCctvFps] = useState<number>(3);

  useEffect(() => {
    apiClient
      .get('/proctor/config/public')
      .then((res) => {
        const fps = Number(res.data?.config?.cctvAiTargetFps);
        if (Number.isFinite(fps) && fps >= 0.5) {
          setDefaultCctvFps(fps);
        }
      })
      .catch(() => {});
  }, []);

  const roomId = room?._id || room?.code || '';

  const fetchStatuses = useCallback(async () => {
    if (!roomId) return;
    setLoadingStatus(true);
    try {
      const res = await apiClient.get('/api/proctor/cctv/status', {
        params: { roomId }
      });
      if (res.data) {
        setStreams(res.data.streams || []);
      }
    } catch {
      // Flask có thể chưa bật
    } finally {
      setLoadingStatus(false);
    }
  }, [roomId]);

  useEffect(() => {
    fetchStatuses();
    const timer = setInterval(fetchStatuses, 5000);
    return () => clearInterval(timer);
  }, [fetchStatuses]);

  // Hợp nhất camera đã cấu hình trong phòng + camera test đang chạy
  const mergedCameras = useMemo(() => {
    const configured: any[] = Array.isArray(room?.cameras) && room.cameras.length > 0
      ? room.cameras
      : (room?.rtspCameraUrl
        ? [{
            cameraId: `${room.code || 'ROOM'}_CAM1`,
            name: `Camera ${room.code || ''}`,
            position: 'CENTER_CEILING',
            streamUrl: room.rtspCameraUrl,
            targetFps: defaultCctvFps,
            seatRois: room.polygonRoi || []
          }]
        : []);

    const runningMap = new Map<string, CctvStreamStatus>();
    streams.forEach((s) => runningMap.set(s.camera_id, s));

    const items = configured.map((cam) => {
      const live = runningMap.get(cam.cameraId);
      runningMap.delete(cam.cameraId);
      return {
        cameraId: cam.cameraId,
        name: cam.name || cam.cameraId,
        position: cam.position || 'CENTER_CEILING',
        streamUrl: cam.streamUrl,
        targetFps: cam.targetFps || defaultCctvFps,
        seatRois: cam.seatRois || [],
        live
      };
    });

    // Thêm các camera chạy nhanh chưa có trong MongoDB room.cameras
    runningMap.forEach((live) => {
      items.push({
        cameraId: live.camera_id,
        name: live.camera_name || live.camera_id,
        position: live.position || 'CENTER_CEILING',
        streamUrl: live.stream_url,
        targetFps: defaultCctvFps,
        seatRois: [],
        live
      });
    });

    return items;
  }, [room, streams, defaultCctvFps]);

  const activeCount = mergedCameras.filter((c) => c.live?.is_running).length;
  const totalPeople = mergedCameras.reduce((sum, c) => sum + (c.live?.people_count || 0), 0);

  const handleStartAll = async () => {
    if (!roomId) return;
    setBusyAction(true);
    try {
      const res = await apiClient.post(`/api/proctor/cctv/start-room/${roomId}`);
      if (res.data?.success) {
        toast.success(res.data.message || 'Đã kích hoạt các camera phòng thi');
        setStreamNonce(Date.now());
        await fetchStatuses();
      } else {
        toast.error(res.data?.message || 'Không thể bật camera');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Chưa thể kích hoạt camera lúc này. Vui lòng thử lại sau.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStopAll = async () => {
    if (!roomId) return;
    setBusyAction(true);
    try {
      const res = await apiClient.post(`/api/proctor/cctv/stop-room/${roomId}`);
      if (res.data?.success) {
        toast.success(res.data.message || 'Đã dừng toàn bộ camera');
        await fetchStatuses();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Không thể dừng camera');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStartSingle = async (cam: any) => {
    if (!cam.streamUrl) {
      toast.error('Camera chưa có địa chỉ Stream URL');
      return;
    }
    setBusyAction(true);
    try {
      const res = await apiClient.post('/api/proctor/cctv/start-camera', {
        cameraId: cam.cameraId,
        roomId,
        cameraName: cam.name,
        position: cam.position,
        streamUrl: cam.streamUrl,
        targetFps: cam.targetFps || defaultCctvFps,
        seatRois: cam.seatRois || []
      });
      if (res.data?.success) {
        toast.success(`Đã bật ${cam.name}`);
        setStreamNonce(Date.now());
        await fetchStatuses();
      } else {
        toast.error(res.data?.message || 'Không thể bật camera');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi bật camera');
    } finally {
      setBusyAction(false);
    }
  };

  const handleStopSingle = async (cameraId: string, name: string) => {
    setBusyAction(true);
    try {
      const res = await apiClient.post('/api/proctor/cctv/stop-camera', { cameraId });
      if (res.data?.success) {
        toast.success(`Đã dừng ${name}`);
        await fetchStatuses();
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Lỗi dừng camera');
    } finally {
      setBusyAction(false);
    }
  };

  const handleQuickAddAndStart = async () => {
    if (!quickCamUrl.trim()) {
      toast.error('Vui lòng nhập đường dẫn RTSP / HTTP / USB Webcam');
      return;
    }
    setBusyAction(true);
    try {
      const cid = `${room?.code || 'ROOM'}_QUICK_${Date.now().toString().slice(-4)}`;
      const res = await apiClient.post('/api/proctor/cctv/start-camera', {
        cameraId: cid,
        roomId,
        cameraName: quickCamName.trim() || 'Camera Test',
        position: 'CENTER_CEILING',
        streamUrl: quickCamUrl.trim(),
        targetFps: defaultCctvFps
      });
      if (res.data?.success) {
        toast.success('Đã kết nối và bật phân tích camera!');
        setShowQuickAdd(false);
        setStreamNonce(Date.now());
        await fetchStatuses();
      } else {
        toast.error(res.data?.message || 'Không thể mở luồng camera');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Chưa thể mở luồng hình ảnh từ thiết bị này. Vui lòng thử lại.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCaptureCameraSnapshot = async (cameraId: string) => {
    try {
      const resp = await apiClient.get(`/api/proctor/cctv/snapshot/${encodeURIComponent(cameraId)}?overlay=1`, {
        responseType: 'blob'
      });
      const blob = resp.data as Blob;
      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64 = reader.result as string;
        try {
          const saveRes = await apiClient.post('/api/proctor/save-snapshot', {
            imageBase64: base64,
            cameraId,
            note: `Chụp ảnh bằng chứng trực tiếp từ CCTV ${cameraId}`
          });
          if (saveRes.data?.success) {
            toast.success('Đã chụp và lưu bằng chứng CCTV!');
            onViewSnapshot(saveRes.data.snapshotUrl);
          }
        } catch {
          onViewSnapshot(base64);
        }
      };
      reader.readAsDataURL(blob);
    } catch {
      toast.error('Không thể chụp snapshot từ camera');
    }
  };

  const gridClass =
    gridMode === '1x1'
      ? 'grid-cols-1'
      : gridMode === '3x3'
      ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
      : 'grid-cols-1 md:grid-cols-2';

  return (
    <div className="space-y-4">
      {/* Toolbar điều khiển Multi-Camera */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleStartAll}
            disabled={busyAction || mergedCameras.length === 0}
            className="px-3 py-1.5 min-h-[36px] rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white text-xs font-bold flex items-center space-x-1.5 cursor-pointer transition"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Bật Tất Cả ({mergedCameras.length})</span>
          </button>

          <button
            type="button"
            onClick={handleStopAll}
            disabled={busyAction || activeCount === 0}
            className="px-3 py-1.5 min-h-[36px] rounded-lg bg-rose-700 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-bold flex items-center space-x-1.5 cursor-pointer transition"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Dừng Tất Cả</span>
          </button>

          <button
            type="button"
            aria-pressed={showQuickAdd}
            onClick={() => setShowQuickAdd(!showQuickAdd)}
            className="px-3 py-1.5 min-h-[36px] rounded-lg bg-[var(--color-electric)]/15 hover:bg-[var(--color-electric)]/25 text-[var(--color-royal)] dark:text-[var(--color-azure)] border border-[var(--color-electric)]/30 text-xs font-bold flex items-center space-x-1.5 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm Nhanh Camera Test</span>
          </button>

          <button
            type="button"
            onClick={onOpenConfig}
            className="px-3 py-1.5 min-h-[36px] rounded-lg bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-bold flex items-center space-x-1.5 cursor-pointer transition"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Cấu Hình Camera & ROI</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center space-x-2 px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] text-[11px] font-mono text-cyan-700 dark:text-cyan-300 border border-[var(--color-rule)]">
            <Users className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            <span>Đang theo dõi: {totalPeople} người • {activeCount} camera</span>
          </div>

          <button
            type="button"
            aria-pressed={showOverlay}
            onClick={() => {
              setShowOverlay(!showOverlay);
              setStreamNonce(Date.now());
            }}
            className={`px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-bold flex items-center space-x-1 border cursor-pointer transition ${
              showOverlay
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-800 dark:text-cyan-300'
                : 'bg-[var(--color-paper-3)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
            }`}
            title="Bật/tắt khung xương AI Skeleton & vùng bàn ROI"
          >
            {showOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>AI Overlay</span>
          </button>

          <div className="flex items-center bg-[var(--color-paper-3)] border border-[var(--color-rule)] rounded-lg p-0.5 text-[11px] font-bold">
            {(['1x1', '2x2', '3x3'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={gridMode === mode}
                onClick={() => setGridMode(mode)}
                className={`px-2.5 py-1 min-h-[30px] rounded-md cursor-pointer transition flex items-center space-x-1 ${
                  gridMode === mode
                    ? 'bg-[var(--color-paper)] text-[var(--color-ink)] shadow-2xs'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                }`}
              >
                {mode === '3x3' ? <Grid3x3 className="w-3 h-3" /> : <Grid2x2 className="w-3 h-3" />}
                <span>{mode}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-label="Làm mới trạng thái camera"
            onClick={fetchStatuses}
            className="min-w-[36px] min-h-[36px] p-1.5 flex items-center justify-center rounded-lg bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] cursor-pointer transition"
            title="Làm mới trạng thái"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Form thêm nhanh Camera Test (Webcam USB / IP Webcam / RTSP) */}
      {showQuickAdd && (
        <div className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-cyan-800 dark:text-cyan-300">
              Kết nối nhanh camera hoặc luồng video
            </span>
            <button
              type="button"
              aria-label="Đóng biểu mẫu thêm nhanh camera"
              onClick={() => setShowQuickAdd(false)}
              className="min-w-[32px] min-h-[32px] p-1 flex items-center justify-center rounded-lg text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper)] cursor-pointer transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                setQuickCamName('Webcam Laptop (USB)');
                setQuickCamUrl('usb://0');
              }}
              className="px-2.5 py-1.5 min-h-[32px] rounded-md bg-[var(--color-paper)] hover:bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-ink)] font-mono cursor-pointer transition"
            >
              Webcam USB (usb://0)
            </button>
            <button
              type="button"
              onClick={() => {
                setQuickCamName('Điện thoại IP Webcam');
                setQuickCamUrl('http://192.168.1.50:8080/video');
              }}
              className="px-2.5 py-1.5 min-h-[32px] rounded-md bg-[var(--color-paper)] hover:bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-ink)] font-mono cursor-pointer transition"
            >
              IP Webcam ĐT (HTTP)
            </button>
            <button
              type="button"
              onClick={() => {
                setQuickCamName('MediaMTX RTSP Cam 1');
                setQuickCamUrl('rtsp://127.0.0.1:8554/p302_front');
              }}
              className="px-2.5 py-1.5 min-h-[32px] rounded-md bg-[var(--color-paper)] hover:bg-[var(--color-paper-3)] border border-[var(--color-rule)] text-[var(--color-ink)] font-mono cursor-pointer transition"
            >
              MediaMTX RTSP (8554)
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              aria-label="Tên camera mới"
              value={quickCamName}
              onChange={(e) => setQuickCamName(e.target.value)}
              placeholder="Tên camera (VD: Góc Trước Trái)"
              className="sm:col-span-4 px-3 py-2 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-base sm:text-xs text-[var(--color-ink)] outline-none focus:border-[var(--color-azure)]"
            />
            <input
              type="text"
              aria-label="Đường dẫn luồng Camera (RTSP, HTTP hoặc USB)"
              value={quickCamUrl}
              onChange={(e) => setQuickCamUrl(e.target.value)}
              placeholder="rtsp://... hoặc http://.../video hoặc usb://0"
              className="sm:col-span-6 px-3 py-2 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] text-base sm:text-xs text-[var(--color-ink)] font-mono outline-none focus:border-[var(--color-azure)]"
            />
            <button
              type="button"
              onClick={handleQuickAddAndStart}
              disabled={busyAction}
              className="sm:col-span-2 px-3 py-2 min-h-[36px] rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Chạy Ngay
            </button>
          </div>
        </div>
      )}

      {/* Lưới Camera Multi-View */}
      {mergedCameras.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--color-rule)] p-10 text-center space-y-3 bg-[var(--color-paper-2)]">
          <VideoOff className="w-10 h-10 mx-auto text-[var(--color-muted)]" />
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-[var(--color-ink)]">
              Phòng {room?.code || ''} chưa cấu hình Camera CCTV
            </h4>
            <p className="text-xs text-[var(--color-ink-2)] max-w-md mx-auto">
              Bạn có thể bấm <b>&quot;Cấu Hình Camera & ROI&quot;</b> để thêm nhiều camera (Hikvision, Dahua, Uniview, ONVIF) hoặc dùng <b>&quot;Thêm Nhanh Camera Test&quot;</b> để thử bằng Webcam USB / điện thoại ngay lập tức.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowQuickAdd(true)}
              className="px-4 py-2 min-h-[38px] rounded-xl bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-bold cursor-pointer"
            >
              Test Nhanh Bằng Webcam / ĐT
            </button>
            <button
              type="button"
              onClick={onOpenConfig}
              className="px-4 py-2 min-h-[38px] rounded-xl bg-[var(--color-paper-3)] hover:bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-bold cursor-pointer"
            >
              Mở Cấu Hình Phòng
            </button>
          </div>
        </div>
      ) : (
        <div className={`grid ${gridClass} gap-4`}>
          {mergedCameras.map((cam) => {
            const isRunning = Boolean(cam.live?.is_running);
            const connStatus = cam.live?.connection_status || 'STOPPED';
            const streamSrc = `/api/proctor/cctv/stream/${encodeURIComponent(cam.cameraId)}?overlay=${showOverlay ? 1 : 0}&n=${streamNonce}${streamTicket ? `&token=${encodeURIComponent(streamTicket)}` : ''}`;

            return (
              <div
                key={cam.cameraId}
                className="rounded-2xl overflow-hidden border border-[var(--color-rule)] bg-slate-950 shadow-sm flex flex-col"
              >
                {/* Header Camera Tile */}
                <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs">
                  <div className="flex items-center space-x-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        connStatus === 'LIVE'
                          ? 'bg-emerald-400'
                          : connStatus === 'RECONNECTING' || connStatus === 'CONNECTING'
                          ? 'bg-amber-400'
                          : 'bg-slate-500'
                      }`}
                    />
                    <span className="font-bold text-white truncate">{cam.name}</span>
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 shrink-0">
                      {cam.position}
                    </span>
                  </div>

                  <div className="flex items-center space-x-1.5 shrink-0">
                    {isRunning && (
                      <span className="text-[11px] font-mono text-cyan-300 bg-cyan-950/60 px-1.5 py-0.5 rounded border border-cyan-800/50">
                        {cam.live?.people_count || 0} người • {cam.live?.actual_ai_fps || 0} FPS
                      </span>
                    )}
                    {cam.seatRois?.length > 0 && (
                      <span className="text-[11px] font-mono text-amber-300 bg-amber-950/50 px-1.5 py-0.5 rounded">
                        {cam.seatRois.length} ROI
                      </span>
                    )}
                  </div>
                </div>

                {/* Khung Video Live / Offline */}
                <div className="relative aspect-video bg-slate-950 flex items-center justify-center overflow-hidden">
                  {isRunning ? (
                    <img
                      src={streamSrc}
                      alt={cam.name}
                      className="w-full h-full object-contain bg-black"
                    />
                  ) : (
                    <div className="text-center p-4 space-y-2">
                      <Video className="w-8 h-8 mx-auto text-slate-500" />
                      <p className="text-xs text-slate-300 font-mono truncate max-w-[260px]">
                        {cam.streamUrl || 'Chưa cấu hình luồng video'}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleStartSingle(cam)}
                        disabled={busyAction}
                        className="px-3.5 py-1.5 min-h-[34px] rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Bật camera</span>
                      </button>
                    </div>
                  )}

                  {isRunning && cam.live?.last_error && (
                    <div className="absolute bottom-2 left-2 right-2 px-2.5 py-1 rounded bg-rose-950/90 border border-rose-500/50 text-[11px] text-rose-200 truncate">
                      {cam.live.last_error}
                    </div>
                  )}
                </div>

                {/* Footer Action Controls */}
                <div className="px-3 py-2 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-[11px]">
                  <span className="text-slate-300 font-mono truncate mr-2">
                    {isRunning
                      ? `${cam.live?.resolution || 'HD'} • ${cam.live?.inference_ms || 0}ms/khung hình`
                      : 'Trạng thái: Đang tắt'}
                  </span>

                  <div className="flex items-center space-x-1.5 shrink-0">
                    {isRunning ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCaptureCameraSnapshot(cam.cameraId)}
                          className="px-2.5 py-1 min-h-[28px] rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 font-semibold flex items-center space-x-1 cursor-pointer"
                        >
                          <Camera className="w-3 h-3" />
                          <span>Chụp</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Phóng to camera ${cam.name}`}
                          onClick={() => setExpandedCamera({ cameraId: cam.cameraId, name: cam.name })}
                          className="min-w-[28px] min-h-[28px] p-1 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                          title="Phóng to"
                        >
                          <Maximize2 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStopSingle(cam.cameraId, cam.name)}
                          disabled={busyAction}
                          className="px-2.5 py-1 min-h-[28px] rounded bg-rose-700 hover:bg-rose-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          Dừng
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStartSingle(cam)}
                        disabled={busyAction}
                        className="px-2.5 py-1 min-h-[28px] rounded bg-emerald-700 hover:bg-emerald-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Bật camera
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Nhật ký Cảnh báo Hành vi CCTV Realtime */}
      <div className="rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-[var(--color-ink)] flex items-center space-x-1.5">
            <Radio className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <span>Cảnh báo từ camera phòng thi</span>
          </span>
          <span className="text-[11px] font-mono text-[var(--color-muted)]">{cctvAlerts.length} sự kiện gần nhất</span>
        </div>

        {cctvAlerts.length === 0 ? (
          <p className="text-xs text-[var(--color-muted)] py-2">
            Chưa ghi nhận bất thường hành vi nào từ các camera CCTV.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1">
            {cctvAlerts.map((al, idx) => (
              <div
                key={`${al.cameraId || al.roomId}_${al.time}_${idx}`}
                className="p-2.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center space-x-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span className="font-bold text-[var(--color-ink)] truncate">{al.eventType}</span>
                    {al.seatKey && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-mono text-[11px] font-bold">
                        Bàn {al.seatKey}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--color-muted)] font-mono truncate">
                    {al.cameraName || al.roomId} • {al.time}
                    {al.peopleCount !== undefined ? ` • ${al.peopleCount} người` : ''}
                  </div>
                </div>
                {al.snapshotUrl && (
                  <button
                    type="button"
                    onClick={() => onViewSnapshot(al.snapshotUrl!)}
                    className="px-2.5 py-1 min-h-[30px] rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-800 dark:text-cyan-300 font-bold text-[11px] shrink-0 cursor-pointer"
                  >
                    Xem ảnh
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal phóng to 1 Camera */}
      <Modal
        isOpen={Boolean(expandedCamera)}
        onClose={() => setExpandedCamera(null)}
        title={expandedCamera ? `${expandedCamera.name} — Giám Sát Toàn Màn Hình` : ''}
        maxWidth="max-w-5xl"
      >
        {expandedCamera && (
          <div className="aspect-video bg-slate-950 rounded-xl overflow-hidden border border-[var(--color-rule)] flex items-center justify-center">
            <img
              src={`/api/proctor/cctv/stream/${encodeURIComponent(expandedCamera.cameraId)}?overlay=${showOverlay ? 1 : 0}&n=${streamNonce}${streamTicket ? `&token=${encodeURIComponent(streamTicket)}` : ''}`}
              alt={expandedCamera.name}
              className="w-full h-full object-contain"
            />
          </div>
        )}
      </Modal>
    </div>
  );
};
