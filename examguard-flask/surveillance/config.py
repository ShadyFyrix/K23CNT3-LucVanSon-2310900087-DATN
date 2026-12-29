# ==============================================================================
# EXAMGUARD AI - SURVEILLANCE & ANTI-OVERLOAD CONFIGURATION
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import os

_SURVEILLANCE_DIR = os.path.dirname(os.path.abspath(__file__))
_FLASK_ROOT_DIR = os.path.dirname(_SURVEILLANCE_DIR)


def _resolve_models_dir() -> str:
    raw = os.getenv("SURVEILLANCE_MODELS_DIR", "")
    if raw:
        if os.path.isabs(raw):
            return raw
        return os.path.abspath(os.path.join(_FLASK_ROOT_DIR, raw))
    return os.path.join(_SURVEILLANCE_DIR, "models")


class SurveillanceConfig:
    # 1. HẠ TẦNG THỰC THI ĐA LUỒNG & BỘ ĐỆM
    MAX_WORKER_THREADS = int(os.getenv("SURVEILLANCE_MAX_WORKERS", 16))

    # 2. CẤU HÌNH ONNX RUNTIME CPU (CHẠY TRÊN SERVER KHÔNG CẦN GPU)
    MODELS_DIR = _resolve_models_dir()
    YOLO_POSE_MODEL_PATH = os.path.join(MODELS_DIR, "yolo11n-pose.onnx")
    YOLO_DETECT_MODEL_PATH = os.path.join(MODELS_DIR, "yolo11n.onnx")
    YOLO_POSE_URL = os.getenv(
        "YOLO_POSE_URL",
        "https://huggingface.co/unileon-robotics/YOLO11-ONNX/resolve/main/yolo11n-pose.onnx",
    )
    YOLO_DETECT_URL = os.getenv(
        "YOLO_DETECT_URL",
        "https://huggingface.co/unileon-robotics/YOLO11-ONNX/resolve/main/yolo11n.onnx",
    )
    ONNX_INTRA_OP_THREADS = int(os.getenv("SURVEILLANCE_ONNX_THREADS", 4))
    ONNX_INTER_OP_THREADS = 1
    POSE_CONF_THRESHOLD = float(os.getenv("POSE_CONF_THRESHOLD", 0.35))
    OBJ_CONF_THRESHOLD = float(os.getenv("OBJ_CONF_THRESHOLD", 0.35))
    NMS_IOU_THRESHOLD = float(os.getenv("NMS_IOU_THRESHOLD", 0.45))

    # 3. TỐI ƯU HÓA MÁY THÍ SINH (CANDIDATE WEBCAM)
    # Tần suất tối thiểu giữa 2 lần gửi liên tiếp (Token Bucket Rate Limiting)
    CLIENT_MIN_REQUEST_INTERVAL_SEC = float(os.getenv("CLIENT_MIN_REQUEST_INTERVAL", 4.5))
    # Kích thước frame tối ưu hóa cho máy thí sinh (Downscaling)
    CLIENT_FRAME_MAX_WIDTH = 320
    CLIENT_FRAME_MAX_HEIGHT = 240

    # 4. TỐI ƯU HÓA CAMERA PHÒNG THI (ROOM CCTV RTSP / HTTP / USB)
    # Tần suất lấy mẫu thưa từ luồng RTSP (FPS Decimation): 2.5 - 3.0 FPS thay vì 30 FPS
    CCTV_TARGET_FPS = float(os.getenv("CCTV_TARGET_FPS", 3.0))
    CCTV_SAMPLE_INTERVAL_SEC = 1.0 / CCTV_TARGET_FPS
    # Tần suất phát luồng MJPEG preview CCTV trực tiếp cho Giám thị (FPS)
    CCTV_PREVIEW_FPS = float(os.getenv("CCTV_PREVIEW_FPS", 12.0))
    # Kích thước frame phân tích CCTV
    CCTV_FRAME_WIDTH = 640
    CCTV_FRAME_HEIGHT = 360
    # Dung lượng buffer nhận luồng (Single-Slot Ring Buffer để loại trừ độ trễ tích lũy)
    CCTV_BUFFER_MAXSIZE = 1
    # Thời gian timeout tự động kết nối lại khi mất luồng RTSP (giây)
    CCTV_RECONNECT_TIMEOUT_SEC = 5.0

    # 5. BỘ LỌC TRỄ TRẠNG THÁI & CHỐNG SPAM (HYSTERESIS FILTER)
    # Thời gian duy trì trạng thái liên tục để xác nhận vi phạm (Debounce)
    DEBOUNCE_ABSENT_SEC = 3.0        # Rời ghế liên tục > 3s mới kích hoạt
    DEBOUNCE_STANDING_SEC = 3.0      # Đứng dậy liên tục > 3s mới kích hoạt
    DEBOUNCE_COLLAPSE_SEC = 4.0      # Gục ngã liên tục > 4s mới kích hoạt
    DEBOUNCE_TURN_SIDE_SEC = 3.5     # Quay đầu/nghiêng người liên tục > 3.5s
    DEBOUNCE_HAND_RAISE_SEC = 2.0    # Giơ tay gọi giám thị liên tục > 2s
    DEBOUNCE_PHONE_SEC = 1.5         # Phát hiện điện thoại
    DEBOUNCE_CROWDING_SEC = 4.0      # Tụ tập / trao đổi gần nhau > 4s

    # Ngưỡng phát hiện bất động bất thường (Immobility Thresholds)
    IMMOBILITY_TIME_THRESHOLD_SEC = 45.0  # Bất động liên tục > 45s
    IMMOBILITY_ENERGY_EPSILON = 0.008     # Ngưỡng biến thiên động năng tối thiểu

    # 6. ĐÍCH WEBHOOK & TÍCH HỢP HỆ THỐNG
    NODE_CORE_WEBHOOK_URL = os.getenv("NODE_CORE_WEBHOOK_URL", "http://localhost:3011/api/proctor/webhook")
    INTERNAL_AI_SECRET = os.getenv("INTERNAL_AI_SECRET", "ExamGuard_AI_Internal_Microservice_Secret_Key_999")
    ALLOW_LOCAL_CCTV_SOURCES = os.getenv("ALLOW_LOCAL_CCTV_SOURCES", "false").strip().lower() in ("true", "1", "yes")


_WEAK_FLASK_SECRETS = {
    "",
    "ExamGuard_AI_Internal_Microservice_Secret_Key_999",
    "ChangeMe_Internal_Secret_2026!",
    "REPLACE_WITH_RANDOM_64_HEX_INTERNAL_SECRET",
}
_IS_PROD_FLASK = (
    os.getenv("FLASK_ENV", "").strip().lower() == "production"
    or os.getenv("NODE_ENV", "").strip().lower() == "production"
)


def _is_weak_flask_secret(secret_val: str) -> bool:
    s = str(secret_val or "").strip()
    if len(s) < 16 or s in _WEAK_FLASK_SECRETS:
        return True
    return s.upper().startswith(("REPLACE_WITH_", "CHANGEME", "CHANGE_ME", "YOUR_"))


if _IS_PROD_FLASK and _is_weak_flask_secret(SurveillanceConfig.INTERNAL_AI_SECRET):
    raise RuntimeError(
        "SECURITY ERROR: INTERNAL_AI_SECRET must be set to a strong non-default secret in production."
    )
