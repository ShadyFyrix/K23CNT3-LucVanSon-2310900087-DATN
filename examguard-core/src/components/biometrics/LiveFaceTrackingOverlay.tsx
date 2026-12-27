import React, { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../api/apiClient';
import { BiometricScanStatus } from './FaceIdVerificationAnimation';

export interface LiveFaceTrackingStatus {
  faceDetected: boolean;
  ready: boolean;
  numFaces: number;
  guidance: string;
  severity: 'idle' | 'ready' | 'warning' | 'danger' | 'success';
  yawDeg: number;
  pitchDeg: number;
}

interface RawPoint {
  x: number;
  y: number;
}

interface RawBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RawLandmarks {
  left_eye?: RawPoint;
  right_eye?: RawPoint;
  nose_tip?: RawPoint;
  mouth_left?: RawPoint;
  mouth_right?: RawPoint;
}

interface TargetTrackingFrame {
  detected: boolean;
  box: RawBox | null;
  landmarks: RawLandmarks | null;
  ready: boolean;
  warning: boolean;
  updatedAt: number;
}

interface LiveFaceTrackingOverlayProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraActive: boolean;
  scanStatus: BiometricScanStatus;
  similarity?: number | null;
  mirrored?: boolean;
  pollIntervalMs?: number;
  onStatusChange?: (status: LiveFaceTrackingStatus) => void;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function lerpPoint(prev: RawPoint | undefined, next: RawPoint | undefined, t: number): RawPoint | undefined {
  if (!next) return undefined;
  if (!prev) return { ...next };
  return { x: lerp(prev.x, next.x, t), y: lerp(prev.y, next.y, t) };
}

function drawRoundedCorner(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  radius: number
) {
  const r = Math.min(radius, len * 0.6);
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + len);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.lineTo(x + len, y);

  // Top-right
  ctx.moveTo(x + w - len, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + len);

  // Bottom-right
  ctx.moveTo(x + w, y + h - len);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + w - len, y + h);

  // Bottom-left
  ctx.moveTo(x + len, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + h - len);
  ctx.stroke();
}

/**
 * Live 60fps Face-Tracking Biometric Overlay
 * - Gọi /api/face/detect-pose định kỳ (~380ms) để lấy bbox + 5 điểm mốc thật + góc đầu 3D
 * - Nội suy mượt 60fps bám sát khuôn mặt người dùng theo thời gian thực
 * - Khớp chuẩn 1:1 với video đang bật `-scale-x-100` và `object-cover`
 */
