import React, { useCallback, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  User,
  LayoutGrid,
  Sun,
  Moon,
  ArrowLeft,
  RotateCw,
  FlipHorizontal2
} from 'lucide-react';
import { useTheme } from '../../../context/ThemeContext';
import {
  LiveFaceTrackingOverlay,
  LiveFaceTrackingStatus
} from '../../../components/biometrics/LiveFaceTrackingOverlay';

export interface FaceCheckInExamData {
  session: {
    id: string;
    code: string;
    title: string;
    roomCode: string;
    roomName: string;
  };
  student: {
    id: string;
    name: string;
    studentCode: string;
    email?: string;
  };
  examStudent: {
    id: string;
    candidateCode: string;
    seatRow: number;
    seatCol: number;
    seatPin?: string;
    trustScore: number;
  };
}

interface FaceCheckInGateProps {
  examData: FaceCheckInExamData;
  bindVideoRef: (el: HTMLVideoElement | null) => void;
  cameraActive: boolean;
  isFaceCheckingIn: boolean;
  faceCheckinError: string | null;
  checkInErrorCode?: string | null;
  attempts?: number;
  maxAttempts?: number;
  isCheckInLocked?: boolean;
  studentHasKyc?: boolean;
  deviceChanged?: boolean;
  faceSimilarity: number | null;
  faceTrackingIntervalMs?: number;
  onFaceCheckIn: () => void;
  onBackToLobby?: () => void;
  onRetryCamera?: () => void;
}

/**
 * Cổng Check-In Sinh Trắc Học & Xác Thực Chỗ Ngồi (Face Check-In Gate)
 */
