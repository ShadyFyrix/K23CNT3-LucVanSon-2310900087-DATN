import os
from pathlib import Path
try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

try:
    from pydantic import BaseModel
except ImportError:
    from dataclasses import dataclass
    class BaseModel:
        pass


BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent

# Nạp file .env từ thư mục gốc dự án (hoặc fallback về thư mục cục bộ)
# Dùng override=False để biến môi trường truyền trực tiếp từ shell/container luôn được ưu tiên (12-factor & fail-fast)
if load_dotenv:
    root_env_file = ROOT_DIR / ".env"
    local_env_file = BASE_DIR / ".env"
    if root_env_file.exists():
        load_dotenv(dotenv_path=root_env_file, override=False)
    elif local_env_file.exists():
        load_dotenv(dotenv_path=local_env_file, override=False)

# Cấu hình thư mục lưu trữ dữ liệu khuôn mặt (ưu tiên biến môi trường FACE_DATA_DIR, mặc định trong thư mục data/ của dịch vụ)
face_data_env = os.getenv("FACE_DATA_DIR")
if face_data_env and (os.name != "nt" or not face_data_env.startswith("/var/")):
    DATA_DIR = Path(face_data_env)
else:
    DATA_DIR = BASE_DIR / "data"

# Đường dẫn models: ưu tiên biến môi trường MODELS_DIR hoặc /app/models (không bị volume /app/data che khuất)
_env_models = os.getenv("MODELS_DIR")
_baked_models = BASE_DIR / "models"
_legacy_models = BASE_DIR / "data" / "models"
_data_models = DATA_DIR / "models"

if _env_models and Path(_env_models).exists():
    MODELS_DIR = Path(_env_models)
elif _baked_models.exists() and any(_baked_models.glob("*.onnx")):
    MODELS_DIR = _baked_models
elif _legacy_models.exists() and any(_legacy_models.glob("*.onnx")):
    MODELS_DIR = _legacy_models
elif _data_models.exists():
    MODELS_DIR = _data_models
else:
    MODELS_DIR = _legacy_models

FACES_DIR = DATA_DIR / "registered_faces"
REGISTER_DIR = (DATA_DIR / "register") if (DATA_DIR / "register").exists() else (BASE_DIR / "www" / "register")
DB_PATH = DATA_DIR / "faces_vector_db.json"

# Đảm bảo các thư mục dữ liệu ghi được tồn tại an toàn
try:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    FACES_DIR.mkdir(parents=True, exist_ok=True)
except Exception as e:
    print(f"[Config] Lưu ý khởi tạo thư mục dữ liệu: {e}")

