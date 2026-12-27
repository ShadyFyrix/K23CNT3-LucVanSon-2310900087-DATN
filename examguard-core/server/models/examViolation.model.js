const mongoose = require('mongoose');

const ExamViolationSchema = new mongoose.Schema({
  session: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'ExamSession', 
    required: true 
  },
  examStudent: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'ExamStudent', 
    required: true 
  },
  student: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Student' 
  },
  type: { 
    type: String, 
    enum: [
      'LOOK_AWAY',          // Quay mặt ra ngoài quá 5s (-5đ)
      'MULTIPLE_FACES',     // Phát hiện 2 khuôn mặt trong khung hình (-15đ)
      'NO_FACE',            // Rời khỏi khung hình quá 10s (-10đ)
      'PHONE_DETECTED',     // Phát hiện điện thoại (-20đ)
      'EARPHONE_DETECTED',  // Phát hiện đeo tai nghe / thiết bị âm thanh (-10đ)
      'SUSPICIOUS_OBJECT',  // Tài liệu / vật dụng khả nghi (-10đ)
      'PROCTOR_INSPECTION', // Cán bộ coi thi đi ngang kiểm tra bàn (0đ - Không trừ điểm)
      'SEB_INTEGRITY_BREACH',// Vi phạm phần mềm khóa màn hình (-30đ)
      'MANUAL_WARNING',     // Cảnh báo thủ công từ giám thị (-5đ)
      'TAB_SWITCH',         // Rời khỏi tab làm bài (-10đ)
      'COPY_PASTE',         // Sao chép / dán nội dung (-10đ)
      'RIGHT_CLICK',        // Click chuột phải (-5đ)
      'DEVTOOLS_OPEN',      // Mở DevTools F12 (-30đ)
      'FULLSCREEN_EXIT',    // Thoát chế độ toàn màn hình (-10đ)
      'HEAD_POSE_PHONE',    // Cúi mặt nhìn điện thoại (-20đ)
      'SUSPICIOUS_SIDE',    // Liếc nhìn sang bài bạn (-10đ)
      'IMPERSONATION_DETECTED', // Thi hộ (-50đ)
      // Các sự kiện vi phạm giám sát thể chất & camera phòng thi (Surveillance Microservice)
      'POSTURE_ABSENT',        // Rời khỏi vị trí ghế thi (-20đ)
      'POSTURE_STANDING',      // Đứng dậy trong giờ thi (-15đ)
      'POSTURE_COLLAPSE',      // Gục ngã xuống bàn / Sự cố y tế (0đ - Khẩn cấp)
      'POSTURE_IRREGULAR_POSTURE', // Tư thế bất thường (-5đ)
      'POSTURE_TURN_SIDE',     // Xoay đầu/người nghi nhìn bài (-8đ)
      'POSTURE_HAND_RAISE',    // Giơ tay gọi giám thị (0đ - Thông tin)
      'POSTURE_HEAD_DOWN',     // Cúi gục đầu xuống bàn (-5đ)
      'BOOK_DETECTED',         // Phát hiện tài liệu/sách (-10đ)
      'CROWDING_DETECTED',     // Tụ tập / trao đổi gần nhau (-15đ)
      'PROLONGED_IMMOBILITY',  // Bất động kéo dài quá 45s (-15đ / Video loop giả mạo)
      'FORCE_CHECKIN_OVERRIDE',// Giám thị đặc cách Check-in (Audit)
      'CHECKIN_LOCKED',        // Khóa cổng Check-in sau N lần sai 1:1
      'TWIN_VERIFICATION_REQUIRED', // Yêu cầu xác nhận song sinh 2 lớp
      'FACE_OCCLUDED',         // Che mặt / đeo khẩu trang / kính râm / tay che mặt liên tiếp
      'SPOOF_DETECTED',        // Phát hiện giả mạo ảnh in / màn hình trong khi thi (-30đ)
      'EYE_GAZE_AWAY',         // Đảo mắt / liếc con ngươi liên tục dù đầu giữ thẳng (-5đ)
      'WINDOW_BLUR',           // Mất tiêu điểm cửa sổ trình duyệt quá thời gian cho phép (-5đ)
      'DEVICE_CHANGED',        // Đổi thiết bị / trình duyệt giữa giờ thi
      'CAMERA_TELEMETRY_LOST', // Mất tín hiệu khung hình webcam giám sát kéo dài
      'VIRTUAL_CAMERA_DETECTED', // Phát hiện thiết bị camera ảo (OBS / ManyCam / DroidCam...)
      'SCREEN_SHARE_STOPPED',  // Thí sinh dừng chia sẻ màn hình giám sát
      'SCREEN_SHARE_NOT_FULL', // Chỉ chia sẻ 1 cửa sổ/tab thay vì toàn màn hình
      'UNAUTHORIZED_APP',      // Agent phát hiện ứng dụng ngoài danh sách cho phép
      'REMOTE_CONTROL_APP_DETECTED', // Agent phát hiện công cụ điều khiển từ xa / quay màn hình
      'PEER_MOVEMENT_IGNORED'  // Người khác vừa nộp bài đi ngang (Log đối chiếu)
    ],
    required: true 
  },
  cameraId: {
    type: String,
    default: ''
  },
  source: {
    type: String,
    default: ''
  },
  severity: {
    type: String,
    enum: ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
    default: 'LOW'
  },
  penalty: { 
    type: Number, 
    default: 0 // Số điểm bị trừ (0 nếu là PROCTOR_INSPECTION)
  },
  snapshotUrl: { 
    type: String, 
    default: '' // Ảnh snapshot bằng chứng lúc xảy ra sự kiện
  },
  isProctorPresence: { 
    type: Boolean, 
    default: false // Đánh dấu sự kiện do cán bộ coi thi xuất hiện trong camera
  },
  proctorName: { 
    type: String, 
    default: '' // Tên Giám thị / Thanh tra nếu AI nhận diện được khuôn mặt
  },
  isDismissed: { 
    type: Boolean, 
    default: false // Giám thị bấm "Bỏ qua / Huỷ phạt" nếu nhận nhầm
  },
  dismissReason: { 
    type: String, 
    default: '' 
  },
  metadata: { 
    type: mongoose.Schema.Types.Mixed, 
    default: {} // yaw, pitch, roll, similarity, bbox
  }
}, { timestamps: true });

module.exports = mongoose.model('ExamViolation', ExamViolationSchema);