export const FaceCheckInGate: React.FC<FaceCheckInGateProps> = ({
  examData,
  bindVideoRef,
  cameraActive,
  isFaceCheckingIn,
  faceCheckinError,
  checkInErrorCode,
  attempts = 0,
  maxAttempts = 3,
  isCheckInLocked = false,
  studentHasKyc = true,
  deviceChanged = false,
  faceSimilarity,
  faceTrackingIntervalMs = 380,
  onFaceCheckIn,
  onBackToLobby,
  onRetryCamera
}) => {
  const { isDark, toggleTheme } = useTheme();
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [trackingStatus, setTrackingStatus] = useState<LiveFaceTrackingStatus | null>(null);
  const [mirrored, setMirrored] = useState(false);

  const handleVideoRef = useCallback(
    (el: HTMLVideoElement | null) => {
      localVideoRef.current = el;
      bindVideoRef(el);
    },
    [bindVideoRef]
  );

  const scanStatus = isFaceCheckingIn
    ? 'scanning'
    : faceSimilarity !== null
    ? 'success'
    : faceCheckinError
    ? 'failed'
    : 'idle';

  return (
    <div
      className={`min-h-screen flex flex-col justify-between p-4 sm:p-6 md:p-8 font-sans relative overflow-x-hidden transition-colors duration-200 ${
        isDark ? 'bg-[var(--color-paper)] text-slate-100' : 'bg-slate-50 text-slate-900'
      }`}
    >
      {/* ── TOP HEADER ── */}
      <header
        className={`flex items-center justify-between gap-3 border-b pb-4 max-w-5xl mx-auto w-full relative z-10 ${
          isDark ? 'border-slate-800' : 'border-slate-200'
        }`}
      >
        <div className="flex items-center space-x-3.5 min-w-0">
          <img
            src="/logo.png"
            alt="ExamGuard AI"
            className="w-10 h-10 object-contain rounded-2xl p-1 bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 shadow-xs shrink-0"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-extrabold text-base tracking-tight text-slate-900 dark:text-white">
                EXAMGUARD <span className="text-blue-600 dark:text-blue-400">AI</span>
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-500/30 flex items-center space-x-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-500" />
                <span>Cổng điểm danh khuôn mặt</span>
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
              Xác thực khuôn mặt và đối chiếu sơ đồ chỗ ngồi trước khi mở đề thi
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2.5 shrink-0">
          <div className="hidden sm:flex items-center space-x-2 text-xs font-mono text-slate-600 dark:text-slate-400">
            <span>Ca thi: <b className="text-slate-900 dark:text-white">{examData.session.code}</b></span>
            <span aria-hidden="true">•</span>
            <span>Phòng: <b className="text-teal-700 dark:text-teal-400">{examData.session.roomName || examData.session.roomCode}</b></span>
          </div>

          {onBackToLobby && (
            <button
              type="button"
              onClick={onBackToLobby}
              aria-label="Quay về phòng chờ ca thi"
              className={`min-h-[40px] flex items-center space-x-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                isDark
                  ? 'border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Phòng chờ ca thi</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            title={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
            aria-label={isDark ? 'Chuyển sang chế độ Sáng' : 'Chuyển sang chế độ Tối'}
            className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border transition cursor-pointer ${
              isDark
                ? 'border-slate-800 text-amber-400 hover:bg-slate-900'
                : 'border-slate-200 text-blue-600 hover:bg-slate-100'
            }`}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* ── CENTER GRID ── */}
      <div className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-6 my-auto relative z-10 py-4">
        {/* Left: Camera Feed & Biometric HUD (7 cols) */}
        <div className="lg:col-span-7 flex flex-col justify-center space-y-4">
          <div
            className={`relative rounded-2xl overflow-hidden aspect-video sm:aspect-[4/3] flex items-center justify-center border-2 shadow-xl transition-colors ${
              isDark
                ? 'bg-slate-950 border-slate-800/80 shadow-black/50'
                : 'bg-slate-900 border-slate-300 shadow-slate-300/40'
            }`}
          >
            <video
              ref={handleVideoRef}
              autoPlay
              playsInline
              muted
              disablePictureInPicture
              controlsList="nodownload noplaybackrate"
              className={`w-full h-full object-cover ${mirrored ? 'transform -scale-x-100' : ''}`}
            />

            <LiveFaceTrackingOverlay
              videoRef={localVideoRef}
              cameraActive={cameraActive}
              scanStatus={scanStatus}
              pollIntervalMs={faceTrackingIntervalMs}
              similarity={faceSimilarity}
              mirrored={mirrored}
              onStatusChange={setTrackingStatus}
            />

            <div className="absolute top-3.5 left-3.5 flex items-center space-x-2 bg-slate-950/85 backdrop-blur-sm px-3 py-1 rounded-full border border-slate-700/60 text-xs">
              <span className={`w-2 h-2 rounded-full ${cameraActive ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              <span className={`font-semibold text-[11px] uppercase tracking-wider ${cameraActive ? 'text-emerald-300' : 'text-amber-300'}`}>
                {cameraActive ? 'Camera đã kết nối' : 'Chưa kết nối Camera'}
              </span>
            </div>

            <div className="absolute top-3.5 right-3.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMirrored((m) => !m)}
                title={mirrored ? 'Đang lật gương · Bấm để xem đúng chiều thực tế' : 'Đang xem đúng chiều thực tế · Bấm để lật gương'}
                className={`p-1.5 rounded-full border backdrop-blur-sm transition cursor-pointer ${
                  mirrored
                    ? 'bg-blue-600/85 border-blue-400/60 text-white'
                    : 'bg-slate-950/85 border-slate-700/70 text-slate-200 hover:text-white'
                }`}
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
              </button>
              <div className="hidden sm:flex bg-slate-950/85 backdrop-blur-sm px-2.5 py-1 rounded-full text-[11px] text-slate-200 font-mono border border-slate-700/70 items-center space-x-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    !cameraActive
                      ? 'bg-slate-400'
                      : trackingStatus?.ready
                      ? 'bg-emerald-400'
                      : trackingStatus?.faceDetected
                      ? 'bg-amber-400'
                      : 'bg-teal-400'
                  }`}
                />
                <span>
                  {!cameraActive
                    ? 'Đang chờ cấp quyền'
                    : trackingStatus?.ready
                    ? 'AI Tracking · Đạt chuẩn'
                    : trackingStatus?.faceDetected
                    ? 'AI Tracking · Chỉnh tư thế'
                    : 'AI Tracking · Đang tìm mặt'}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            {!cameraActive && (
              <div
                role="alert"
                className="p-3.5 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/35 rounded-2xl text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start space-x-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">
                    Chưa thu được tín hiệu webcam. Hãy kiểm tra quyền truy cập Camera trên thanh địa chỉ trình duyệt và đảm bảo không có ứng dụng khác đang chiếm camera.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => (onRetryCamera ? onRetryCamera() : window.location.reload())}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Thử kết nối lại Camera</span>
                </button>
              </div>
            )}

            {deviceChanged && (
              <div
                role="alert"
                className="p-3 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 rounded-2xl text-xs text-amber-900 dark:text-amber-300 flex items-center space-x-2"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Phát hiện thay đổi thiết bị hoặc trình duyệt trong ca thi. Vui lòng quét lại khuôn mặt để tiếp tục làm bài.</span>
              </div>
            )}

            {studentHasKyc === false && !isCheckInLocked && (
              <div
                role="alert"
                className="p-3 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 rounded-2xl text-xs text-amber-900 dark:text-amber-300 flex items-center space-x-2"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  Tài khoản chưa hoàn tất đăng ký khuôn mặt mẫu. Vui lòng đăng ký trong hồ sơ hoặc liên hệ Giám thị để được xác nhận vào thi đặc cách.
                </span>
              </div>
            )}

            {isCheckInLocked ? (
              <div
                role="alert"
                className="p-4 bg-rose-50 dark:bg-rose-500/15 border-2 border-rose-300 dark:border-rose-500/50 rounded-2xl text-xs text-rose-900 dark:text-rose-200 space-y-1.5"
              >
                <div className="flex items-center space-x-2 font-bold text-rose-800 dark:text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Cổng điểm danh tạm khóa ({attempts}/{maxAttempts} lần chưa khớp)</span>
                </div>
                <p>Hệ thống đang chờ Giám thị đối chiếu trực tiếp và xác nhận vào thi đặc cách. Màn hình sẽ tự động mở ngay khi Giám thị duyệt.</p>
              </div>
            ) : checkInErrorCode === 'TWIN_VERIFICATION_REQUIRED' ? (
              <div
                role="alert"
                className="p-4 bg-purple-50 dark:bg-purple-500/15 border-2 border-purple-300 dark:border-purple-500/40 rounded-2xl text-xs text-purple-900 dark:text-purple-200 space-y-1"
              >
                <div className="font-bold text-purple-800 dark:text-purple-300">Yêu cầu giám thị xác nhận trực tiếp</div>
                <p>Hệ thống ghi nhận khuôn mặt có độ tương đồng gần với hồ sơ khác. Vui lòng giơ tay để Giám thị đối chiếu thẻ sinh viên và mở khóa vào thi.</p>
              </div>
            ) : null}

            <button
              type="button"
              onClick={onFaceCheckIn}
              disabled={isFaceCheckingIn || !cameraActive || faceSimilarity !== null || isCheckInLocked || studentHasKyc === false}
              className={`w-full min-h-[48px] py-3.5 px-6 rounded-2xl font-bold text-xs sm:text-sm uppercase tracking-wider shadow-md transition-all flex items-center justify-center space-x-2.5 disabled:opacity-50 disabled:cursor-not-allowed group cursor-pointer ${
                faceSimilarity !== null
                  ? 'bg-emerald-700 text-white'
                  : 'bg-blue-700 hover:bg-blue-600 text-white'
              }`}
            >
              {isFaceCheckingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang xác thực khuôn mặt &amp; vị trí chỗ ngồi…</span>
                </>
              ) : faceSimilarity !== null ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-200" />
                  <span>Xác thực thành công · Đang mở đề thi</span>
                </>
              ) : isCheckInLocked ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-rose-200" />
                  <span>Đang chờ Giám thị mở khóa đặc cách…</span>
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4 group-hover:scale-105 transition-transform" />
                  <span>
                    Quét khuôn mặt điểm danh vào bài thi {attempts > 0 ? `(Lần ${attempts}/${maxAttempts})` : ''}
                  </span>
                </>
              )}
            </button>

            {(checkInErrorCode === 'EYE_OCCLUDED' || checkInErrorCode === 'MOUTH_OCCLUDED') && (
              <div className="p-2.5 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 rounded-xl text-xs text-amber-900 dark:text-amber-300">
                Gợi ý: {checkInErrorCode === 'EYE_OCCLUDED' ? 'Vui lòng tháo kính râm hoặc bỏ vật che vùng mắt.' : 'Vui lòng tháo khẩu trang hoặc bỏ vật che miệng khi quét.'}
              </div>
            )}

            {faceCheckinError && (
              <div
                role="alert"
                className="p-3 bg-rose-50 dark:bg-rose-500/10 border border-rose-300 dark:border-rose-500/30 rounded-2xl text-xs text-rose-800 dark:text-rose-300 flex items-center space-x-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>{faceCheckinError}</span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Candidate Card & Desk Matrix Assignment (5 cols) */}
        <div className="lg:col-span-5 flex flex-col justify-center space-y-4">
          <div
            className={`border rounded-2xl p-5 sm:p-6 space-y-5 shadow-md transition-colors ${
              isDark ? 'bg-[var(--color-paper-2)] border-slate-800' : 'bg-white border-slate-200'
            }`}
          >
            <div>
              <span className="text-[11px] font-bold text-teal-700 dark:text-teal-400 uppercase tracking-wider block mb-1">
                Hồ sơ thí sinh
              </span>
              <div className="flex items-center space-x-3.5 pt-1">
                <div className="w-12 h-12 rounded-2xl bg-blue-500/10 border border-blue-500/25 flex items-center justify-center text-blue-700 dark:text-blue-400 font-bold text-base shrink-0">
                  <User className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
                    {examData.student.name}
                  </h2>
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                    MSSV: {examData.student.studentCode}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    SBD: <span className="font-mono font-bold text-slate-900 dark:text-slate-200">{examData.examStudent.candidateCode}</span>
                  </p>
                </div>
              </div>
            </div>

            <div
              className={`p-4 rounded-2xl border relative overflow-hidden transition-colors ${
                isDark
                  ? 'bg-slate-900/70 border-blue-500/20'
                  : 'bg-slate-50 border-blue-200'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-800 dark:text-slate-200">
                  <span className="flex items-center space-x-1.5">
                    <LayoutGrid className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Vị trí chỗ ngồi quy định</span>
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-400 text-[11px] font-medium">
                    Đã phân bổ
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center pt-1 font-mono">
                  <div className={`p-2 rounded-xl border ${
                    isDark ? 'bg-slate-950 border-slate-800' : 'bg-white border-slate-200 shadow-2xs'
                  }`}>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Dãy/Hàng</span>
                    <span className="text-lg font-extrabold text-slate-900 dark:text-white">
                      H{examData.examStudent.seatRow}
                    </span>
                  </div>
                  <div className={`p-2 rounded-xl border ${
                    isDark ? 'bg-slate-950 border-slate-800' : 'bg-white border-slate-200 shadow-2xs'
                  }`}>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Cột bàn</span>
                    <span className="text-lg font-extrabold text-blue-700 dark:text-blue-400">
                      C{examData.examStudent.seatCol}
                    </span>
                  </div>
                  <div className={`p-2 rounded-xl border ${
                    isDark ? 'bg-slate-950 border-slate-800' : 'bg-white border-slate-200 shadow-2xs'
                  }`}>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Mã PIN</span>
                    <span className="text-lg font-extrabold text-amber-700 dark:text-amber-400">
                      {examData.examStudent.seatPin || '—'}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 text-center pt-1">
                  Thí sinh ngồi đúng bàn <b>H{examData.examStudent.seatRow}-C{examData.examStudent.seatCol}</b> theo sơ đồ phòng thi
                </p>
              </div>
            </div>

            <div
              className={`p-3 rounded-2xl border text-xs space-y-1 ${
                isDark
                  ? 'bg-slate-950/40 border-slate-800/80 text-slate-300'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <span className="font-semibold block text-slate-900 dark:text-slate-200">
                Quy định xác thực sinh trắc học:
              </span>
              <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                <li>Khuôn mặt nhìn thẳng camera, không đeo khẩu trang hoặc kính râm.</li>
                <li>Hệ thống đối chiếu khuôn mặt định kỳ trong suốt thời gian làm bài.</li>
                <li>Mọi hành vi nhờ người thi hộ sẽ bị lập biên bản và đình chỉ bài thi.</li>
              </ul>
            </div>
          </div>
        </div>
      </div>

      {/* ── FOOTER ── */}
      <footer className="text-center text-xs text-slate-500 dark:text-slate-400 relative z-10 pt-2">
        ExamGuard AI · Trường Đại học Nguyễn Trãi · Cổng Điểm Danh Sinh Trắc Học
      </footer>
    </div>
  );
};