export const LiveFaceTrackingOverlay: React.FC<LiveFaceTrackingOverlayProps> = ({
  videoRef,
  cameraActive,
  scanStatus,
  similarity = null,
  mirrored = false,
  pollIntervalMs = 380,
  onStatusChange,
}) => {
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanStatusRef = useRef<BiometricScanStatus>(scanStatus);
  const similarityRef = useRef<number | null>(similarity);
  const mirroredRef = useRef<boolean>(mirrored);
  const pollIntervalMsRef = useRef<number>(pollIntervalMs);
  const onStatusChangeRef = useRef(onStatusChange);

  const targetRef = useRef<TargetTrackingFrame>({
    detected: false,
    box: null,
    landmarks: null,
    ready: false,
    warning: false,
    updatedAt: 0,
  });

  const smoothBoxRef = useRef<RawBox | null>(null);
  const smoothLmRef = useRef<RawLandmarks | null>(null);

  const [hudStatus, setHudStatus] = useState<LiveFaceTrackingStatus>({
    faceDetected: false,
    ready: false,
    numFaces: 0,
    guidance: 'Đưa khuôn mặt vào chính giữa khung hình',
    severity: 'idle',
    yawDeg: 0,
    pitchDeg: 0,
  });

  useEffect(() => {
    scanStatusRef.current = scanStatus;
  }, [scanStatus]);

  useEffect(() => {
    similarityRef.current = similarity;
  }, [similarity]);

  useEffect(() => {
    mirroredRef.current = mirrored;
  }, [mirrored]);

  useEffect(() => {
    pollIntervalMsRef.current = Math.max(200, Math.min(1500, Number(pollIntervalMs) || 380));
  }, [pollIntervalMs]);

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    if (!cameraActive) {
      targetRef.current = {
        detected: false,
        box: null,
        landmarks: null,
        ready: false,
        warning: false,
        updatedAt: 0,
      };
      smoothBoxRef.current = null;
      smoothLmRef.current = null;
      const overlay = overlayCanvasRef.current;
      if (overlay) {
        overlay.getContext('2d')?.clearRect(0, 0, overlay.width, overlay.height);
      }
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let rafId = 0;
    let isFetching = false;
    let nextFetchAt = 0;
    let retryMs = 1000;

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }

    const emitStatus = (next: LiveFaceTrackingStatus) => {
      setHudStatus((prev) => {
        if (
          prev.faceDetected === next.faceDetected &&
          prev.ready === next.ready &&
          prev.numFaces === next.numFaces &&
          prev.guidance === next.guidance &&
          prev.severity === next.severity &&
          Math.abs(prev.yawDeg - next.yawDeg) < 1 &&
          Math.abs(prev.pitchDeg - next.pitchDeg) < 1
        ) {
          return prev;
        }
        onStatusChangeRef.current?.(next);
        return next;
      });
    };

    const requestDetectPose = (video: HTMLVideoElement) => {
      const cap = captureCanvasRef.current;
      if (!cap || video.videoWidth <= 0 || video.videoHeight <= 0) return;

      // Downscale nhẹ tối đa 480px để gửi siêu nhanh (<25KB/frame) và khớp tỷ lệ với video
      const scale = Math.min(1, 480 / video.videoWidth);
      const cw = Math.round(video.videoWidth * scale);
      const ch = Math.round(video.videoHeight * scale);
      if (cap.width !== cw || cap.height !== ch) {
        cap.width = cw;
        cap.height = ch;
      }

      const cctx = cap.getContext('2d');
      if (!cctx) return;
      cctx.drawImage(video, 0, 0, cw, ch);

      isFetching = true;
      nextFetchAt = Date.now() + Math.max(200, Math.min(1500, pollIntervalMsRef.current || 380));

      cap.toBlob(
        async (blob) => {
          if (!blob || signal.aborted || document.hidden) {
            isFetching = false;
            return;
          }
          try {
            const formData = new FormData();
            formData.append('image', blob, 'track.jpg');
            const res = await apiClient.post('/face/detect-pose', formData, {
              signal,
              headers: { 'Content-Type': 'multipart/form-data' },
              timeout: 6000,
            });
            if (signal.aborted) return;
            retryMs = 1000;

            const data = res.data;
            if (!data || !data.face_detected || !data.bbox) {
              targetRef.current = {
                detected: false,
                box: null,
                landmarks: null,
                ready: false,
                warning: false,
                updatedAt: Date.now(),
              };
              emitStatus({
                faceDetected: false,
                ready: false,
                numFaces: Number(data?.num_faces || 0),
                guidance: 'Đưa khuôn mặt vào chính giữa khung hình',
                severity: 'idle',
                yawDeg: 0,
                pitchDeg: 0,
              });
              return;
            }

            // Scale tọa độ về kích thước thật của video để vẽ sắc nét trên overlay canvas
            const invScale = 1 / scale;
            const rawBox = data.bbox;
            const scaledBox: RawBox = {
              x: rawBox.x * invScale,
              y: rawBox.y * invScale,
              width: rawBox.width * invScale,
              height: rawBox.height * invScale,
            };

            const scalePt = (p?: RawPoint): RawPoint | undefined =>
              p ? { x: p.x * invScale, y: p.y * invScale } : undefined;

            const lm = data.landmarks;
            const scaledLm: RawLandmarks | null = lm
              ? {
                  left_eye: scalePt(lm.left_eye),
                  right_eye: scalePt(lm.right_eye),
                  nose_tip: scalePt(lm.nose_tip),
                  mouth_left: scalePt(lm.mouth_left),
                  mouth_right: scalePt(lm.mouth_right),
                }
              : null;

            const numFaces = Number(data.num_faces || 1);
            const yawDeg = Math.round(Number(data.pose?.yaw_deg ?? 0));
            const pitchDeg = Math.round(Number(data.pose?.pitch_deg ?? 0));
            const occluded = Boolean(data.occlusion?.eye_occluded || data.occlusion?.mouth_occluded || data.occlusion?.face_occluded);
            const earDetected = Boolean(data.ear_accessory?.detected);
            const qualityValid = data.quality?.valid !== false;
            const faceAreaRatio = (rawBox.width * rawBox.height) / Math.max(1, cw * ch);
            const tooFar = faceAreaRatio < 0.045;
            const tooClose = faceAreaRatio > 0.58;
            const poseOff = Math.abs(yawDeg) > 18 || Math.abs(pitchDeg) > 18;

            let guidance = 'Khuôn mặt đạt chuẩn · Sẵn sàng quét điểm danh';
            let severity: LiveFaceTrackingStatus['severity'] = 'ready';
            let ready = true;

            if (numFaces > 1) {
              guidance = `Phát hiện ${numFaces} người trong khung — Chỉ giữ duy nhất 1 người`;
              severity = 'danger';
              ready = false;
            } else if (occluded) {
              guidance = data.occlusion?.eye_occluded
                ? 'Vui lòng tháo kính râm hoặc bỏ vật che vùng mắt'
                : 'Vui lòng tháo khẩu trang hoặc bỏ tay che mặt';
              severity = 'warning';
              ready = false;
            } else if (earDetected) {
              guidance = 'Phát hiện thiết bị đeo vùng tai (tai nghe) — Vui lòng tháo tai nghe nếu không thi Nghe';
              severity = 'warning';
              ready = false;
            } else if (tooFar) {
              guidance = 'Ngồi gần camera hơn một chút để nhận diện rõ';
              severity = 'warning';
              ready = false;
            } else if (tooClose) {
              guidance = 'Lùi nhẹ ra xa camera để thấy trọn khuôn mặt';
              severity = 'warning';
              ready = false;
            } else if (poseOff) {
              guidance = yawDeg > 18
                ? 'Xoay nhẹ mặt sang phải để nhìn thẳng camera'
                : yawDeg < -18
                ? 'Xoay nhẹ mặt sang trái để nhìn thẳng camera'
                : 'Giữ đầu thẳng và nhìn trực diện vào camera';
              severity = 'warning';
              ready = false;
            } else if (!qualityValid) {
              guidance = data.quality?.reasons?.[0] || 'Ánh sáng hoặc độ nét chưa đạt chuẩn — Giữ yên khuôn mặt';
              severity = 'warning';
              ready = false;
            }

            targetRef.current = {
              detected: true,
              box: scaledBox,
              landmarks: scaledLm,
              ready,
              warning: !ready,
              updatedAt: Date.now(),
            };

            emitStatus({
              faceDetected: true,
              ready,
              numFaces,
              guidance,
              severity,
              yawDeg,
              pitchDeg,
            });
          } catch (err: any) {
            if (signal.aborted) return;
            const status = err?.response?.status;
            const retryAfter = Number(err?.response?.headers?.['retry-after']);
            const delay = status === 429
              ? (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 15000)
              : retryMs;
            retryMs = Math.min(10000, retryMs * 2);
            nextFetchAt = Date.now() + Math.max(1000, delay);
          } finally {
            isFetching = false;
          }
        },
        'image/jpeg',
        0.72
      );
    };

    const renderFrame = (nowMs: number) => {
      if (signal.aborted) return;

      const video = videoRef.current;
      const overlay = overlayCanvasRef.current;

      if (video && overlay && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (overlay.width !== video.videoWidth || overlay.height !== video.videoHeight) {
          overlay.width = video.videoWidth;
          overlay.height = video.videoHeight;
        }

        const currentStatus = scanStatusRef.current;
        // Tạm dừng gọi detect-pose trong lúc đang xác thực 1:1 hoặc đã xác thực thành công
        const canPoll =
          !isFetching &&
          !document.hidden &&
          currentStatus !== 'scanning' &&
          currentStatus !== 'success' &&
          Date.now() >= nextFetchAt;

        if (canPoll) {
          requestDetectPose(video);
        }

        const ctx = overlay.getContext('2d');
        if (ctx) {
          const W = overlay.width;
          const H = overlay.height;
          ctx.clearRect(0, 0, W, H);

          const target = targetRef.current;
          const isStale = target.updatedAt > 0 && Date.now() - target.updatedAt > 2500 && currentStatus !== 'scanning';

          if (!target.detected || !target.box || isStale) {
            smoothBoxRef.current = null;
            smoothLmRef.current = null;

            // Vẽ khung ngắm căn giữa nhẹ nhàng khi chưa thấy khuôn mặt
            const guideSize = Math.min(W, H) * 0.44;
            const gx = (W - guideSize) / 2;
            const gy = (H - guideSize) / 2;
            const pulse = 0.45 + 0.25 * Math.sin(nowMs * 0.004);

            ctx.save();
            ctx.strokeStyle = `rgba(148, 163, 184, ${pulse.toFixed(2)})`;
            ctx.lineWidth = Math.max(2.5, W * 0.0045);
            ctx.lineCap = 'round';
            drawRoundedCorner(ctx, gx, gy, guideSize, guideSize, guideSize * 0.16, guideSize * 0.06);

            // Vòng oval định hướng mờ
            ctx.setLineDash([6, 8]);
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = `rgba(148, 163, 184, ${(pulse * 0.55).toFixed(2)})`;
            ctx.beginPath();
            ctx.ellipse(W / 2, H / 2, guideSize * 0.34, guideSize * 0.44, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else {
            // Nội suy mượt 60fps
            const alpha = 0.25;
            if (!smoothBoxRef.current) {
              smoothBoxRef.current = { ...target.box };
            } else {
              smoothBoxRef.current = {
                x: lerp(smoothBoxRef.current.x, target.box.x, alpha),
                y: lerp(smoothBoxRef.current.y, target.box.y, alpha),
                width: lerp(smoothBoxRef.current.width, target.box.width, alpha),
                height: lerp(smoothBoxRef.current.height, target.box.height, alpha),
              };
            }

            if (target.landmarks) {
              const prevLm = smoothLmRef.current || {};
              smoothLmRef.current = {
                left_eye: lerpPoint(prevLm.left_eye, target.landmarks.left_eye, alpha),
                right_eye: lerpPoint(prevLm.right_eye, target.landmarks.right_eye, alpha),
                nose_tip: lerpPoint(prevLm.nose_tip, target.landmarks.nose_tip, alpha),
                mouth_left: lerpPoint(prevLm.mouth_left, target.landmarks.mouth_left, alpha),
                mouth_right: lerpPoint(prevLm.mouth_right, target.landmarks.mouth_right, alpha),
              };
            }

            const sb = smoothBoxRef.current;
            const isMirrored = mirroredRef.current;
            // Mở rộng nhẹ khung 10% cho thoáng mặt và đồng bộ theo chế độ lật gương / đúng chiều thực tế
            const padX = sb.width * 0.1;
            const padY = sb.height * 0.12;
            const boxW = sb.width + padX * 2;
            const boxH = sb.height + padY * 2;
            const boxX = isMirrored ? W - (sb.x + sb.width + padX) : Math.max(4, sb.x - padX);
            const boxY = Math.max(4, sb.y - padY);

            // Chọn màu động theo trạng thái thực tế
            const isSuccess = currentStatus === 'success';
            const isScanning = currentStatus === 'scanning';
            const isFailed = currentStatus === 'failed';

            let accent = '#10b981'; // Emerald (ready)
            let glowRgba = 'rgba(16, 185, 129, 0.22)';
            let meshRgba = 'rgba(45, 212, 191, 0.34)';

            if (isSuccess) {
              accent = '#10b981';
              glowRgba = 'rgba(16, 185, 129, 0.35)';
              meshRgba = 'rgba(52, 211, 153, 0.45)';
            } else if (isScanning) {
              accent = '#0ea5e9';
              glowRgba = 'rgba(14, 165, 233, 0.32)';
              meshRgba = 'rgba(56, 189, 248, 0.45)';
            } else if (isFailed) {
              accent = '#f43f5e';
              glowRgba = 'rgba(244, 63, 94, 0.25)';
              meshRgba = 'rgba(251, 113, 133, 0.32)';
            } else if (target.warning) {
              accent = '#f59e0b';
              glowRgba = 'rgba(245, 158, 11, 0.25)';
              meshRgba = 'rgba(251, 191, 36, 0.34)';
            }

            ctx.save();

            // 1. Lưới sinh trắc học 3D nối đúng 5 điểm mốc thật
            const lm = smoothLmRef.current;
            if (lm && lm.left_eye && lm.right_eye && lm.nose_tip && lm.mouth_left && lm.mouth_right) {
              const mapX = (rawX: number) => (isMirrored ? W - rawX : rawX);
              const re = { x: mapX(lm.right_eye.x), y: lm.right_eye.y };
              const le = { x: mapX(lm.left_eye.x), y: lm.left_eye.y };
              const nose = { x: mapX(lm.nose_tip.x), y: lm.nose_tip.y };
              const mr = { x: mapX(lm.mouth_right.x), y: lm.mouth_right.y };
              const ml = { x: mapX(lm.mouth_left.x), y: lm.mouth_left.y };

              const rawBoxX = isMirrored ? W - (sb.x + sb.width) : sb.x;
              const rawBoxY = sb.y;
              const foreheadMid = { x: rawBoxX + sb.width * 0.5, y: rawBoxY + sb.height * 0.08 };
              const cheekR = { x: rawBoxX + sb.width * 0.14, y: rawBoxY + sb.height * 0.58 };
              const cheekL = { x: rawBoxX + sb.width * 0.86, y: rawBoxY + sb.height * 0.58 };
              const chin = { x: rawBoxX + sb.width * 0.5, y: rawBoxY + sb.height * 0.96 };
              const noseBridge = { x: (re.x + le.x) / 2, y: (re.y + le.y) / 2 };

              const segments: Array<[RawPoint, RawPoint]> = [
                [foreheadMid, re], [foreheadMid, le], [foreheadMid, noseBridge],
                [re, le], [re, nose], [le, nose], [noseBridge, nose],
                [re, cheekR], [le, cheekL], [cheekR, nose], [cheekL, nose],
                [cheekR, mr], [cheekL, ml], [nose, mr], [nose, ml],
                [mr, ml], [mr, chin], [ml, chin], [cheekR, chin], [cheekL, chin],
              ];

              ctx.strokeStyle = meshRgba;
              ctx.lineWidth = Math.max(1, W * 0.0016);
              ctx.beginPath();
              for (const [p1, p2] of segments) {
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
              }
              ctx.stroke();

              // 5 điểm mốc sinh trắc học thật
              const keyPoints = [re, le, nose, mr, ml];
              const ptRadius = Math.max(2.6, W * 0.0042);
              for (const pt of keyPoints) {
                ctx.beginPath();
                ctx.fillStyle = accent;
                ctx.arc(pt.x, pt.y, ptRadius, 0, Math.PI * 2);
                ctx.fill();

                ctx.beginPath();
                ctx.strokeStyle = 'rgba(255,255,255,0.85)';
                ctx.lineWidth = 1.2;
                ctx.arc(pt.x, pt.y, ptRadius + 2, 0, Math.PI * 2);
                ctx.stroke();
              }
            }

            // 2. Viền mềm bao quanh khuôn mặt
            ctx.strokeStyle = glowRgba;
            ctx.lineWidth = 1.5;
            ctx.strokeRect(boxX, boxY, boxW, boxH);

            // 3. Bốn góc Face ID động phát sáng
            ctx.strokeStyle = accent;
            ctx.lineWidth = Math.max(3.5, W * 0.006);
            ctx.lineCap = 'round';
            ctx.shadowColor = accent;
            ctx.shadowBlur = isScanning || isSuccess ? 14 : 8;
            const cornerLen = Math.min(boxW, boxH) * 0.2;
            drawRoundedCorner(ctx, boxX, boxY, boxW, boxH, cornerLen, cornerLen * 0.35);
            ctx.shadowBlur = 0;

            // 4. Tia laser quét dọc đúng trong vùng khuôn mặt khi đang xác thực
            if (isScanning) {
              const t = (Math.sin(nowMs * 0.0055) + 1) / 2;
              const scanY = boxY + 6 + t * (boxH - 12);
              const beamGrad = ctx.createLinearGradient(0, scanY - 24, 0, scanY + 6);
              beamGrad.addColorStop(0, 'rgba(14, 165, 233, 0)');
              beamGrad.addColorStop(1, 'rgba(14, 165, 233, 0.34)');
              ctx.fillStyle = beamGrad;
              ctx.fillRect(boxX + 3, Math.max(boxY + 2, scanY - 24), boxW - 6, Math.min(24, scanY - boxY));

              const lineGrad = ctx.createLinearGradient(boxX, 0, boxX + boxW, 0);
              lineGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
              lineGrad.addColorStop(0.5, '#38bdf8');
              lineGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
              ctx.strokeStyle = lineGrad;
              ctx.lineWidth = 2.5;
              ctx.beginPath();
              ctx.moveTo(boxX + 4, scanY);
              ctx.lineTo(boxX + boxW - 4, scanY);
              ctx.stroke();
            }

            // 5. Nhãn nhỏ phía trên khung khuôn mặt
            const simVal = similarityRef.current;
            const tagText = isSuccess
              ? `KHỚP ${simVal !== null ? `${Math.round(simVal * 100)}%` : '1:1'}`
              : isScanning
              ? 'ĐANG XÁC THỰC 1:1...'
              : target.warning
              ? 'CHỈNH TƯ THẾ'
              : 'FACE LOCKED';

            ctx.font = `700 ${Math.max(11, Math.round(W * 0.017))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
            const textWidth = ctx.measureText(tagText).width;
            const pillW = textWidth + 16;
            const pillH = Math.max(20, Math.round(W * 0.032));
            const pillX = Math.max(8, Math.min(W - pillW - 8, boxX + (boxW - pillW) / 2));
            const pillY = Math.max(8, boxY - pillH - 6);

            ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
            ctx.beginPath();
            ctx.roundRect(pillX, pillY, pillW, pillH, 999);
            ctx.fill();
            ctx.strokeStyle = accent;
            ctx.lineWidth = 1.2;
            ctx.stroke();

            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tagText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

            ctx.restore();
          }
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      controller.abort();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [cameraActive, videoRef]);

  const badgeTone =
    scanStatus === 'success'
      ? 'bg-emerald-950/85 border-emerald-500/50 text-emerald-200'
      : scanStatus === 'scanning'
      ? 'bg-sky-950/85 border-sky-400/50 text-sky-200'
      : hudStatus.severity === 'danger'
      ? 'bg-rose-950/85 border-rose-500/50 text-rose-200'
      : hudStatus.severity === 'warning'
      ? 'bg-amber-950/85 border-amber-500/50 text-amber-200'
      : hudStatus.severity === 'ready'
      ? 'bg-emerald-950/80 border-emerald-500/45 text-emerald-200'
      : 'bg-slate-950/80 border-slate-700/70 text-slate-200';

  const dotTone =
    scanStatus === 'success' || hudStatus.severity === 'ready'
      ? 'bg-emerald-400'
      : scanStatus === 'scanning'
      ? 'bg-sky-400 animate-ping'
      : hudStatus.severity === 'danger'
      ? 'bg-rose-400'
      : hudStatus.severity === 'warning'
      ? 'bg-amber-400'
      : 'bg-slate-400';

  const bottomMessage =
    scanStatus === 'success'
      ? `Xác thực khuôn mặt thành công${similarity !== null ? ` (${Math.round(similarity * 100)}%)` : ''}`
      : scanStatus === 'scanning'
      ? 'Đang đối chiếu sinh trắc học 1:1 với hồ sơ gốc…'
      : hudStatus.guidance;

  return (
    <>
      <canvas
        ref={overlayCanvasRef}
        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
      />
      {cameraActive && (
        <div className="absolute bottom-3 left-3 right-3 flex justify-center pointer-events-none">
          <div
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border backdrop-blur-md text-[11px] sm:text-xs font-semibold shadow-lg max-w-full ${badgeTone}`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${dotTone}`} />
            <span className="truncate">{bottomMessage}</span>
          </div>
        </div>
      )}
    </>
  );
};
