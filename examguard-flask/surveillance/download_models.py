# ==============================================================================
# EXAMGUARD AI - ONNX MODEL DOWNLOADER (YOLO11-POSE & YOLO11-DETECT)
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import hashlib
import os
import sys
import requests

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

try:
    from .config import SurveillanceConfig
except ImportError:
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from surveillance.config import SurveillanceConfig

MIN_VALID_SIZE_BYTES = 1 * 1024 * 1024  # 1 MB
MAX_VALID_SIZE_BYTES = 50 * 1024 * 1024  # 50 MB cap


def _download_file(url: str, dest_path: str, label: str, expected_sha256: str = "") -> bool:
    if os.path.exists(dest_path) and os.path.getsize(dest_path) >= MIN_VALID_SIZE_BYTES:
        size_mb = os.path.getsize(dest_path) / (1024 * 1024)
        print(f"[MODEL] {label} đã tồn tại ({size_mb:.2f} MB): {dest_path}")
        return True

    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    tmp_path = f"{dest_path}.tmp"

    print(f"[MODEL] Đang tải {label} từ {url} ...")
    try:
        with requests.get(url, stream=True, timeout=120, allow_redirects=True) as resp:
            resp.raise_for_status()
            downloaded = 0
            hasher = hashlib.sha256()
            with open(tmp_path, "wb") as f:
                for chunk in resp.iter_content(chunk_size=1024 * 128):
                    if chunk:
                        downloaded += len(chunk)
                        if downloaded > MAX_VALID_SIZE_BYTES:
                            raise ValueError(f"Dung lượng file vượt quá giới hạn tối đa {MAX_VALID_SIZE_BYTES // (1024 * 1024)} MB.")
                        hasher.update(chunk)
                        f.write(chunk)

        if downloaded < MIN_VALID_SIZE_BYTES:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
            raise ValueError(f"Dung lượng file tải về quá nhỏ ({downloaded} bytes), có thể bị lỗi.")

        if expected_sha256:
            actual_sha256 = hasher.hexdigest().lower()
            if actual_sha256 != expected_sha256.strip().lower():
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
                raise ValueError(f"Sai chữ ký SHA-256 cho {label} (nhận {actual_sha256[:16]}...).")

        os.replace(tmp_path, dest_path)
        size_mb = os.path.getsize(dest_path) / (1024 * 1024)
        print(f"[MODEL] Tải thành công {label} ({size_mb:.2f} MB) -> {dest_path}")
        return True
    except Exception as exc:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        print(f"[MODEL ERROR] Không thể tải {label}: {exc}")
        return False


def ensure_models_downloaded() -> dict:
    """Đảm bảo 2 mô hình YOLO11 ONNX (Pose + Object Detection) có sẵn trên đĩa."""
    pose_ok = _download_file(
        SurveillanceConfig.YOLO_POSE_URL,
        SurveillanceConfig.YOLO_POSE_MODEL_PATH,
        "yolo11n-pose.onnx",
    )
    detect_ok = _download_file(
        SurveillanceConfig.YOLO_DETECT_URL,
        SurveillanceConfig.YOLO_DETECT_MODEL_PATH,
        "yolo11n.onnx",
    )
    return {
        "pose_model": pose_ok,
        "detect_model": detect_ok,
        "pose_path": SurveillanceConfig.YOLO_POSE_MODEL_PATH,
        "detect_path": SurveillanceConfig.YOLO_DETECT_MODEL_PATH,
    }


if __name__ == "__main__":
    res = ensure_models_downloaded()
    print("[MODEL SUMMARY]", res)
    if not (res["pose_model"] and res["detect_model"]):
        sys.exit(1)