class Settings(BaseModel):
    # Paths
    BASE_DIR: Path = BASE_DIR
    DATA_DIR: Path = DATA_DIR
    MODELS_DIR: Path = MODELS_DIR
    FACES_DIR: Path = FACES_DIR
    REGISTER_DIR: Path = REGISTER_DIR
    DB_PATH: Path = DB_PATH

    # App Settings
    APP_NAME: str = "ExamGuard AI Service"
    APP_VERSION: str = "2.0.0"
    DEBUG: bool = os.getenv("DEBUG", "false").lower() in ("true", "1", "yes")
    
    # Face Quality Thresholds
    MIN_FACE_SIZE: int = 50          # Minimum width & height of detected face in pixels
    MIN_FACE_RATIO: float = 0.010    # Face area must be at least 1.0% of whole frame
    MIN_BRIGHTNESS: float = 28.0     # Mean grayscale brightness (0-255)
    MAX_BRIGHTNESS: float = 240.0    # Avoid overexposure
    MAX_LIGHTING_ASYMMETRY: float = float(os.getenv("MAX_LIGHTING_ASYMMETRY", "75.0"))  # Max L-R brightness delta
    MIN_BLUR_SCORE: float = 2.5      # Laplacian variance threshold on normalized 160x160 crop (laptop webcams)

    # Strict eKYC Registration Rules (Admin configurable)
    KYC_REQUIRE_STRAIGHT: bool = True
    KYC_MIN_ANGLES: int = 5
    KYC_STRICT_QUALITY: bool = True
    KYC_REJECT_OCCLUSION: bool = True
    KYC_CHECK_CROSS_ANGLE: bool = True
    KYC_CROSS_ANGLE_MIN_SIM: float = 0.45
    KYC_PREVENT_DUPLICATE: bool = True
    KYC_DUPLICATE_THRESHOLD: float = 0.70
    
    # Face Recognition Thresholds
    SIMILARITY_THRESHOLD: float = float(os.getenv("SIMILARITY_THRESHOLD", "0.68"))  # Cosine similarity threshold (0.0 to 1.0)
    GREY_ZONE_MIN_SIMILARITY: float = float(os.getenv("GREY_ZONE_MIN_SIMILARITY", "0.52"))  # Lower bound requiring Proctor review
    CONTINUOUS_VERIFY_THRESHOLD: float = float(os.getenv("CONTINUOUS_VERIFY_THRESHOLD", "0.56"))
    IMPERSONATION_ALERT_THRESHOLD: float = float(os.getenv("IMPERSONATION_ALERT_THRESHOLD", "0.50"))
    TWIN_AMBIGUOUS_MARGIN: float = float(os.getenv("TWIN_AMBIGUOUS_MARGIN", "0.05"))  # Delta between top-1 and top-2 candidates
    EMBEDDING_DIM: int = 512            # Vector dimension (512 for ArcFace / MobileFaceNet)

    # Liveness & Anti-Spoofing Config
    LIVENESS_THRESHOLD: float = float(os.getenv("LIVENESS_THRESHOLD", "0.52"))    # Liveness confidence score threshold
    LIVENESS_MODE: str = os.getenv("LIVENESS_MODE", "OPENCV_MULTICUE")            # 'ONNX_MINIFASNET', 'OPENCV_MULTICUE', or 'OFF'
    MINIFASNET_MODEL_PATH: str = os.getenv("MINIFASNET_MODEL_PATH", str(MODELS_DIR / "minifasnet_v2.onnx"))

    # Head Pose, Occlusion & Eye Gaze Proctoring Thresholds (Admin configurable)
    ENABLE_HEAD_POSE_PNP: bool = os.getenv("ENABLE_HEAD_POSE_PNP", "true").lower() in ("true", "1", "yes")
    YAW_SAFE_DEG: float = float(os.getenv("YAW_SAFE_DEG", "18.0"))
    YAW_SUSPICIOUS_DEG: float = float(os.getenv("YAW_SUSPICIOUS_DEG", "30.0"))
    PITCH_LOOK_DOWN_DEG: float = float(os.getenv("PITCH_LOOK_DOWN_DEG", "-15.0"))
    PITCH_PHONE_DOWN_DEG: float = float(os.getenv("PITCH_PHONE_DOWN_DEG", "-25.0"))
    OCCLUSION_ASYMMETRY_THRESHOLD: float = float(os.getenv("OCCLUSION_ASYMMETRY_THRESHOLD", "0.32"))
    GAZE_HORIZONTAL_THRESHOLD: float = float(os.getenv("GAZE_HORIZONTAL_THRESHOLD", "0.32"))
    GAZE_VERTICAL_DOWN_THRESHOLD: float = float(os.getenv("GAZE_VERTICAL_DOWN_THRESHOLD", "0.36"))
    MIN_SECONDARY_FACE_RATIO_ROOM: float = float(os.getenv("MIN_SECONDARY_FACE_RATIO_ROOM", "0.25"))
    MIN_SECONDARY_FACE_RATIO_HOME: float = float(os.getenv("MIN_SECONDARY_FACE_RATIO_HOME", "0.15"))
    MIN_SECONDARY_HEIGHT_RATIO: float = float(os.getenv("MIN_SECONDARY_HEIGHT_RATIO", "0.45"))
    
    # Model Configurations
    YUNET_MODEL_URL: str = "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"
    ARCFACE_MODEL_URL: str = "https://github.com/onnx/models/raw/main/validated/vision/body_analysis/arcface/model/arcfaceresnet100-8.onnx"
    
    YUNET_MODEL_PATH: str = str(MODELS_DIR / "face_detection_yunet.onnx")
    ARCFACE_MODEL_PATH: str = str(
        (MODELS_DIR / "w600k_mbf.onnx") if (MODELS_DIR / "w600k_mbf.onnx").exists()
        else (MODELS_DIR / "arcface_resnet100.onnx") if (MODELS_DIR / "arcface_resnet100.onnx").exists()
        else (MODELS_DIR / "face_recognition_sface.onnx")
    )
    
    # Storage & Database (MongoDB)
    STORAGE_TYPE: str = os.getenv("STORAGE_TYPE", "mongodb") # 'mongodb', 'local', or 'qdrant'
    MONGODB_URI: str = os.getenv("MONGODB_URI") or os.getenv("MONGO_URI") or "mongodb://localhost:27017/examguard_ai_db"
    MONGODB_DB_NAME: str = os.getenv("MONGODB_DB_NAME", "examguard_ai_db")
    USE_MONGODB: bool = True
    QDRANT_URL: str = os.getenv("QDRANT_URL", "http://localhost:6333")
    QDRANT_COLLECTION: str = os.getenv("QDRANT_COLLECTION", "examguard_faces")
    FACE_DB_ENCRYPTION_KEY: str = os.getenv("FACE_DB_ENCRYPTION_KEY", "")

    # Microservice Security (Node.js <-> Python HMAC Authentication)
    INTERNAL_AI_SECRET: str = os.getenv("INTERNAL_AI_SECRET", "ExamGuard_AI_Internal_Microservice_Secret_Key_999")
    REQUIRE_HMAC_AUTH: bool = os.getenv("REQUIRE_HMAC_AUTH", "true").lower() in ("true", "1", "yes")

settings = Settings()

_WEAK_SECRETS = {
    "",
    "ExamGuard_AI_Internal_Microservice_Secret_Key_999",
    "ChangeMe_Internal_Secret_2026!",
    "REPLACE_WITH_RANDOM_64_HEX_INTERNAL_SECRET",
}
_IS_PRODUCTION = (
    os.getenv("NODE_ENV", "").strip().lower() == "production"
    or os.getenv("ENV", "").strip().lower() == "production"
)


def _is_weak_ai_secret(secret_val: str) -> bool:
    s = str(secret_val or "").strip()
    if len(s) < 16 or s in _WEAK_SECRETS:
        return True
    return s.upper().startswith(("REPLACE_WITH_", "CHANGEME", "CHANGE_ME", "YOUR_"))


if _IS_PRODUCTION and _is_weak_ai_secret(settings.INTERNAL_AI_SECRET):
    raise RuntimeError(
        "SECURITY ERROR: INTERNAL_AI_SECRET must be set to a strong non-default secret in production."
    )

