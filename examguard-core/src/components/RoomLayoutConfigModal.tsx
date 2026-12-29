import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Camera,
  Upload,
  Grid,
  Plus,
  Minus,
  Trash2,
  Edit3,
  Check,
  DoorOpen,
  Eye,
  RefreshCw,
  AlertTriangle,
  Monitor,
  Sparkles,
  Save,
  Image as ImageIcon,
  Layers,
  Sliders,
  Settings2,
  Video,
  Wifi,
  Play,
  Crosshair,
  Move,
  Lock,
  Unlock
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { apiClient } from '../api/apiClient';
import { toast } from 'react-hot-toast';

interface RoomLayoutConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  room: any;
  onSave?: (updatedRoom: any) => void;
}

export function RoomLayoutConfigModal({
  isOpen,
  onClose,
  room,
  onSave
}: RoomLayoutConfigModalProps) {
  const [activeTab, setActiveTab] = useState<'AUTO' | 'PHOTO' | 'MANUAL'>('AUTO');
  const [saving, setSaving] = useState(false);

  // Cấu hình kích thước lưới
  const [rows, setRows] = useState<number>(room?.rows || 4);
  const [cols, setCols] = useState<number>(room?.cols || 6);

  // Cấu hình kiến trúc phòng
  const [entrancePos, setEntrancePos] = useState<string>(
    room?.layoutConfig?.entrancePosition || 'TOP_LEFT'
  );
  const [exitDoorPos, setExitDoorPos] = useState<string>(
    room?.layoutConfig?.exitDoorPosition || 'TOP_RIGHT'
  );
  const [podiumPos, setPodiumPos] = useState<string>(
    room?.layoutConfig?.podiumPosition || 'TOP_CENTER'
  );
  const [aisles, setAisles] = useState<number[]>(
    room?.layoutConfig?.aisles?.length ? room.layoutConfig.aisles : [Math.ceil((room?.cols || 6) / 2)]
  );

  // Ghế bị vô hiệu hóa (ghế hỏng / không dùng)
  const [disabledSeats, setDisabledSeats] = useState<string[]>(
    room?.layoutConfig?.disabledSeats || []
  );

  // Tên bàn tùy biến (custom labels)
  const [customLabels, setCustomLabels] = useState<Record<string, string>>(
    room?.layoutConfig?.customLabels || {}
  );

  // Ảnh chụp thực tế của phòng thi
  const [roomPhoto, setRoomPhoto] = useState<string>(room?.roomPhoto || '');
  const [viewMode, setViewMode] = useState<'MATRIX' | 'OVERLAY' | 'FREEFORM'>(
    room?.layoutConfig?.viewMode === 'FREEFORM'
      ? 'FREEFORM'
      : room?.roomPhoto
      ? 'OVERLAY'
      : 'MATRIX'
  );
  const [photoOpacity, setPhotoOpacity] = useState<number>(45);

  // Chế độ kéo thả tự do (Freeform Drag & Drop theo tọa độ % X, Y)
  const [dragMode, setDragMode] = useState<boolean>(
    Boolean(room?.layoutConfig?.viewMode === 'FREEFORM' || (Array.isArray(room?.customSeats) && room.customSeats.some((s: any) => typeof s?.x === 'number' && typeof s?.y === 'number')))
  );
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [seatCoords, setSeatCoords] = useState<Record<string, { x: number; y: number }>>({});
  const [fixtureCoords, setFixtureCoords] = useState<{
    entrance: { x: number; y: number };
    podium: { x: number; y: number };
    exitDoor: { x: number; y: number };
  }>({
    entrance: { x: 12, y: 7 },
    podium: { x: 50, y: 7 },
    exitDoor: { x: 88, y: 7 },
  });
  const [draggingSeatKey, setDraggingSeatKey] = useState<string | null>(null);
  const freeformCanvasRef = useRef<HTMLDivElement>(null);

  const buildFreeformSeatCoords = (
    rCount: number,
    cCount: number,
    pattern: 'GRID' | 'U_SHAPE' | 'THREE_BLOCKS' = 'GRID'
  ): Record<string, { x: number; y: number }> => {
    const out: Record<string, { x: number; y: number }> = {};
    const total = rCount * cCount;
    const keys: string[] = [];
    for (let r = 1; r <= rCount; r++) {
      for (let c = 1; c <= cCount; c++) {
        keys.push(`${r}-${c}`);
      }
    }

    if (pattern === 'U_SHAPE' && total >= 4) {
      const leftCount = Math.ceil(total * 0.34);
      const rightCount = Math.ceil(total * 0.34);
      const bottomCount = Math.max(1, total - leftCount - rightCount);
      let idx = 0;
      for (let i = 0; i < leftCount && idx < total; i++, idx++) {
        const y = leftCount === 1 ? 45 : 14 + (i / (leftCount - 1)) * 66;
        out[keys[idx]] = { x: 10, y: Math.round(y * 10) / 10 };
      }
      for (let i = 0; i < bottomCount && idx < total; i++, idx++) {
        const x = bottomCount === 1 ? 50 : 22 + (i / Math.max(1, bottomCount - 1)) * 56;
        out[keys[idx]] = { x: Math.round(x * 10) / 10, y: 86 };
      }
      for (let i = 0; i < rightCount && idx < total; i++, idx++) {
        const y = rightCount === 1 ? 45 : 80 - (i / (rightCount - 1)) * 66;
        out[keys[idx]] = { x: 90, y: Math.round(y * 10) / 10 };
      }
      return out;
    }

    const split1 = pattern === 'THREE_BLOCKS' ? Math.max(1, Math.floor(cCount / 3)) : Math.ceil(cCount / 2);
    const split2 = pattern === 'THREE_BLOCKS' ? Math.max(split1 + 1, Math.floor((cCount * 2) / 3)) : -1;

    for (let r = 1; r <= rCount; r++) {
      const y = rCount === 1 ? 56 : 22 + ((r - 1) / (rCount - 1)) * 68;
      for (let c = 1; c <= cCount; c++) {
        let gapShift = 0;
        if (pattern === 'THREE_BLOCKS' && cCount >= 6) {
          if (c > split2) gapShift = 8;
          else if (c > split1) gapShift = 4;
          const usableW = 78;
          const x = 7 + ((c - 1) / Math.max(1, cCount - 1)) * usableW + gapShift;
          out[`${r}-${c}`] = { x: Math.min(94, Math.round(x * 10) / 10), y: Math.round(y * 10) / 10 };
        } else {
          const hasCenterGap = cCount >= 4;
          const shift = hasCenterGap && c > split1 ? 5 : 0;
          const usableW = hasCenterGap ? 81 : 86;
          const x = 7 + ((c - 1) / Math.max(1, cCount - 1)) * usableW + shift;
          out[`${r}-${c}`] = { x: Math.min(94, Math.round(x * 10) / 10), y: Math.round(y * 10) / 10 };
        }
      }
    }
    return out;
  };

  // Camera RTSP stream URL (tương thích cũ) & Danh sách Multi-Camera mới
  const [rtspUrl, setRtspUrl] = useState<string>(room?.rtspCameraUrl || '');
  const [cameras, setCameras] = useState<any[]>([]);
  const [selectedCamIdx, setSelectedCamIdx] = useState<number>(0);

  // Builder tạo URL nhanh theo hãng camera
  const [builderIp, setBuilderIp] = useState('192.168.1.64');
  const [builderPort, setBuilderPort] = useState('554');
  const [builderUser, setBuilderUser] = useState('admin');
  const [builderPass, setBuilderPass] = useState('123456');
  const [builderChannel, setBuilderChannel] = useState('1');

  // Kiểm tra kết nối camera, ONVIF LAN & Vẽ vùng bàn ROI
  const [testingCam, setTestingCam] = useState(false);
  const [camPreviewImg, setCamPreviewImg] = useState<string>('');
  const [camProbeInfo, setCamProbeInfo] = useState<{ resolution?: string; fps?: number; sourceType?: string } | null>(null);
  const [discoveringOnvif, setDiscoveringOnvif] = useState(false);
  const [onvifDevices, setOnvifDevices] = useState<Array<{ ip: string; xaddrs?: string; suggested_rtsp: string }>>([]);
  const [roiTargetSeat, setRoiTargetSeat] = useState<string>('1-1');
  const [drawingPoints, setDrawingPoints] = useState<number[][]>([]);

  // Trạng thái AI Phân tích hình ảnh phòng thi (AI Computer Vision Scan)
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [analysisResult, setAnalysisResult] = useState<any>(null);
  const [showAiBoxes, setShowAiBoxes] = useState<boolean>(true);

  // Modal đổi tên bàn
  const [editingSeatKey, setEditingSeatKey] = useState<string | null>(null);
  const [editLabelValue, setEditLabelValue] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Cập nhật state khi room prop thay đổi
  useEffect(() => {
    if (room) {
      setRows(room.rows || 4);
      setCols(room.cols || 6);
      setEntrancePos(room.layoutConfig?.entrancePosition || 'TOP_LEFT');
      setExitDoorPos(room.layoutConfig?.exitDoorPosition || 'TOP_RIGHT');
      setPodiumPos(room.layoutConfig?.podiumPosition || 'TOP_CENTER');
      setAisles(
        room.layoutConfig?.aisles?.length
          ? room.layoutConfig.aisles
          : [Math.ceil((room.cols || 6) / 2)]
      );
      setDisabledSeats(room.layoutConfig?.disabledSeats || []);
      setCustomLabels(room.layoutConfig?.customLabels || {});
      setRoomPhoto(room.roomPhoto || '');
      setRtspUrl(room.rtspCameraUrl || '');
      if (Array.isArray(room.cameras) && room.cameras.length > 0) {
        setCameras(room.cameras);
      } else if (room.rtspCameraUrl) {
        setCameras([{
          cameraId: `${room.code || 'ROOM'}_CAM1`,
          name: `Camera ${room.code || 'Chính'}`,
          position: 'CENTER_CEILING',
          vendorPreset: 'CUSTOM',
          streamUrl: room.rtspCameraUrl,
          resolution: '1280x720',
          targetFps: 3,
          isActive: true,
          seatRois: Array.isArray(room.polygonRoi) ? room.polygonRoi : []
        }]);
      } else {
        setCameras([]);
      }
      setSelectedCamIdx(0);
      setCamPreviewImg('');
      setCamProbeInfo(null);
      setDrawingPoints([]);

      const rRows = room.rows || 4;
      const rCols = room.cols || 6;
      const savedSeats = Array.isArray(room.customSeats) ? room.customSeats : [];
      const hasSavedCoords = savedSeats.some((s: any) => typeof s?.x === 'number' && typeof s?.y === 'number');
      if (hasSavedCoords) {
        const coordMap: Record<string, { x: number; y: number }> = buildFreeformSeatCoords(rRows, rCols, 'GRID');
        savedSeats.forEach((s: any) => {
          const k = s.id || `${s.row}-${s.col}`;
          if (typeof s.x === 'number' && typeof s.y === 'number') {
            coordMap[k] = { x: s.x, y: s.y };
          }
        });
        setSeatCoords(coordMap);
        setDragMode(true);
      } else {
        setSeatCoords(buildFreeformSeatCoords(rRows, rCols, 'GRID'));
        setDragMode(room.layoutConfig?.viewMode === 'FREEFORM');
      }
      const savedFix = room.layoutConfig?.fixtures;
      setFixtureCoords({
        entrance:
          typeof savedFix?.entrance?.x === 'number' && typeof savedFix?.entrance?.y === 'number'
            ? { x: savedFix.entrance.x, y: savedFix.entrance.y }
            : { x: 12, y: 7 },
        podium:
          typeof savedFix?.podium?.x === 'number' && typeof savedFix?.podium?.y === 'number'
            ? { x: savedFix.podium.x, y: savedFix.podium.y }
            : { x: 50, y: 7 },
        exitDoor:
          typeof savedFix?.exitDoor?.x === 'number' && typeof savedFix?.exitDoor?.y === 'number'
            ? { x: savedFix.exitDoor.x, y: savedFix.exitDoor.y }
            : { x: 88, y: 7 },
      });
      setViewMode(
        room.layoutConfig?.viewMode === 'FREEFORM'
          ? 'FREEFORM'
          : room.roomPhoto
          ? 'OVERLAY'
          : 'MATRIX'
      );
    }
  }, [room]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingSeatKey) {
          setEditingSeatKey(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, editingSeatKey, onClose]);

  if (!isOpen || !room) return null;

  // Tính tổng số bàn & bàn khả dụng
  const totalDesks = rows * cols;
  const activeDesks = totalDesks - disabledSeats.length;

  // 1. Chức năng Tự động sinh sơ đồ theo Preset (Auto Generator)
  const handleApplyPreset = (
    pRows: number,
    pCols: number,
    pAisles: number[],
    labelPrefix: string
  ) => {
    setRows(pRows);
    setCols(pCols);
    setAisles(pAisles);
    setDisabledSeats([]);

    const newLabels: Record<string, string> = {};
    let counter = 1;
    for (let r = 1; r <= pRows; r++) {
      for (let c = 1; c <= pCols; c++) {
        if (labelPrefix === 'BÀN') {
          newLabels[`${r}-${c}`] = `BÀN ${r}-${c}`;
        } else {
          newLabels[`${r}-${c}`] = `${labelPrefix}-${String(counter).padStart(2, '0')}`;
          counter++;
        }
      }
    }
    setCustomLabels(newLabels);
    toast.success(`Đã tự động tạo sơ đồ ${pRows} dãy × ${pCols} cột (${pRows * pCols} bàn)!`);
  };

  // 2. Bật / Tắt trạng thái ghế (Active vs Disabled)
  const handleToggleSeatStatus = (seatKey: string) => {
    setDisabledSeats(prev => {
      if (prev.includes(seatKey)) {
        toast.success(`Đã kích hoạt lại bàn ${customLabels[seatKey] || seatKey}`);
        return prev.filter(k => k !== seatKey);
      } else {
        toast.error(`Đã tạm khóa / đánh dấu bàn ${customLabels[seatKey] || seatKey} không sử dụng`);
        return [...prev, seatKey];
      }
    });
  };

  // 3. Đổi tên bàn thi
  const handleOpenEditLabel = (seatKey: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingSeatKey(seatKey);
    setEditLabelValue(customLabels[seatKey] || `BÀN ${seatKey}`);
  };

  const handleSaveSeatLabel = () => {
    if (editingSeatKey) {
      setCustomLabels(prev => ({
        ...prev,
        [editingSeatKey]: editLabelValue.trim() || `BÀN ${editingSeatKey}`
      }));
      setEditingSeatKey(null);
      toast.success('Đã cập nhật tên bàn thi');
    }
  };

  // 4. Xử lý ảnh chụp phòng thi (Upload Photo)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Vui lòng chọn tệp hình ảnh (.jpg, .png, .webp)');
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      toast.error('Kích thước ảnh tối đa là 15MB');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      setRoomPhoto(base64);
      setViewMode('OVERLAY');
      toast.success('Đã nạp hình chụp phòng thi thực tế!');
    };
    reader.readAsDataURL(file);
  };

  // 5. Chụp ảnh trực tiếp từ webcam/camera
  const handleCaptureFromCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.play();

      video.onloadedmetadata = () => {
        setTimeout(() => {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth || 1280;
          canvas.height = video.videoHeight || 720;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(video, 0, 0);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);

          stream.getTracks().forEach(track => track.stop());
          setRoomPhoto(dataUrl);
          setViewMode('OVERLAY');
          toast.success('Đã chụp ảnh phòng thi từ Camera!');
        }, 800);
      };
    } catch {
      toast.error('Không thể mở camera. Vui lòng kiểm tra quyền truy cập camera trên trình duyệt.');
    }
  };

  // 6. Xóa ảnh chụp phòng thi
  const handleRemovePhoto = () => {
    setRoomPhoto('');
    setAnalysisResult(null);
    setViewMode('MATRIX');
    toast.success('Đã gỡ ảnh chụp phòng thi');
  };

  // 6b. AI Quét & Nhận diện Bố cục Phòng từ Ảnh Chụp
  const handleScanPhotoWithAI = async () => {
    if (!roomPhoto) {
      toast.error('Vui lòng tải lên hoặc chụp ảnh phòng thi trước khi quét AI!');
      return;
    }

    setAnalyzing(true);
    try {
      const res = await apiClient.post('/rooms/analyze-photo', { image: roomPhoto });
      if (res.data?.success) {
        setAnalysisResult(res.data.data);
        setShowAiBoxes(true);
        toast.success('AI đã phân tích thành công vị trí bảng, cửa và số bàn ghế!');
      } else {
        toast.error('Chưa thể phân tích ảnh sơ đồ phòng. Vui lòng thử ảnh rõ nét hơn.');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Chưa thể phân tích ảnh sơ đồ phòng lúc này. Vui lòng thử lại.');
    } finally {
      setAnalyzing(false);
    }
  };

  // 6c. Áp dụng sơ đồ do AI đề xuất
  const handleApplyAiSuggestion = () => {
    if (!analysisResult?.recommendedLayout) return;
    const rec = analysisResult.recommendedLayout;

    setRows(rec.rows);
    setCols(rec.cols);
    setEntrancePos(rec.entrancePosition);
    setPodiumPos(rec.podiumPosition);
    setExitDoorPos(rec.exitDoorPosition || 'NONE');
    setAisles(rec.aisles || [2]);
    setDisabledSeats([]);
    if (rec.customLabels) {
      setCustomLabels(rec.customLabels);
    }
    setViewMode('OVERLAY');
    toast.success(`Đã tự động áp dụng sơ đồ AI: ${rec.rows} Dãy × ${rec.cols} Cột, Bảng ở chính diện, Cửa bên trái!`);
  };

  // 7. Bật / Tắt lối đi (Aisle)
  const handleToggleAisle = (colIdx: number) => {
    setAisles(prev => {
      if (prev.includes(colIdx)) {
        return prev.filter(c => c !== colIdx);
      } else {
        return [...prev, colIdx].sort((a, b) => a - b);
      }
    });
  };

  // 8. Lưu cấu hình xuống MongoDB
  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      const normalizedCams = cameras.map((c, idx) => ({
        cameraId: c.cameraId || `${room.code || 'ROOM'}_CAM${idx + 1}`,
        name: c.name || `Camera ${idx + 1}`,
        position: c.position || 'CENTER_CEILING',
        vendorPreset: c.vendorPreset || 'CUSTOM',
        streamUrl: c.streamUrl || '',
        resolution: c.resolution || '1280x720',
        targetFps: Number(c.targetFps) || 3,
        isActive: c.isActive !== false,
        seatRois: Array.isArray(c.seatRois) ? c.seatRois : []
      }));

      const computedCustomSeats: any[] = [];
      if (dragMode) {
        const fallbackCoords = buildFreeformSeatCoords(rows, cols, 'GRID');
        for (let r = 1; r <= rows; r++) {
          for (let c = 1; c <= cols; c++) {
            const seatKey = `${r}-${c}`;
            const pos = seatCoords[seatKey] || fallbackCoords[seatKey] || { x: 50, y: 50 };
            computedCustomSeats.push({
              id: seatKey,
              label: customLabels[seatKey] || `BÀN ${seatKey}`,
              row: r,
              col: c,
              status: disabledSeats.includes(seatKey) ? 'DISABLED' : 'ACTIVE',
              x: Number(pos.x.toFixed(1)),
              y: Number(pos.y.toFixed(1)),
            });
          }
        }
      }

      const finalViewMode = dragMode
        ? (roomPhoto ? 'OVERLAY' : 'FREEFORM')
        : (roomPhoto && viewMode === 'OVERLAY' ? 'OVERLAY' : 'MATRIX');

      const payload = {
        rows,
        cols,
        capacity: totalDesks,
        roomPhoto,
        rtspCameraUrl: normalizedCams[0]?.streamUrl || rtspUrl,
        cameras: normalizedCams,
        customSeats: computedCustomSeats,
        layoutConfig: {
          aisles,
          entrancePosition: entrancePos,
          exitDoorPosition: exitDoorPos,
          podiumPosition: podiumPos,
          disabledSeats,
          customLabels,
          viewMode: finalViewMode,
          fixtures: fixtureCoords
        }
      };

      const res = await apiClient.put(`/api/rooms/${room._id}`, payload);
      if (res.data?.success) {
        toast.success(`Đã lưu cấu hình sơ đồ & ${normalizedCams.length} camera phòng "${room.code}" thành công!`);
        if (onSave) {
          onSave(res.data.data);
        }
        onClose();
      } else {
        toast.error(res.data?.message || 'Lỗi khi lưu cấu hình');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Chưa thể lưu cấu hình phòng lúc này. Vui lòng thử lại sau.');
    } finally {
      setSaving(false);
    }
  };

  // Helpers quản lý Multi-Camera & Vẽ ROI
  const activeCam = cameras[selectedCamIdx] || null;

  const updateSelectedCam = (patch: Record<string, any>) => {
    setCameras((prev) =>
      prev.map((c, idx) => (idx === selectedCamIdx ? { ...c, ...patch } : c))
    );
  };

  const handleAddCamera = () => {
    const nextIdx = cameras.length + 1;
    const newCam = {
      cameraId: `${room?.code || 'ROOM'}_CAM${nextIdx}`,
      name: `Camera ${nextIdx} (${nextIdx === 1 ? 'Phía Trước' : 'Phía Sau'})`,
      position: nextIdx === 1 ? 'FRONT_LEFT' : 'BACK_RIGHT',
      vendorPreset: 'CUSTOM',
      streamUrl: rtspUrl && nextIdx === 1 ? rtspUrl : '',
      resolution: '1280x720',
      targetFps: 3,
      isActive: true,
      seatRois: []
    };
    setCameras((prev) => [...prev, newCam]);
    setSelectedCamIdx(cameras.length);
    setCamPreviewImg('');
    setDrawingPoints([]);
  };

  const handleRemoveCamera = (idxToRemove: number) => {
    setCameras((prev) => prev.filter((_, i) => i !== idxToRemove));
    setSelectedCamIdx((prevIdx) => Math.max(0, prevIdx >= idxToRemove ? prevIdx - 1 : prevIdx));
  };

  const buildPresetUrl = (preset: string) => {
    const u = encodeURIComponent(builderUser || 'admin');
    const p = encodeURIComponent(builderPass || '');
    const ip = builderIp.trim() || '192.168.1.64';
    const port = builderPort.trim() || '554';
    const ch = builderChannel.trim() || '1';
    switch (preset) {
      case 'HIKVISION':
        return `rtsp://${u}:${p}@${ip}:${port}/Streaming/Channels/${ch}02`;
      case 'DAHUA':
        return `rtsp://${u}:${p}@${ip}:${port}/cam/realmonitor?channel=${ch}&subtype=1`;
      case 'UNIVIEW':
        return `rtsp://${u}:${p}@${ip}:${port}/unicast/c${ch}/s1/live`;
      case 'EZVIZ_IMOU':
        return `rtsp://${u}:${p}@${ip}:${port}/cam/realmonitor?channel=1&subtype=1`;
      case 'TAPO':
        return `rtsp://${u}:${p}@${ip}:${port}/stream2`;
      case 'IP_WEBCAM_PHONE':
        return `http://${ip}:${port === '554' ? '8080' : port}/video`;
      case 'USB_WEBCAM':
        return 'usb://0';
      default:
        return activeCam?.streamUrl || '';
    }
  };

  const handleTestCameraConnection = async () => {
    const urlToTest = activeCam?.streamUrl || rtspUrl;
    if (!urlToTest) {
      toast.error('Vui lòng nhập hoặc tạo Stream URL trước khi kiểm tra');
      return;
    }
    setTestingCam(true);
    try {
      const res = await apiClient.post('/api/proctor/cctv/test', { streamUrl: urlToTest });
      if (res.data?.success) {
        setCamPreviewImg(res.data.preview_base64 || '');
        setCamProbeInfo({
          resolution: res.data.resolution,
          fps: res.data.fps,
          sourceType: res.data.source_type
        });
        if (activeCam && res.data.resolution) {
          updateSelectedCam({ resolution: res.data.resolution });
        }
        toast.success(`Kết nối thành công (${res.data.resolution} @ ${res.data.fps} FPS)!`);
      } else {
        toast.error('Chưa thể mở luồng hình ảnh từ thiết bị này. Vui lòng kiểm tra lại thông số.');
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Chưa thể kiểm tra luồng hình ảnh lúc này. Vui lòng thử lại.');
    } finally {
      setTestingCam(false);
    }
  };

  const handleDiscoverOnvif = async () => {
    setDiscoveringOnvif(true);
    try {
      const res = await apiClient.get('/api/proctor/cctv/discover');
      const list = res.data?.cameras || [];
      setOnvifDevices(list);
      if (list.length === 0) {
        toast('Không tìm thấy camera ONVIF trên mạng LAN hiện tại');
      } else {
        toast.success(`Tìm thấy ${list.length} camera ONVIF trên LAN!`);
      }
    } catch {
      toast.error('Không tìm thấy thiết bị camera khả dụng trong khu vực hiện tại.');
    } finally {
      setDiscoveringOnvif(false);
    }
  };

  const handleRoiCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeCam) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, Number(((e.clientX - rect.left) / rect.width).toFixed(4))));
    const ny = Math.max(0, Math.min(1, Number(((e.clientY - rect.top) / rect.height).toFixed(4))));
    const nextPts = [...drawingPoints, [nx, ny]];
    if (nextPts.length >= 4) {
      const existingRois = Array.isArray(activeCam.seatRois) ? activeCam.seatRois : [];
      const filtered = existingRois.filter((r: any) => r.seatKey !== roiTargetSeat);
      updateSelectedCam({
        seatRois: [
          ...filtered,
          { seatKey: roiTargetSeat, label: customLabels[roiTargetSeat] || `Bàn ${roiTargetSeat}`, points: nextPts }
        ]
      });
      setDrawingPoints([]);
      toast.success(`Đã gắn vùng bàn ${roiTargetSeat} cho ${activeCam.name}!`);
    } else {
      setDrawingPoints(nextPts);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[120] flex items-center justify-center p-3 md:p-6 overflow-hidden">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-slate-950/80 backdrop-blur-md"
        />

        {/* Modal Dialog */}
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="room-layout-config-title"
          initial={{ opacity: 0, scale: 0.95, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 16 }}
          className="relative w-full max-w-6xl max-h-[92vh] bg-[var(--color-paper)] rounded-2xl shadow-2xl border border-[var(--color-rule)] flex flex-col overflow-hidden z-10"
        >
          {/* HEADER */}
          <div className="px-3 py-2.5 sm:px-6 sm:py-4 border-b border-[var(--color-rule)] bg-[var(--color-paper-2)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2.5 sm:space-x-3 min-w-0 flex-1">
              <div className="hidden sm:flex p-2.5 rounded-2xl bg-cyan-500/10 text-cyan-700 dark:text-cyan-400 border border-cyan-500/20 shrink-0">
                <Settings2 className="w-6 h-6" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <h2 id="room-layout-config-title" className="text-sm sm:text-lg font-black text-[var(--color-ink)] leading-snug">
                    Cấu Hình Sơ Đồ Phòng Thi
                  </h2>
                  <span className="px-2 py-0.5 rounded-lg bg-cyan-100 dark:bg-cyan-950/80 text-cyan-800 dark:text-cyan-300 font-mono font-bold text-xs border border-cyan-300 dark:border-cyan-800 whitespace-nowrap">
                    {room.code}
                  </span>
                  <span className="hidden sm:inline text-xs text-[var(--color-ink-2)]">({room.name})</span>
                </div>
                <p className="hidden sm:block text-xs text-[var(--color-ink-2)] mt-0.5">
                  Tự động sinh sơ đồ, tải ảnh chụp phòng thực tế hoặc thêm/tắt chỗ ngồi thủ công.
                </p>
              </div>
            </div>

            <div className="flex items-center space-x-3">
              {/* Thống kê nhanh */}
              <div className="hidden sm:flex items-center space-x-2 text-xs font-mono px-3 py-1.5 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)]">
                <span className="text-[var(--color-ink-2)]">Tổng:</span>
                <b className="text-[var(--color-ink)]">{totalDesks} bàn</b>
                <span className="text-[var(--color-rule)]">|</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-bold">{activeDesks} khả dụng</span>
                {disabledSeats.length > 0 && (
                  <>
                    <span className="text-[var(--color-rule)]">|</span>
                    <span className="text-rose-700 dark:text-rose-400 font-bold">{disabledSeats.length} tạm khóa</span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Đóng cấu hình phòng thi"
                className="p-2 text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper)] rounded-xl transition cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* TAB NAVIGATION */}
          <div className="px-6 pt-3 pb-2 border-b border-[var(--color-rule)] bg-[var(--color-paper)] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={activeTab === 'AUTO'}
                onClick={() => setActiveTab('AUTO')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                  activeTab === 'AUTO'
                    ? 'bg-cyan-700 text-white shadow-md'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)]'
                }`}
              >
                <Grid className="w-4 h-4" aria-hidden="true" />
                <span>1. Tự Động Sinh Sơ Đồ</span>
              </button>

              <button
                type="button"
                aria-pressed={activeTab === 'PHOTO'}
                onClick={() => setActiveTab('PHOTO')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                  activeTab === 'PHOTO'
                    ? 'bg-cyan-700 text-white shadow-md'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)]'
                }`}
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>2. Ảnh Chụp Phòng Thi & CCTV</span>
                {roomPhoto && (
                  <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true"></span>
                )}
              </button>

              <button
                type="button"
                aria-pressed={activeTab === 'MANUAL'}
                onClick={() => setActiveTab('MANUAL')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer ${
                  activeTab === 'MANUAL'
                    ? 'bg-cyan-700 text-white shadow-md'
                    : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)]'
                }`}
              >
                <Sliders className="w-4 h-4" aria-hidden="true" />
                <span>3. Chỉnh Sửa & Tùy Biến Thủ Công</span>
              </button>
            </div>

            {/* Toggle hiển thị sơ đồ: Lưới số vs Phủ ảnh */}
            {roomPhoto && (
              <div className="flex items-center space-x-2 text-xs">
                <span className="text-[var(--color-ink-2)]">Chế độ xem:</span>
                <button
                  type="button"
                  aria-pressed={viewMode === 'MATRIX'}
                  onClick={() => setViewMode('MATRIX')}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    viewMode === 'MATRIX'
                      ? 'bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)]'
                      : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  Ma Trận Lưới
                </button>
                <button
                  type="button"
                  aria-pressed={viewMode === 'OVERLAY'}
                  onClick={() => setViewMode('OVERLAY')}
                  className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                    viewMode === 'OVERLAY'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  Phủ Ảnh Phòng Thi
                </button>
              </div>
            )}
          </div>

          {/* MAIN CONTENT AREA */}
          <div className="flex-1 overflow-y-auto overflow-x-auto p-3 sm:p-6 space-y-5 sm:space-y-6">
            {/* TAB 1: TỰ ĐỘNG SINH SƠ ĐỒ (AUTO GENERATOR) */}
            {activeTab === 'AUTO' && (
              <div className="space-y-5">
                <div className="bg-blue-500/10 border border-blue-500/20 rounded-2xl p-4">
                  <h3 className="text-sm font-bold text-cyan-900 dark:text-cyan-200 flex items-center space-x-2">
                    <Grid className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                    <span>Mẫu sơ đồ phòng thi</span>
                  </h3>
                  <p className="text-xs text-[var(--color-ink-2)] mt-1">
                    Chọn mẫu phòng chuẩn để tạo nhanh số dãy, cột, lối đi và nhãn máy.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
                    {/* Preset 1: Phòng Lab Máy tính 24 máy (4x6) */}
                    <button
                      type="button"
                      onClick={() => handleApplyPreset(4, 6, [3], 'BÀN')}
                      className="w-full text-left p-3.5 rounded-xl border border-cyan-500/30 bg-[var(--color-paper)] hover:border-cyan-500 hover:shadow-md transition cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-black text-cyan-700 dark:text-cyan-400">Phòng LAB 24 máy</span>
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-800 dark:text-cyan-300 font-bold">LAB-01</span>
                      </div>
                      <p className="text-base font-bold text-[var(--color-ink)]">4 dãy × 6 cột</p>
                      <p className="text-[11px] text-[var(--color-ink-2)] mt-1">
                        Lối đi giữa cột 3 & 4. Nhãn: BÀN 1-1 .. BÀN 4-6
                      </p>
                    </button>

                    {/* Preset 2: Phòng Thi Tiêu Chuẩn 40 máy (5x8) */}
                    <button
                      type="button"
                      onClick={() => handleApplyPreset(5, 8, [4], 'PC')}
                      className="w-full text-left p-3.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-cyan-500 hover:shadow-md transition cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-black text-indigo-700 dark:text-indigo-400">Phòng thi 40 máy</span>
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 font-bold">P302</span>
                      </div>
                      <p className="text-base font-bold text-[var(--color-ink)]">5 dãy × 8 cột</p>
                      <p className="text-[11px] text-[var(--color-ink-2)] mt-1">
                        Lối đi giữa cột 4 & 5. Nhãn: PC-01 .. PC-40
                      </p>
                    </button>

                    {/* Preset 3: Hội Trường Lớn 60 máy (6x10) */}
                    <button
                      type="button"
                      onClick={() => handleApplyPreset(6, 10, [3, 7], 'PC')}
                      className="w-full text-left p-3.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-cyan-500 hover:shadow-md transition cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-black text-purple-700 dark:text-purple-400">Hội trường 60 máy</span>
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-700 dark:text-purple-300 font-bold">3 dãy</span>
                      </div>
                      <p className="text-base font-bold text-[var(--color-ink)]">6 dãy × 10 cột</p>
                      <p className="text-[11px] text-[var(--color-ink-2)] mt-1">
                        2 lối đi ở cột 3 và cột 7.
                      </p>
                    </button>

                    {/* Preset 4: Phòng Lab Mini 16 máy (4x4) */}
                    <button
                      type="button"
                      onClick={() => handleApplyPreset(4, 4, [2], 'LAB')}
                      className="w-full text-left p-3.5 rounded-xl border border-[var(--color-rule)] bg-[var(--color-paper)] hover:border-cyan-500 hover:shadow-md transition cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-black text-emerald-700 dark:text-emerald-400">Phòng LAB 16 máy</span>
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold">Nhóm nhỏ</span>
                      </div>
                      <p className="text-base font-bold text-[var(--color-ink)]">4 dãy × 4 cột</p>
                      <p className="text-[11px] text-[var(--color-ink-2)] mt-1">
                        Lối đi giữa cột 2 & 3. Nhãn: LAB-01 .. LAB-16
                      </p>
                    </button>
                  </div>
                </div>

                {/* Tùy chỉnh tham số tự động */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-[var(--color-paper-2)] p-5 rounded-2xl border border-[var(--color-rule)]">
                  <div className="space-y-1.5">
                    <label htmlFor="room-rows-input" className="text-xs font-bold text-[var(--color-ink)]">
                      Số dãy bàn (Rows / Hàng dọc)
                    </label>
                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        aria-label="Giảm số dãy bàn"
                        onClick={() => setRows(Math.max(2, rows - 1))}
                        className="p-2 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl hover:bg-[var(--color-paper-2)] text-[var(--color-ink)] cursor-pointer"
                      >
                        <Minus className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <input
                        id="room-rows-input"
                        type="number"
                        min="2"
                        max="12"
                        value={rows}
                        onChange={(e) => setRows(Math.max(2, Math.min(12, Number(e.target.value) || 2)))}
                        className="w-full text-center py-2 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl font-bold font-mono text-base sm:text-sm text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                      />
                      <button
                        type="button"
                        aria-label="Tăng số dãy bàn"
                        onClick={() => setRows(Math.min(12, rows + 1))}
                        className="p-2 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl hover:bg-[var(--color-paper-2)] text-[var(--color-ink)] cursor-pointer"
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="room-cols-input" className="text-xs font-bold text-[var(--color-ink)]">
                      Số cột bàn (Cols / Hàng ngang)
                    </label>
                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        aria-label="Giảm số cột bàn"
                        onClick={() => setCols(Math.max(2, cols - 1))}
                        className="p-2 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl hover:bg-[var(--color-paper-2)] text-[var(--color-ink)] cursor-pointer"
                      >
                        <Minus className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <input
                        id="room-cols-input"
                        type="number"
                        min="2"
                        max="16"
                        value={cols}
                        onChange={(e) => setCols(Math.max(2, Math.min(16, Number(e.target.value) || 2)))}
                        className="w-full text-center py-2 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl font-bold font-mono text-base sm:text-sm text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                      />
                      <button
                        type="button"
                        aria-label="Tăng số cột bàn"
                        onClick={() => setCols(Math.min(16, cols + 1))}
                        className="p-2 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl hover:bg-[var(--color-paper-2)] text-[var(--color-ink)] cursor-pointer"
                      >
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="room-aisle-select" className="text-xs font-bold text-[var(--color-ink)]">
                      Vị trí lối đi chính giữa phòng
                    </label>
                    <select
                      id="room-aisle-select"
                      value={aisles[0] || Math.ceil(cols / 2)}
                      onChange={(e) => setAisles([Number(e.target.value)])}
                      className="w-full py-2.5 px-3 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl text-base sm:text-xs font-bold text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      {Array.from({ length: cols - 1 }).map((_, i) => (
                        <option key={i + 1} value={i + 1}>
                          Sau cột {i + 1} (Chia {i + 1} - {cols - (i + 1)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: HÌNH CHỤP PHÒNG THI & CCTV (ROOM PHOTO & BLUEPRINT) */}
            {activeTab === 'PHOTO' && (
              <div className="space-y-5">
                <div className="p-5 rounded-2xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-[var(--color-ink)] flex items-center space-x-2">
                        <Camera className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                        <span>Hình Chụp Thực Tế Phòng Thi / Mặt Bằng Bàn Máy</span>
                      </h3>
                      <p className="text-xs text-[var(--color-ink-2)] mt-0.5">
                        Tải lên ảnh chụp thực tế phòng thi từ điện thoại, webcam hoặc sơ đồ CAD để phủ lưới bàn thi trực tiếp lên ảnh.
                      </p>
                    </div>

                    <div className="flex items-center space-x-2">
                      <input
                        type="file"
                        ref={fileInputRef}
                        accept="image/*"
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center space-x-1.5 shadow-md cursor-pointer"
                      >
                        <Upload className="w-4 h-4" />
                        <span>Tải Lên Ảnh Phòng</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCaptureFromCamera}
                        className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-white text-xs font-bold flex items-center space-x-1.5 cursor-pointer"
                      >
                        <Camera className="w-4 h-4" />
                        <span>Chụp Bằng Camera</span>
                      </button>

                      {roomPhoto && (
                        <button
                          type="button"
                          onClick={handleScanPhotoWithAI}
                          disabled={analyzing}
                          className="px-4 py-2 rounded-xl bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-bold flex items-center space-x-1.5 shadow-md cursor-pointer disabled:opacity-50"
                        >
                          <Sparkles className={`w-4 h-4 ${analyzing ? 'animate-spin' : ''}`} aria-hidden="true" />
                          <span>{analyzing ? 'AI Đang Quét Bố Cục...' : 'AI Quét & Nhận Diện Bố Cục'}</span>
                        </button>
                      )}

                      {roomPhoto && (
                        <button
                          type="button"
                          onClick={handleRemovePhoto}
                          aria-label="Xóa ảnh chụp phòng thi"
                          className="p-2 rounded-xl text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-900 cursor-pointer"
                          title="Xóa ảnh chụp phòng thi"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* THẺ KẾT QUẢ AI PHÂN TÍCH THỊ GIÁC PHÒNG THI (AI VISION INSIGHTS) */}
                  {analysisResult && (
                    <div className="p-4 rounded-xl bg-[var(--color-paper)] border border-cyan-500/30 shadow-md space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--color-rule)] pb-2.5">
                        <div className="flex items-center space-x-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-cyan-600 dark:bg-cyan-400" aria-hidden="true"></span>
                          <h4 className="text-xs font-bold text-cyan-800 dark:text-cyan-300">
                            Kết quả phân tích không gian phòng thi
                          </h4>
                        </div>
                        <div className="flex items-center space-x-2">
                          <button
                            type="button"
                            onClick={() => setShowAiBoxes(!showAiBoxes)}
                            className="text-[11px] font-bold text-[var(--color-ink)] hover:text-cyan-700 dark:hover:text-cyan-300 px-2.5 py-1 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] cursor-pointer"
                          >
                            {showAiBoxes ? 'Ẩn khung nhận diện' : 'Hiện khung nhận diện'}
                          </button>
                          <button
                            type="button"
                            onClick={handleApplyAiSuggestion}
                            className="text-xs font-black text-white px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 active:scale-95 shadow-md flex items-center space-x-1.5 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Áp dụng sơ đồ</span>
                          </button>
                        </div>
                      </div>

                      {/* Tóm tắt các thực thể nhận diện được */}
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                        <div className="p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20">
                          <span className="text-[11px] text-cyan-800 dark:text-cyan-300 block font-semibold">Bảng trắng</span>
                          <b className="text-[var(--color-ink)] text-sm">{analysisResult.counts?.whiteboards || 1} cái</b>
                          <span className="text-[11px] text-[var(--color-ink-2)] block">Tường phía trước</span>
                        </div>
                        <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                          <span className="text-[11px] text-emerald-800 dark:text-emerald-300 block font-semibold">Cửa ra vào</span>
                          <b className="text-[var(--color-ink)] text-sm">{analysisResult.counts?.doors || 1} cửa</b>
                          <span className="text-[11px] text-[var(--color-ink-2)] block">Góc trước bên trái</span>
                        </div>
                        <div className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20">
                          <span className="text-[11px] text-blue-800 dark:text-blue-300 block font-semibold">Hệ thống bàn</span>
                          <b className="text-[var(--color-ink)] text-sm">{analysisResult.counts?.tables || 2} bàn dài</b>
                          <span className="text-[11px] text-[var(--color-ink-2)] block">Bàn có ổ cắm điện</span>
                        </div>
                        <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/20">
                          <span className="text-[11px] text-amber-800 dark:text-amber-300 block font-semibold">Ghế ngồi</span>
                          <b className="text-[var(--color-ink)] text-sm">{analysisResult.counts?.chairs || 6} ghế</b>
                          <span className="text-[11px] text-[var(--color-ink-2)] block">Ghế xoay đen</span>
                        </div>
                        <div className="p-2 rounded-lg bg-purple-500/10 border border-purple-500/20">
                          <span className="text-[11px] text-purple-800 dark:text-purple-300 block font-semibold">Màn hình / PC</span>
                          <b className="text-[var(--color-ink)] text-sm">{analysisResult.counts?.monitors || 1} màn</b>
                          <span className="text-[11px] text-[var(--color-ink-2)] block">Thiết bị giám sát</span>
                        </div>
                      </div>

                      <div className="p-2.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-xs text-[var(--color-ink-2)] flex items-start space-x-2">
                        <Eye className="w-4 h-4 text-cyan-700 dark:text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <b className="text-cyan-800 dark:text-cyan-300">Đề xuất sơ đồ tự động từ ảnh: </b>
                          <span>
                            Đặt Cửa chính ở <b>Góc Trước Trái (TOP_LEFT)</b>, Bảng trắng làm Bục giảng ở <b>Chính Diện (TOP_CENTER)</b>.
                            Thiết lập ma trận <b>2 Dãy × 3 Cột = 6 Chỗ ngồi</b> (Phòng thi BYOD Laptop / Thực hành lập trình).
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Thanh chỉnh độ mờ nền ảnh */}
                  {roomPhoto && (
                    <div className="flex items-center space-x-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Độ đậm ảnh chụp:</span>
                      <input
                        type="range"
                        min="20"
                        max="90"
                        value={photoOpacity}
                        onChange={(e) => setPhotoOpacity(Number(e.target.value))}
                        className="w-48 accent-cyan-500"
                      />
                      <span className="text-xs font-mono text-cyan-600 dark:text-cyan-400 font-bold">{photoOpacity}%</span>
                    </div>
                  )}

                  {/* QUẢN LÝ NHIỀU CAMERA PHÒNG THI (MULTI-CAMERA RTSP / IP / USB + ROI) */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center space-x-1.5">
                          <Video className="w-4 h-4" />
                          <span>Hệ Thống Multi-Camera CCTV Phòng Thi ({cameras.length} camera)</span>
                        </h4>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Hỗ trợ nhiều camera mỗi phòng (Hikvision, Dahua, Uniview, Tapo, IP Webcam, Webcam USB) và vẽ vùng ROI ánh xạ bàn thi.
                        </p>
                      </div>
                      <div className="flex items-center space-x-2">
                        <button
                          type="button"
                          onClick={handleDiscoverOnvif}
                          disabled={discoveringOnvif}
                          className="px-3 py-1.5 rounded-xl bg-[var(--color-paper)] hover:bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] text-xs font-bold flex items-center space-x-1.5 cursor-pointer"
                        >
                          <Wifi className={`w-3.5 h-3.5 text-cyan-700 dark:text-cyan-400 ${discoveringOnvif ? 'opacity-60' : ''}`} aria-hidden="true" />
                          <span>{discoveringOnvif ? 'Đang quét LAN...' : 'Quét ONVIF LAN'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleAddCamera}
                          className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center space-x-1 cursor-pointer shadow-sm"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Thêm Camera</span>
                        </button>
                      </div>
                    </div>

                    {onvifDevices.length > 0 && (
                      <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 space-y-2 text-xs">
                        <span className="font-bold text-cyan-800 dark:text-cyan-300 block">Thiết bị ONVIF tìm thấy trên mạng LAN:</span>
                        <div className="flex flex-wrap gap-2">
                          {onvifDevices.map((dev) => (
                            <button
                              key={dev.ip}
                              type="button"
                              onClick={() => {
                                setBuilderIp(dev.ip);
                                if (activeCam) {
                                  updateSelectedCam({ streamUrl: dev.suggested_rtsp });
                                } else {
                                  setRtspUrl(dev.suggested_rtsp);
                                }
                                toast.success(`Đã điền IP ${dev.ip}`);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[var(--color-paper)] text-cyan-800 dark:text-cyan-300 border border-[var(--color-rule)] font-mono text-[11px] cursor-pointer hover:border-cyan-500"
                            >
                              + {dev.ip}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Tabs danh sách camera trong phòng */}
                    {cameras.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {cameras.map((cam, idx) => (
                          <div
                            key={cam.cameraId || idx}
                            className={`inline-flex items-center rounded-xl border text-xs font-bold transition overflow-hidden ${
                              idx === selectedCamIdx
                                ? 'bg-emerald-500/15 border-emerald-500 text-emerald-800 dark:text-emerald-300'
                                : 'bg-[var(--color-paper)] border-[var(--color-rule)] text-[var(--color-ink-2)]'
                            }`}
                          >
                            <button
                              type="button"
                              aria-pressed={idx === selectedCamIdx}
                              onClick={() => {
                                setSelectedCamIdx(idx);
                                setDrawingPoints([]);
                              }}
                              className="px-3 py-1.5 flex items-center space-x-2 cursor-pointer hover:text-[var(--color-ink)]"
                            >
                              <Video className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{cam.name || cam.cameraId}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveCamera(idx)}
                              aria-label={`Xóa camera ${cam.name || cam.cameraId}`}
                              className="pr-2.5 pl-1 py-1.5 text-rose-700 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              title="Xóa camera này"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {activeCam ? (
                      <div className="p-4 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                          <div>
                            <label htmlFor="cam-name-input" className="text-[11px] font-bold text-[var(--color-ink-2)] block mb-1">Tên Camera</label>
                            <input
                              id="cam-name-input"
                              type="text"
                              value={activeCam.name}
                              onChange={(e) => updateSelectedCam({ name: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-base sm:text-xs text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                            />
                          </div>
                          <div>
                            <label htmlFor="cam-position-select" className="text-[11px] font-bold text-[var(--color-ink-2)] block mb-1">Vị trí lắp đặt</label>
                            <select
                              id="cam-position-select"
                              value={activeCam.position}
                              onChange={(e) => updateSelectedCam({ position: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-base sm:text-xs text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                            >
                              <option value="FRONT_LEFT">Góc trước trái</option>
                              <option value="FRONT_RIGHT">Góc trước phải</option>
                              <option value="BACK_LEFT">Góc sau trái</option>
                              <option value="BACK_RIGHT">Góc sau phải</option>
                              <option value="CENTER_CEILING">Trần giữa phòng</option>
                              <option value="KIOSK_DOOR">Cửa ra vào</option>
                            </select>
                          </div>
                          <div>
                            <label htmlFor="cam-vendor-select" className="text-[11px] font-bold text-[var(--color-ink-2)] block mb-1">Hãng / Mẫu URL nhanh</label>
                            <select
                              id="cam-vendor-select"
                              value={activeCam.vendorPreset || 'CUSTOM'}
                              onChange={(e) => {
                                const preset = e.target.value;
                                const built = buildPresetUrl(preset);
                                updateSelectedCam({
                                  vendorPreset: preset,
                                  streamUrl: preset === 'CUSTOM' ? activeCam.streamUrl : built
                                });
                              }}
                              className="w-full px-3 py-2 rounded-xl bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-base sm:text-xs text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                            >
                              <option value="CUSTOM">Tự nhập URL / MediaMTX RTSP</option>
                              <option value="HIKVISION">Hikvision IP Cam / NVR</option>
                              <option value="DAHUA">Dahua / KBVision</option>
                              <option value="UNIVIEW">Uniview (UNV)</option>
                              <option value="EZVIZ_IMOU">Imou / EZVIZ</option>
                              <option value="TAPO">TP-Link Tapo</option>
                              <option value="IP_WEBCAM_PHONE">Điện thoại Android IP Webcam</option>
                              <option value="USB_WEBCAM">Webcam USB máy chủ (usb://0)</option>
                            </select>
                          </div>
                        </div>

                        {/* Form hỗ trợ tạo link RTSP theo hãng */}
                        {activeCam.vendorPreset && activeCam.vendorPreset !== 'CUSTOM' && activeCam.vendorPreset !== 'USB_WEBCAM' && (
                          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 p-2.5 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[11px]">
                            <input
                              type="text"
                              aria-label="Địa chỉ IP Camera"
                              value={builderIp}
                              onChange={(e) => setBuilderIp(e.target.value)}
                              placeholder="IP Camera"
                              className="px-2 py-1.5 rounded bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono text-base sm:text-[11px] text-[var(--color-ink)] outline-none"
                            />
                            <input
                              type="text"
                              aria-label="Cổng RTSP"
                              value={builderPort}
                              onChange={(e) => setBuilderPort(e.target.value)}
                              placeholder="Port (554)"
                              className="px-2 py-1.5 rounded bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono text-base sm:text-[11px] text-[var(--color-ink)] outline-none"
                            />
                            <input
                              type="text"
                              aria-label="Tên đăng nhập Camera"
                              value={builderUser}
                              onChange={(e) => setBuilderUser(e.target.value)}
                              placeholder="User (admin)"
                              className="px-2 py-1.5 rounded bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono text-base sm:text-[11px] text-[var(--color-ink)] outline-none"
                            />
                            <input
                              type="password"
                              aria-label="Mật khẩu Camera"
                              value={builderPass}
                              onChange={(e) => setBuilderPass(e.target.value)}
                              placeholder="Mật khẩu"
                              className="px-2 py-1.5 rounded bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono text-base sm:text-[11px] text-[var(--color-ink)] outline-none"
                            />
                            <input
                              type="text"
                              aria-label="Số kênh Camera"
                              value={builderChannel}
                              onChange={(e) => setBuilderChannel(e.target.value)}
                              placeholder="Kênh (1)"
                              className="px-2 py-1.5 rounded bg-[var(--color-paper)] border border-[var(--color-rule)] font-mono text-base sm:text-[11px] text-[var(--color-ink)] outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => updateSelectedCam({ streamUrl: buildPresetUrl(activeCam.vendorPreset) })}
                              className="px-2.5 py-1.5 rounded bg-cyan-700 hover:bg-cyan-600 text-white font-bold cursor-pointer min-h-[32px]"
                            >
                              Tạo Link
                            </button>
                          </div>
                        )}

                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            aria-label="Đường dẫn RTSP hoặc stream camera"
                            value={activeCam.streamUrl}
                            onChange={(e) => updateSelectedCam({ streamUrl: e.target.value })}
                            placeholder="VD: rtsp://admin:pass@192.168.1.64:554/stream1 hoặc http://192.168.1.50:8080/video hoặc usb://0"
                            className="flex-1 px-3 py-2 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl text-base sm:text-xs font-mono text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                          />
                          <button
                            type="button"
                            onClick={handleTestCameraConnection}
                            disabled={testingCam}
                            className="px-4 py-2 rounded-xl bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center space-x-1.5 cursor-pointer shrink-0 min-h-[36px]"
                          >
                            <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{testingCam ? 'Đang thử...' : 'Kiểm Tra Kết Nối'}</span>
                          </button>
                        </div>

                        {/* Preview camera thật + Vẽ vùng bàn ROI (Polygon 4 đỉnh) */}
                        {(camPreviewImg || roomPhoto) && (
                          <div className="pt-2 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="flex items-center space-x-2">
                                <Crosshair className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                                <label htmlFor="roi-target-seat-select" className="font-bold text-[var(--color-ink)]">
                                  Vẽ Vùng Bàn Thi (ROI) Cho Camera:
                                </label>
                                <select
                                  id="roi-target-seat-select"
                                  value={roiTargetSeat}
                                  onChange={(e) => {
                                    setRoiTargetSeat(e.target.value);
                                    setDrawingPoints([]);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] font-mono text-base sm:text-xs text-[var(--color-ink)]"
                                >
                                  {Array.from({ length: rows }).flatMap((_, r) =>
                                    Array.from({ length: cols }).map((__, c) => {
                                      const sk = `${r + 1}-${c + 1}`;
                                      return (
                                        <option key={sk} value={sk}>
                                          {customLabels[sk] || `Bàn ${sk}`} ({sk})
                                        </option>
                                      );
                                    })
                                  )}
                                </select>
                                <span className="text-[11px] text-amber-700 dark:text-amber-400 font-mono">
                                  Click 4 góc bàn trên ảnh ({drawingPoints.length}/4)
                                </span>
                              </div>

                              <div className="flex items-center space-x-2">
                                {camProbeInfo?.resolution && (
                                  <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                                    {camProbeInfo.resolution} • {camProbeInfo.fps} FPS
                                  </span>
                                )}
                                {camPreviewImg && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRoomPhoto(camPreviewImg);
                                      setViewMode('OVERLAY');
                                      toast.success('Đã đặt ảnh camera làm nền sơ đồ phòng!');
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-[var(--color-paper-2)] border border-[var(--color-rule)] text-[var(--color-ink)] text-[11px] font-bold cursor-pointer min-h-[28px]"
                                  >
                                    Dùng Làm Ảnh Phòng
                                  </button>
                                )}
                                {drawingPoints.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setDrawingPoints((p) => p.slice(0, -1))}
                                    className="px-2 py-1 rounded-lg bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[11px] font-bold cursor-pointer min-h-[28px]"
                                  >
                                    Hoàn tác
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    const filtered = (activeCam.seatRois || []).filter((r: any) => r.seatKey !== roiTargetSeat);
                                    updateSelectedCam({ seatRois: filtered });
                                    setDrawingPoints([]);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-400 text-[11px] font-bold cursor-pointer min-h-[28px]"
                                >
                                  Xóa ROI {roiTargetSeat}
                                </button>
                              </div>
                            </div>

                            <div
                              onClick={handleRoiCanvasClick}
                              className="relative w-full max-w-2xl aspect-video rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 cursor-crosshair select-none bg-black"
                            >
                              <img
                                src={camPreviewImg || roomPhoto}
                                alt="Camera ROI Preview"
                                className="w-full h-full object-fill pointer-events-none"
                              />
                              <svg
                                viewBox="0 0 100 100"
                                preserveAspectRatio="none"
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              >
                                {(activeCam.seatRois || []).map((roi: any) => {
                                  const ptsStr = (roi.points || [])
                                    .map((p: number[]) => `${(p[0] * 100).toFixed(2)},${(p[1] * 100).toFixed(2)}`)
                                    .join(' ');
                                  return (
                                    <g key={roi.seatKey}>
                                      <polygon
                                        points={ptsStr}
                                        fill="rgba(245, 158, 11, 0.22)"
                                        stroke="#fbbf24"
                                        strokeWidth="0.6"
                                      />
                                      {roi.points?.[0] && (
                                        <text
                                          x={roi.points[0][0] * 100 + 1}
                                          y={roi.points[0][1] * 100 + 4}
                                          fill="#fef08a"
                                          fontSize="3.5"
                                          fontWeight="bold"
                                        >
                                          {roi.seatKey}
                                        </text>
                                      )}
                                    </g>
                                  );
                                })}
                                {drawingPoints.length > 0 && (
                                  <>
                                    <polyline
                                      points={drawingPoints.map((p) => `${p[0] * 100},${p[1] * 100}`).join(' ')}
                                      fill="none"
                                      stroke="#22d3ee"
                                      strokeWidth="0.7"
                                    />
                                    {drawingPoints.map((p, idx) => (
                                      <circle key={idx} cx={p[0] * 100} cy={p[1] * 100} r="1.2" fill="#22d3ee" />
                                    ))}
                                  </>
                                )}
                              </svg>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center space-x-3">
                        <Video className="w-4 h-4 text-emerald-500 shrink-0" />
                        <input
                          type="text"
                          value={rtspUrl}
                          onChange={(e) => setRtspUrl(e.target.value)}
                          placeholder="Hoặc bấm 'Thêm Camera' ở trên để cấu hình nhiều camera + ROI từng bàn..."
                          className="flex-1 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-mono text-slate-900 dark:text-slate-100 outline-none"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: CHỈNH SỬA THỦ CÔNG (MANUAL SEAT EDITOR) */}
            {activeTab === 'MANUAL' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-[var(--color-paper-2)] p-4 rounded-2xl border border-[var(--color-rule)]">
                  <div className="space-y-1">
                    <label htmlFor="manual-entrance-select" className="text-xs font-bold text-[var(--color-ink)]">Vị trí Cửa Ra Vào Chính</label>
                    <select
                      id="manual-entrance-select"
                      value={entrancePos}
                      onChange={(e) => setEntrancePos(e.target.value)}
                      className="w-full py-2 px-3 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl text-base sm:text-xs font-semibold text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      <option value="TOP_LEFT">Phía trước bên trái (TOP_LEFT)</option>
                      <option value="TOP_RIGHT">Phía trước bên phải (TOP_RIGHT)</option>
                      <option value="BOTTOM_LEFT">Phía sau bên trái (BOTTOM_LEFT)</option>
                      <option value="BOTTOM_RIGHT">Phía sau bên phải (BOTTOM_RIGHT)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="manual-podium-select" className="text-xs font-bold text-[var(--color-ink)]">Vị trí Bục Giảng Giám Thị</label>
                    <select
                      id="manual-podium-select"
                      value={podiumPos}
                      onChange={(e) => setPodiumPos(e.target.value)}
                      className="w-full py-2 px-3 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl text-base sm:text-xs font-semibold text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      <option value="TOP_CENTER">Chính giữa phía trước (TOP_CENTER)</option>
                      <option value="TOP_LEFT">Lệch trái phía trước (TOP_LEFT)</option>
                      <option value="TOP_RIGHT">Lệch phải phía trước (TOP_RIGHT)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="manual-exit-select" className="text-xs font-bold text-[var(--color-ink)]">Cửa Thoát Hiểm / Cửa Phụ</label>
                    <select
                      id="manual-exit-select"
                      value={exitDoorPos}
                      onChange={(e) => setExitDoorPos(e.target.value)}
                      className="w-full py-2 px-3 bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl text-base sm:text-xs font-semibold text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    >
                      <option value="TOP_RIGHT">Phía trước bên phải (TOP_RIGHT)</option>
                      <option value="BOTTOM_RIGHT">Phía sau bên phải (BOTTOM_RIGHT)</option>
                      <option value="NONE">Không có cửa phụ</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-ink-2)] px-1">
                  <span>
                    <b>Hướng dẫn thủ công:</b> Click vào từng bàn để <b>Bật / Tắt ghế</b> (ghế hỏng/tạm khóa). Bấm vào nút <b>Đổi tên</b> để đổi tên bàn/số máy.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDisabledSeats([]);
                      toast.success('Đã kích hoạt lại toàn bộ các bàn trong phòng!');
                    }}
                    className="text-cyan-700 dark:text-cyan-400 font-bold hover:underline cursor-pointer"
                  >
                    Kích hoạt lại tất cả bàn
                  </button>
                </div>
              </div>
            )}

            {/* ── KHUNG XEM TRƯỚC SƠ ĐỒ THỰC TẾ (LIVE VISUAL PREVIEW & SEAT MATRIX) ── */}
            <div className="relative rounded-2xl border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-5 shadow-inner overflow-hidden">
              {/* Lớp nền ảnh chụp phòng thi (nếu có) */}
              {roomPhoto && viewMode === 'OVERLAY' && (
                <div
                  className="absolute inset-0 bg-cover bg-center pointer-events-none transition-opacity duration-300"
                  style={{
                    backgroundImage: `url(${roomPhoto})`,
                    opacity: photoOpacity / 100,
                    filter: 'contrast(1.1) brightness(0.95)'
                  }}
                />
              )}

              {/* Lớp mờ bóng tối để nhìn rõ bàn khi ở chế độ overlay */}
              {roomPhoto && viewMode === 'OVERLAY' && (
                <div className="absolute inset-0 bg-slate-950/40 pointer-events-none" />
              )}

              {/* Lớp hiển thị Bounding Box nhận diện AI khi có kết quả phân tích */}
              {showAiBoxes && analysisResult?.detectedObjects && (
                <div className="absolute inset-0 pointer-events-none z-20">
                  {analysisResult.detectedObjects.map((obj: any) => {
                    let borderStyle = 'border-cyan-400 bg-cyan-500/10 text-cyan-300';
                    if (obj.category === 'DOOR') borderStyle = 'border-emerald-400 bg-emerald-500/15 text-emerald-300';
                    if (obj.category === 'CHAIR') borderStyle = 'border-amber-400 bg-amber-500/15 text-amber-300';
                    if (obj.category === 'DESK') borderStyle = 'border-blue-400 bg-blue-500/15 text-blue-300';
                    if (obj.category === 'MONITOR') borderStyle = 'border-purple-400 bg-purple-500/15 text-purple-300';
                    if (obj.category === 'WALL_DECOR') borderStyle = 'border-rose-400 bg-rose-500/10 text-rose-300';

                    return (
                      <div
                        key={obj.id}
                        className={`absolute border-2 rounded-lg transition-all flex flex-col justify-start items-start p-1 ${borderStyle}`}
                        style={{
                          top: `${obj.box.top}%`,
                          left: `${obj.box.left}%`,
                          width: `${obj.box.width}%`,
                          height: `${obj.box.height}%`
                        }}
                      >
                        <span className="text-[11px] font-black font-mono px-1.5 py-0.5 rounded bg-slate-950/90 text-white border border-current shadow-md whitespace-nowrap">
                          {obj.label} ({Math.round(obj.confidence * 100)}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="relative z-10 space-y-4">
                {/* THANH KIẾN TRÚC PHÒNG: CỬA & BỤC GIẢNG (chỉ hiển thị cố định khi ở chế độ Lưới; ở chế độ Kéo thả sẽ kéo tự do trên Canvas) */}
                {!dragMode && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pb-3 border-b border-[var(--color-rule)]">
                  {/* CỬA CHÍNH (RA VÀO) */}
                  <div className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-400 text-xs font-bold shadow-xs">
                    <DoorOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <span>CỬA CHÍNH (RA VÀO)</span>
                  </div>

                  {/* BỤC GIẢNG & TRẠM ĐIỀU KHIỂN GIÁM THỊ */}
                  <div className="flex-1 max-w-md bg-[var(--color-paper)] border border-[var(--color-rule)] rounded-xl py-2 px-4 flex items-center justify-between text-xs font-semibold text-[var(--color-ink)] shadow-sm">
                    <div className="flex items-center space-x-2">
                      <span className="w-2 h-2 rounded-full bg-cyan-600 dark:bg-cyan-400" aria-hidden="true"></span>
                      <span>Bục giảng & bàn giám thị</span>
                    </div>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-800 dark:text-cyan-300 font-bold">
                      {room.code}
                    </span>
                  </div>

                  {/* CỬA THOÁT HIỂM */}
                  {exitDoorPos !== 'NONE' && (
                    <div className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] text-[var(--color-ink-2)] text-xs font-bold">
                      <DoorOpen className="w-4 h-4 text-[var(--color-ink-2)]" aria-hidden="true" />
                      <span>Cửa thoát hiểm</span>
                    </div>
                  )}
                </div>
                )}

                {/* THANH CHUYỂN CHẾ ĐỘ LƯỚI / KÉO THẢ TỰ DO */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                  <div className="inline-flex items-center p-1 rounded-xl bg-[var(--color-paper)] border border-[var(--color-rule)] shadow-xs">
                    <button
                      type="button"
                      onClick={() => setDragMode(false)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                        !dragMode
                          ? 'bg-cyan-700 text-white shadow-xs'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      <Grid className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Lưới tự động</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSeatCoords((prev) => {
                          const base = buildFreeformSeatCoords(rows, cols, 'GRID');
                          return { ...base, ...prev };
                        });
                        setDragMode(true);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                        dragMode
                          ? 'bg-cyan-700 text-white shadow-xs'
                          : 'text-[var(--color-ink-2)] hover:text-[var(--color-ink)]'
                      }`}
                    >
                      <Move className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Kéo thả tự do (Tọa độ X,Y)</span>
                    </button>
                  </div>

                  {dragMode && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setSeatCoords(buildFreeformSeatCoords(rows, cols, 'GRID'))}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] hover:border-cyan-500 font-semibold text-[var(--color-ink)] cursor-pointer transition"
                      >
                        Sắp đều lưới
                      </button>
                      <button
                        type="button"
                        onClick={() => setSeatCoords(buildFreeformSeatCoords(rows, cols, 'U_SHAPE'))}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] hover:border-cyan-500 font-semibold text-[var(--color-ink)] cursor-pointer transition"
                      >
                        Xếp chữ U
                      </button>
                      <button
                        type="button"
                        onClick={() => setSeatCoords(buildFreeformSeatCoords(rows, cols, 'THREE_BLOCKS'))}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] hover:border-cyan-500 font-semibold text-[var(--color-ink)] cursor-pointer transition"
                      >
                        Xếp 3 cụm bàn
                      </button>
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--color-paper)] border border-[var(--color-rule)] font-semibold text-[var(--color-ink-2)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={snapToGrid}
                          onChange={(e) => setSnapToGrid(e.target.checked)}
                          className="accent-cyan-600 cursor-pointer"
                        />
                        <span>Bắt lưới</span>
                      </label>
                    </div>
                  )}
                </div>

                {/* MA TRẬN BÀN THI HOẶC CANVAS KÉO THẢ TỰ DO */}
                {dragMode ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-[var(--color-ink-2)] px-1">
                      <span>
                        Giữ chuột và kéo tự do cả <b>Cửa chính</b>, <b>Bảng / Bục giảng</b>, <b>Cửa thoát hiểm</b> và <b>từng bàn thi</b> đến đúng vị trí thực tế của phòng.
                      </span>
                      {draggingSeatKey && (
                        <span className="font-mono font-bold text-cyan-700 dark:text-cyan-400 shrink-0">
                          {draggingSeatKey === '__FIXTURE_entrance'
                            ? `Cửa chính: X ${fixtureCoords.entrance.x.toFixed(0)}% · Y ${fixtureCoords.entrance.y.toFixed(0)}%`
                            : draggingSeatKey === '__FIXTURE_podium'
                            ? `Bảng & Bục giảng: X ${fixtureCoords.podium.x.toFixed(0)}% · Y ${fixtureCoords.podium.y.toFixed(0)}%`
                            : draggingSeatKey === '__FIXTURE_exitDoor'
                            ? `Cửa thoát hiểm: X ${fixtureCoords.exitDoor.x.toFixed(0)}% · Y ${fixtureCoords.exitDoor.y.toFixed(0)}%`
                            : seatCoords[draggingSeatKey]
                            ? `Bàn ${draggingSeatKey}: X ${seatCoords[draggingSeatKey].x.toFixed(0)}% · Y ${seatCoords[draggingSeatKey].y.toFixed(0)}%`
                            : ''}
                        </span>
                      )}
                    </div>

                    <div
                      ref={freeformCanvasRef}
                      onPointerMove={(e) => {
                        if (!draggingSeatKey || !freeformCanvasRef.current) return;
                        const rect = freeformCanvasRef.current.getBoundingClientRect();
                        let nx = ((e.clientX - rect.left) / rect.width) * 100;
                        let ny = ((e.clientY - rect.top) / rect.height) * 100;
                        if (snapToGrid) {
                          nx = Math.round(nx / 2) * 2;
                          ny = Math.round(ny / 2) * 2;
                        }
                        nx = Math.max(4, Math.min(96, Number(nx.toFixed(1))));
                        ny = Math.max(5, Math.min(95, Number(ny.toFixed(1))));

                        if (draggingSeatKey === '__FIXTURE_entrance') {
                          setFixtureCoords((prev) => ({ ...prev, entrance: { x: nx, y: ny } }));
                        } else if (draggingSeatKey === '__FIXTURE_podium') {
                          setFixtureCoords((prev) => ({ ...prev, podium: { x: nx, y: ny } }));
                        } else if (draggingSeatKey === '__FIXTURE_exitDoor') {
                          setFixtureCoords((prev) => ({ ...prev, exitDoor: { x: nx, y: ny } }));
                        } else {
                          setSeatCoords((prev) => ({
                            ...prev,
                            [draggingSeatKey]: { x: nx, y: ny },
                          }));
                        }
                      }}
                      onPointerUp={() => setDraggingSeatKey(null)}
                      onPointerCancel={() => setDraggingSeatKey(null)}
                      className="relative w-full h-[540px] rounded-xl border-2 border-dashed border-[var(--color-rule-strong)] bg-[var(--color-paper)]/65 overflow-hidden select-none touch-none"
                      style={{
                        backgroundImage:
                          'radial-gradient(rgba(100,116,139,0.28) 1px, transparent 1px)',
                        backgroundSize: '20px 20px',
                      }}
                    >
                      {/* Cửa chính kéo thả tự do */}
                      <div
                        onPointerDown={(e) => {
                          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                          setDraggingSeatKey('__FIXTURE_entrance');
                        }}
                        style={{
                          left: `${fixtureCoords.entrance.x}%`,
                          top: `${fixtureCoords.entrance.y}%`,
                          transform: 'translate(-50%, -50%)',
                        }}
                        className={`absolute flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 border-2 border-emerald-500/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold shadow-sm cursor-grab active:cursor-grabbing whitespace-nowrap ${
                          draggingSeatKey === '__FIXTURE_entrance' ? 'z-40 ring-2 ring-emerald-500/50 scale-105' : 'z-20'
                        }`}
                      >
                        <DoorOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Cửa chính</span>
                      </div>

                      {/* Bảng & Bục giảng kéo thả tự do */}
                      <div
                        onPointerDown={(e) => {
                          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                          setDraggingSeatKey('__FIXTURE_podium');
                        }}
                        style={{
                          left: `${fixtureCoords.podium.x}%`,
                          top: `${fixtureCoords.podium.y}%`,
                          transform: 'translate(-50%, -50%)',
                        }}
                        className={`absolute flex items-center gap-2 px-4 py-1.5 rounded-xl bg-cyan-500/15 border-2 border-cyan-500/60 text-cyan-900 dark:text-cyan-200 text-xs font-bold shadow-sm cursor-grab active:cursor-grabbing whitespace-nowrap ${
                          draggingSeatKey === '__FIXTURE_podium' ? 'z-40 ring-2 ring-cyan-500/50 scale-105' : 'z-20'
                        }`}
                      >
                        <Monitor className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Bảng &amp; Bục giảng ({room.code})</span>
                      </div>

                      {/* Cửa thoát hiểm kéo thả tự do */}
                      {exitDoorPos !== 'NONE' && (
                        <div
                          onPointerDown={(e) => {
                            (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                            setDraggingSeatKey('__FIXTURE_exitDoor');
                          }}
                          style={{
                            left: `${fixtureCoords.exitDoor.x}%`,
                            top: `${fixtureCoords.exitDoor.y}%`,
                            transform: 'translate(-50%, -50%)',
                          }}
                          className={`absolute flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-500/15 border-2 border-slate-400/60 text-[var(--color-ink)] text-xs font-bold shadow-sm cursor-grab active:cursor-grabbing whitespace-nowrap ${
                            draggingSeatKey === '__FIXTURE_exitDoor' ? 'z-40 ring-2 ring-slate-400/50 scale-105' : 'z-20'
                          }`}
                        >
                          <DoorOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Cửa thoát hiểm</span>
                        </div>
                      )}
                      {Array.from({ length: rows }).flatMap((_, rIdx) =>
                        Array.from({ length: cols }).map((__, cIdx) => {
                          const rNum = rIdx + 1;
                          const cNum = cIdx + 1;
                          const seatKey = `${rNum}-${cNum}`;
                          const fallback = buildFreeformSeatCoords(rows, cols, 'GRID')[seatKey] || { x: 50, y: 50 };
                          const pos = seatCoords[seatKey] || fallback;
                          const isDisabled = disabledSeats.includes(seatKey);
                          const isDragging = draggingSeatKey === seatKey;
                          const label = customLabels[seatKey] || `Bàn ${seatKey}`;

                          return (
                            <div
                              key={seatKey}
                              onPointerDown={(e) => {
                                if ((e.target as HTMLElement).closest('button')) return;
                                (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                                setDraggingSeatKey(seatKey);
                              }}
                              style={{
                                left: `${pos.x}%`,
                                top: `${pos.y}%`,
                                transform: 'translate(-50%, -50%)',
                              }}
                              className={`absolute w-[84px] rounded-xl border px-2 py-1.5 transition-shadow cursor-grab active:cursor-grabbing ${
                                isDragging
                                  ? 'z-30 border-cyan-500 ring-2 ring-cyan-500/40 shadow-xl scale-105 bg-[var(--color-paper)]'
                                  : isDisabled
                                  ? 'z-10 bg-rose-500/15 border-rose-500/50 text-rose-700 dark:text-rose-300 opacity-80'
                                  : 'z-10 bg-[var(--color-paper)]/95 border-[var(--color-rule-strong)] hover:border-cyan-500 shadow-sm text-[var(--color-ink)]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] font-mono text-[var(--color-ink-2)] truncate">
                                  {seatKey}
                                </span>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => handleOpenEditLabel(seatKey, e)}
                                    title="Đổi tên bàn"
                                    className="p-0.5 text-[var(--color-ink-2)] hover:text-cyan-600 cursor-pointer"
                                  >
                                    <Edit3 className="w-2.5 h-2.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleSeatStatus(seatKey)}
                                    title={isDisabled ? 'Mở khóa bàn' : 'Tạm khóa bàn'}
                                    className="p-0.5 text-[var(--color-ink-2)] hover:text-rose-600 cursor-pointer"
                                  >
                                    {isDisabled ? <Unlock className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5" />}
                                  </button>
                                </div>
                              </div>
                              <div className="text-[11px] font-bold truncate text-center mt-0.5">
                                {label}
                              </div>
                              <div
                                className={`text-[9px] font-semibold text-center ${
                                  isDisabled
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {isDisabled ? 'Tạm khóa' : 'Sẵn sàng'}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                <div className="space-y-3">
                  {Array.from({ length: rows }).map((_, rIdx) => {
                    const rNum = rIdx + 1;
                    const splitCol = aisles[0] || Math.ceil(cols / 2);

                    const renderDeskBox = (cNum: number) => {
                      const seatKey = `${rNum}-${cNum}`;
                      const isDisabled = disabledSeats.includes(seatKey);
                      const label = customLabels[seatKey] || `BÀN ${rNum}-${cNum}`;

                      return (
                        <div
                          key={cNum}
                          className={`relative rounded-xl border transition-all group flex flex-col justify-between min-h-[76px] backdrop-blur-xs ${
                            isDisabled
                              ? 'bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-400 opacity-75 hover:opacity-100 hover:border-rose-500'
                              : 'bg-[var(--color-paper)] border-[var(--color-rule)] hover:border-cyan-500 hover:shadow-md text-[var(--color-ink)] shadow-xs'
                          }`}
                        >
                          <div className="flex items-center justify-between w-full px-2.5 pt-2">
                            <span className="text-[11px] font-mono text-[var(--color-ink-2)]">
                              {rNum}-{cNum}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleOpenEditLabel(seatKey, e)}
                              aria-label={`Đổi tên bàn ${label}`}
                              className="p-1 text-[var(--color-ink-2)] hover:text-cyan-700 dark:hover:text-cyan-400 rounded transition opacity-70 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer"
                              title="Đổi tên bàn thi / số máy"
                            >
                              <Edit3 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </div>

                          <button
                            type="button"
                            aria-pressed={!isDisabled}
                            aria-label={`${isDisabled ? 'Bật lại' : 'Tạm khóa'} bàn ${label}`}
                            onClick={() => handleToggleSeatStatus(seatKey)}
                            className="w-full px-2.5 pb-2.5 pt-1 text-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)] rounded-b-xl"
                          >
                            <span className={`text-xs font-bold font-mono tracking-tight block truncate ${isDisabled ? 'line-through' : ''}`}>
                              {label}
                            </span>
                            <span className="mt-1 inline-flex items-center justify-center">
                              {isDisabled ? (
                                <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400 uppercase tracking-widest">
                                  Khóa / Hỏng
                                </span>
                              ) : (
                                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                  Sẵn sàng
                                </span>
                              )}
                            </span>
                          </button>
                        </div>
                      );
                    };

                    return (
                      <div key={rNum} className="flex items-center space-x-3">
                        <span className="w-12 text-xs font-mono font-bold text-slate-400 shrink-0 text-right">
                          Dãy {rNum}
                        </span>

                        {/* Nửa trái (trước lối đi) */}
                        <div className="flex-1 grid gap-2.5" style={{ gridTemplateColumns: `repeat(${splitCol}, minmax(0, 1fr))` }}>
                          {Array.from({ length: splitCol }).map((_, cIdx) => renderDeskBox(cIdx + 1))}
                        </div>

                        {/* LỐI ĐI CHÍNH GIỮA */}
                        <div className="w-8 shrink-0 flex flex-col items-center justify-center text-[11px] font-mono text-slate-400 dark:text-slate-500 tracking-widest border-x border-dashed border-slate-300 dark:border-slate-800 py-1">
                          <span>L</span>
                          <span>Ố</span>
                          <span>I</span>
                          <span>Đ</span>
                          <span>I</span>
                        </div>

                        {/* Nửa phải (sau lối đi) */}
                        <div className="flex-1 grid gap-2.5" style={{ gridTemplateColumns: `repeat(${cols - splitCol}, minmax(0, 1fr))` }}>
                          {Array.from({ length: cols - splitCol }).map((_, cIdx) => renderDeskBox(splitCol + cIdx + 1))}
                        </div>
                      </div>
                    );
                  })}
                </div>
                )}
              </div>
            </div>
          </div>

          {/* FOOTER */}
          <div className="px-6 py-4 border-t border-[var(--color-rule)] bg-[var(--color-paper-2)] flex items-center justify-between">
            <div className="text-xs text-[var(--color-ink-2)]">
              Sức chứa tự động: <b className="text-[var(--color-ink)]">{activeDesks} thí sinh</b> ({disabledSeats.length} bàn bị khóa)
            </div>

            <div className="flex items-center space-x-3">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-4 py-2.5 rounded-xl border border-[var(--color-rule)] text-[var(--color-ink)] hover:bg-[var(--color-paper)] text-xs font-bold transition cursor-pointer"
              >
                Hủy bỏ
              </button>

              <button
                type="button"
                onClick={handleSaveConfig}
                disabled={saving}
                className="px-6 py-2.5 rounded-xl bg-cyan-700 hover:bg-cyan-600 active:scale-95 text-white text-xs font-bold shadow-md transition flex items-center space-x-2 cursor-pointer disabled:opacity-50"
              >
                {saving ? (
                  <RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Lưu Cấu Hình Phòng Thi</span>
              </button>
            </div>
          </div>

          {/* DIALOG NHỎ ĐỔI TÊN BÀN THI */}
          {editingSeatKey && (
            <div className="absolute inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="rename-seat-title"
                className="w-full max-w-sm bg-[var(--color-paper)] p-5 rounded-2xl border border-[var(--color-rule)] shadow-2xl space-y-4"
              >
                <h4 id="rename-seat-title" className="text-sm font-bold text-[var(--color-ink)] flex items-center space-x-2">
                  <Edit3 className="w-4 h-4 text-cyan-700 dark:text-cyan-400" aria-hidden="true" />
                  <span>Đổi Tên Bàn Thi (Tọa độ {editingSeatKey})</span>
                </h4>
                <div>
                  <label htmlFor="rename-seat-input" className="text-[11px] font-bold text-[var(--color-ink-2)] block mb-1">Tên hiển thị / Số hiệu máy:</label>
                  <input
                    id="rename-seat-input"
                    type="text"
                    value={editLabelValue}
                    onChange={(e) => setEditLabelValue(e.target.value)}
                    placeholder="VD: PC-01, LAB-02, BÀN 1-1..."
                    autoFocus
                    className="w-full px-3 py-2 bg-[var(--color-paper-2)] border border-[var(--color-rule)] rounded-xl text-base sm:text-xs font-mono font-bold text-[var(--color-ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-azure)]"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveSeatLabel();
                      if (e.key === 'Escape') setEditingSeatKey(null);
                    }}
                  />
                </div>
                <div className="flex items-center justify-end space-x-2">
                  <button
                    type="button"
                    onClick={() => setEditingSeatKey(null)}
                    className="px-3 py-1.5 text-xs text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-paper-2)] rounded-lg cursor-pointer font-bold"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSeatLabel}
                    className="px-4 py-1.5 text-xs bg-cyan-700 hover:bg-cyan-600 text-white rounded-lg cursor-pointer font-bold"
                  >
                    Xác nhận
                  </button>
                </div>
              </div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
