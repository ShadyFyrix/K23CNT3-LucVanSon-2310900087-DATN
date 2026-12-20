import os
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "16777216")
import io
import re
import hmac
import json
import math
import time
import base64
import numpy as np
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, File, UploadFile, Form, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from app.services.face_service import FaceService
from app.core.hmac_auth import (
    compute_hmac_signature,
    is_allowed_internal_ip,
    replay_nonce_cache,
    MAX_TIMESTAMP_SKEW_SECONDS,
)
from app.schemas.models import (
    FaceEnrollResponse,
    FaceRecognizeResponse,
    FaceVerifyResponse,
    LivenessCheck,
    EmployeeFaceProfile,
    FaceActionDetectionResult,
    ProctorBatchAnalyzeRequest,
    ProctorBatchAnalyzeResponse,
    ProctorBatchItemResult,
    AntiCheatEventRequest,
    AntiCheatEventResponse
)

from app.core.liveness_checker import LivenessChecker
from app.config import settings

try:
    import cv2
except ImportError:
    cv2 = None

router = APIRouter(prefix="/v1", tags=["Face AI"])
face_service = FaceService()

MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB per uploaded image
MAX_BASE64_CHARS = 7 * 1024 * 1024  # ~5.25 MB decoded
_EMPLOYEE_ID_RE = re.compile(r"^[A-Za-z0-9_@.:-]{1,64}$")

_RUNTIME_FLOAT_BOUNDS = {
    "SIMILARITY_THRESHOLD": (0.35, 0.95),
    "CONTINUOUS_VERIFY_THRESHOLD": (0.35, 0.95),
    "IMPERSONATION_ALERT_THRESHOLD": (0.25, 0.90),
    "LIVENESS_THRESHOLD": (0.20, 0.95),
    "YAW_SAFE_DEG": (5.0, 45.0),
    "YAW_SUSPICIOUS_DEG": (12.0, 65.0),
    "PITCH_LOOK_DOWN_DEG": (-40.0, -5.0),
    "PITCH_PHONE_DOWN_DEG": (-55.0, -10.0),
    "OCCLUSION_ASYMMETRY_THRESHOLD": (0.10, 0.75),
    "GAZE_HORIZONTAL_THRESHOLD": (0.10, 0.75),
    "GAZE_VERTICAL_DOWN_THRESHOLD": (0.10, 0.80),
    "MIN_BLUR_SCORE": (0.5, 50.0),
    "MIN_BRIGHTNESS": (5.0, 140.0),
    "MAX_BRIGHTNESS": (150.0, 254.0),
    "MAX_LIGHTING_ASYMMETRY": (20.0, 150.0),
    "MIN_SECONDARY_FACE_RATIO_ROOM": (0.05, 0.70),
    "MIN_SECONDARY_FACE_RATIO_HOME": (0.05, 0.65),
    "KYC_CROSS_ANGLE_MIN_SIM": (0.25, 0.85),
    "KYC_DUPLICATE_THRESHOLD": (0.50, 0.95),
}

_RUNTIME_INT_BOUNDS = {
    "MIN_FACE_SIZE": (24, 200),
    "KYC_MIN_ANGLES": (1, 5),
}

_ALLOWED_LIVENESS_MODES = {"ONNX_MINIFASNET", "OPENCV_MULTICUE", "OFF"}


def _validate_employee_id(employee_id: str) -> str:
    clean = str(employee_id or "").strip()
    if not clean or not _EMPLOYEE_ID_RE.match(clean):
        raise HTTPException(
            status_code=400,
            detail="Mã định danh employee_id không hợp lệ (chỉ chấp nhận chữ, số và ký tự _@.:-, tối đa 64 ký tự).",
        )
    return clean


async def _read_upload_bounded(upload: UploadFile, max_bytes: int = MAX_IMAGE_BYTES) -> bytes:
    data = await upload.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Kích thước ảnh vượt quá giới hạn cho phép ({max_bytes // (1024 * 1024)} MB).",
        )
    return data


def _sanitize_runtime_config(payload: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Payload cấu hình phải là đối tượng JSON.")
    mapping = {
        "checkInSimilarityThreshold": "SIMILARITY_THRESHOLD",
        "continuousVerifyThreshold": "CONTINUOUS_VERIFY_THRESHOLD",
        "impersonationAlertThreshold": "IMPERSONATION_ALERT_THRESHOLD",
        "livenessMode": "LIVENESS_MODE",
        "livenessThreshold": "LIVENESS_THRESHOLD",
        "yawSafeDeg": "YAW_SAFE_DEG",
        "yawSuspiciousDeg": "YAW_SUSPICIOUS_DEG",
        "pitchLookDownDeg": "PITCH_LOOK_DOWN_DEG",
        "pitchPhoneDownDeg": "PITCH_PHONE_DOWN_DEG",
        "occlusionAsymmetryThreshold": "OCCLUSION_ASYMMETRY_THRESHOLD",
        "gazeHorizontalThreshold": "GAZE_HORIZONTAL_THRESHOLD",
        "gazeVerticalDownThreshold": "GAZE_VERTICAL_DOWN_THRESHOLD",
        "minFaceSizePx": "MIN_FACE_SIZE",
        "minBlurScore": "MIN_BLUR_SCORE",
        "minBrightness": "MIN_BRIGHTNESS",
        "maxBrightness": "MAX_BRIGHTNESS",
        "maxLightingAsymmetry": "MAX_LIGHTING_ASYMMETRY",
        "minSecondaryFaceRatioRoom": "MIN_SECONDARY_FACE_RATIO_ROOM",
        "minSecondaryFaceRatioHome": "MIN_SECONDARY_FACE_RATIO_HOME",
        "kycRequireStraightAngle": "KYC_REQUIRE_STRAIGHT",
        "kycMinRequiredAngles": "KYC_MIN_ANGLES",
        "kycStrictQualityCheck": "KYC_STRICT_QUALITY",
        "kycRejectOcclusion": "KYC_REJECT_OCCLUSION",
        "kycCheckCrossAngleConsistency": "KYC_CHECK_CROSS_ANGLE",
        "kycCrossAngleMinSim": "KYC_CROSS_ANGLE_MIN_SIM",
        "kycPreventDuplicateFace": "KYC_PREVENT_DUPLICATE",
        "kycDuplicateThreshold": "KYC_DUPLICATE_THRESHOLD",
    }
    is_prod = os.getenv("NODE_ENV", "").strip().lower() == "production"
    validated: Dict[str, Any] = {}
    for src_key, attr in mapping.items():
        if src_key not in payload or payload[src_key] is None or not hasattr(settings, attr):
            continue
        raw_val = payload[src_key]
        cur = getattr(settings, attr)
        if isinstance(cur, bool):
            if isinstance(raw_val, bool):
                val = raw_val
            elif isinstance(raw_val, str) and raw_val.strip().lower() in ("true", "false", "1", "0", "yes", "no"):
                val = raw_val.strip().lower() in ("true", "1", "yes")
            else:
                raise HTTPException(status_code=422, detail=f"Giá trị boolean không hợp lệ cho '{src_key}'.")
        elif isinstance(cur, int):
            try:
                num = float(raw_val)
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail=f"Giá trị số nguyên không hợp lệ cho '{src_key}'.")
            if not math.isfinite(num):
                raise HTTPException(status_code=422, detail=f"Giá trị '{src_key}' phải hữu hạn (không nhận NaN/Inf).")
            val = int(round(num))
            lo, hi = _RUNTIME_INT_BOUNDS.get(attr, (-10000, 10000))
            if val < lo or val > hi:
                raise HTTPException(status_code=422, detail=f"Giá trị '{src_key}' vượt ngoài biên cho phép [{lo}, {hi}].")
        elif isinstance(cur, float):
            try:
                val = float(raw_val)
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail=f"Giá trị số thực không hợp lệ cho '{src_key}'.")
            if not math.isfinite(val):
                raise HTTPException(status_code=422, detail=f"Giá trị '{src_key}' phải hữu hạn (không nhận NaN/Inf).")
            lo, hi = _RUNTIME_FLOAT_BOUNDS.get(attr, (-1000.0, 1000.0))
            if val < lo or val > hi:
                raise HTTPException(status_code=422, detail=f"Giá trị '{src_key}' vượt ngoài biên cho phép [{lo}, {hi}].")
        elif isinstance(cur, str):
            val = str(raw_val).strip().upper()
            if attr == "LIVENESS_MODE":
                if val not in _ALLOWED_LIVENESS_MODES:
                    raise HTTPException(status_code=422, detail=f"Chế độ livenessMode '{val}' không hợp lệ.")
                if is_prod and val == "OFF":
                    raise HTTPException(status_code=422, detail="Không được phép tắt Liveness (OFF) trên môi trường production.")
        else:
            continue
        validated[attr] = val
    return validated


def decode_image_file(file_bytes: bytes) -> Optional[np.ndarray]:
    """Decodes uploaded image bytes to BGR numpy array with size & pixel guards."""
    if cv2 is None or not file_bytes or len(file_bytes) > MAX_IMAGE_BYTES:
        return None
    try:
        nparr = np.frombuffer(file_bytes, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        if img is not None and (img.shape[0] * img.shape[1]) > 16777216:
            return None
        return img
    except Exception:
        return None


def decode_base64_image(base64_str: str) -> Optional[np.ndarray]:
    """Decodes base64 data URL string to BGR numpy array with size & pixel guards."""
    if not base64_str or cv2 is None or len(base64_str) > MAX_BASE64_CHARS:
        return None
    try:
        if "," in base64_str:
            base64_str = base64_str.split(",", 1)[1]
        img_bytes = base64.b64decode(base64_str, validate=False)
        return decode_image_file(img_bytes)
    except Exception:
        return None

@router.post("/face/enroll", response_model=FaceEnrollResponse, summary="Đăng ký khuôn mặt nhân viên")
async def enroll_face(
    image: UploadFile = File(..., description="Ảnh khuôn mặt rõ nét của nhân viên"),
    employee_id: str = Form(..., description="Mã nhân viên duy nhất (ví dụ: EMP001)"),
    full_name: Optional[str] = Form(None, description="Họ và tên nhân viên"),
    department: Optional[str] = Form(None, description="Phòng ban / Bộ phận"),
    check_quality: bool = Query(True, description="Kiểm tra chất lượng ảnh (độ nét, ánh sáng, kích thước)")
):
    clean_emp_id = _validate_employee_id(employee_id)
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh được gửi lên.")

    response = await run_in_threadpool(
        face_service.enroll_employee,
        image_bgr=img_bgr,
        employee_id=clean_emp_id,
        full_name=full_name.strip() if full_name else None,
        department=department.strip() if department else None,
        check_quality=check_quality,
    )
    return response

@router.post("/face/enroll-multi-angle", response_model=FaceEnrollResponse, summary="Đăng ký 5 góc khuôn mặt (Chính diện, Trái, Phải, Trên, Dưới)")
async def enroll_face_multi_angle(
    image_straight: Optional[UploadFile] = File(None, description="Ảnh góc trực diện (Straight/Frontal)"),
    image_left: Optional[UploadFile] = File(None, description="Ảnh nghiêng trái (Turn Left)"),
    image_right: Optional[UploadFile] = File(None, description="Ảnh nghiêng phải (Turn Right)"),
    image_up: Optional[UploadFile] = File(None, description="Ảnh ngước lên (Look Up)"),
    image_down: Optional[UploadFile] = File(None, description="Ảnh cúi xuống (Look Down)"),
    image: Optional[UploadFile] = File(None, description="Ảnh đơn (Fallback góc chính diện)"),
    employee_id: str = Form(..., description="Mã nhân viên / sinh viên"),
    full_name: Optional[str] = Form(None, description="Họ và tên"),
    department: Optional[str] = Form(None, description="Phòng ban / Lớp"),
    exclude_ids: Optional[str] = Form(None, description="Danh sách ID cùng chủ sở hữu để bỏ qua khi kiểm tra trùng"),
    check_quality: Optional[bool] = Query(None, description="Kiểm tra nghiêm ngặt chất lượng ảnh & ánh sáng"),
    require_straight: Optional[bool] = Query(None, description="Bắt buộc góc chính diện"),
    min_angles: Optional[int] = Query(None, description="Số góc tối thiểu (1-5)"),
    reject_occlusion: Optional[bool] = Query(None, description="Chặn che mặt / khẩu trang / kính râm"),
    check_cross_angle: Optional[bool] = Query(None, description="Kiểm tra đồng nhất danh tính giữa các góc"),
    cross_angle_min_sim: Optional[float] = Query(None, description="Ngưỡng tương đồng tối thiểu giữa các góc"),
    prevent_duplicate: Optional[bool] = Query(None, description="Chống đăng ký trùng với tài khoản khác"),
    duplicate_threshold: Optional[float] = Query(None, description="Ngưỡng phát hiện trùng khuôn mặt"),
):
    """
    Đăng ký đa góc khuôn mặt với hậu kiểm nghiêm ngặt:
    - Bắt buộc góc chính diện & tối thiểu N góc theo cấu hình Admin
    - Hậu kiểm độ sáng, ngược sáng, độ nét, kích thước mặt & nhiều khuôn mặt
    - Chặn che mặt, kiểm tra đồng nhất danh tính các góc & chống trùng với sinh viên khác
    """
    clean_emp_id = _validate_employee_id(employee_id)
    images_dict: Dict[str, np.ndarray] = {}

    if image_straight:
        b = await _read_upload_bounded(image_straight)
        img = decode_image_file(b)
        if img is not None:
            images_dict["straight"] = img
    elif image:
        b = await _read_upload_bounded(image)
        img = decode_image_file(b)
        if img is not None:
            images_dict["straight"] = img

    if image_left:
        b = await _read_upload_bounded(image_left)
        img = decode_image_file(b)
        if img is not None:
            images_dict["left"] = img

    if image_right:
        b = await _read_upload_bounded(image_right)
        img = decode_image_file(b)
        if img is not None:
            images_dict["right"] = img

    if image_up:
        b = await _read_upload_bounded(image_up)
        img = decode_image_file(b)
        if img is not None:
            images_dict["up"] = img

    if image_down:
        b = await _read_upload_bounded(image_down)
        img = decode_image_file(b)
        if img is not None:
            images_dict["down"] = img

    if len(images_dict) == 0:
        raise HTTPException(status_code=400, detail="Vui lòng cung cấp ít nhất 1 ảnh khuôn mặt hợp lệ.")

    response = await run_in_threadpool(
        face_service.enroll_employee_multi_angle,
        images_dict=images_dict,
        employee_id=clean_emp_id,
        full_name=full_name.strip() if full_name else None,
        department=department.strip() if department else None,
        check_quality=check_quality,
        require_straight=require_straight,
        min_angles=min_angles,
        reject_occlusion=reject_occlusion,
        check_cross_angle=check_cross_angle,
        cross_angle_min_sim=cross_angle_min_sim,
        prevent_duplicate=prevent_duplicate,
        duplicate_threshold=duplicate_threshold,
        exclude_ids=_parse_str_list(exclude_ids),
    )
    return response

@router.post("/face/recognize", response_model=FaceRecognizeResponse, summary="Nhận diện khuôn mặt (1:N Identification)")
async def recognize_face(
    image: UploadFile = File(..., description="Ảnh chụp từ camera chấm công"),
    threshold: float = Query(settings.SIMILARITY_THRESHOLD, description="Ngưỡng độ tương đồng cosine"),
    check_liveness: bool = Query(True, description="Bật kiểm tra chống giả mạo / Anti-Spoofing"),
    check_quality: bool = Query(True, description="Kiểm tra chất lượng ảnh trước khi nhận diện")
):
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh.")

    response = await run_in_threadpool(
        face_service.recognize_face,
        image_bgr=img_bgr,
        threshold=threshold,
        check_liveness=check_liveness,
        check_quality=check_quality,
    )
    return response

@router.post("/face/verify", response_model=FaceVerifyResponse, summary="Xác thực khuôn mặt theo mã NV (1:1 Verification)")
async def verify_face(
    image: UploadFile = File(..., description="Ảnh chụp từ camera"),
    employee_id: str = Form(..., description="Mã nhân viên cần đối chiếu"),
    threshold: float = Query(settings.SIMILARITY_THRESHOLD, description="Ngưỡng độ tương đồng"),
    check_liveness: bool = Query(True, description="Bật kiểm tra Liveness"),
    check_quality: bool = Query(True, description="Kiểm tra chất lượng ảnh")
):
    clean_emp_id = _validate_employee_id(employee_id)
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh.")

    response = await run_in_threadpool(
        face_service.verify_employee,
        image_bgr=img_bgr,
        employee_id=clean_emp_id,
        threshold=threshold,
        check_liveness=check_liveness,
        check_quality=check_quality,
    )
    return response

@router.post("/face/liveness", response_model=LivenessCheck, summary="Kiểm tra Liveness / Chống giả mạo độc lập")
async def check_liveness(
    image: UploadFile = File(..., description="Ảnh chụp kiểm tra liveness")
):
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh.")

    faces = await run_in_threadpool(face_service.detector.detect_faces, img_bgr)
    if not faces:
        raise HTTPException(status_code=400, detail="Không tìm thấy khuôn mặt trong ảnh.")

    return await run_in_threadpool(LivenessChecker.check_liveness, img_bgr, faces[0].bbox, landmarks=faces[0].landmarks)

@router.post("/face/extract-embedding", summary="Trích xuất vector 512-D tạm thời cho Session Anchor")
async def extract_face_embedding(
    image: UploadFile = File(..., description="Ảnh chụp chân dung từ camera thí sinh")
):
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh.")

    result = await run_in_threadpool(face_service.extract_single_embedding, img_bgr)
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("message", "Không tìm thấy khuôn mặt."))
    return result

@router.post("/face/detect-pose", summary="Phát hiện Bounding Box và Tư thế khuôn mặt 5 góc thời gian thực")
async def detect_face_pose(
    image: UploadFile = File(..., description="Ảnh frame từ camera"),
    identify: bool = Query(False, description="Bật nhận diện danh tính ArcFace (mặc định False để tiết kiệm CPU)")
):
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh.")

    result = await run_in_threadpool(face_service.detect_face_action, img_bgr, identify=identify)
    return result

@router.post("/detect_with_identity", summary="Alias phát hiện khuôn mặt & nhận diện danh tính realtime")
async def detect_face_with_identity(
    image: UploadFile = File(..., description="Ảnh frame từ camera")
):
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh.")

    result = await run_in_threadpool(face_service.detect_face_action, img_bgr, identify=True)
    return result

# ====================================================================
# WEBSOCKET REALTIME STREAMING FOR LIVE CAMERA ENROLLMENT & TRACKING
# ====================================================================
def _ws_is_authorized(websocket: WebSocket) -> bool:
    if not getattr(settings, "REQUIRE_HMAC_AUTH", True):
        return True
    client_ip = websocket.client.host if websocket.client else None
    if client_ip and not is_allowed_internal_ip(client_ip):
        return False

    headers = websocket.headers
    ts_header = headers.get("x-internal-timestamp")
    sig_header = headers.get("x-internal-signature")
    req_id_header = headers.get("x-internal-request-id")
    if not ts_header or not sig_header or not req_id_header or len(req_id_header) > 128:
        return False
    try:
        req_time = int(ts_header)
        if abs(int(time.time()) - req_time) > MAX_TIMESTAMP_SKEW_SECONDS:
            return False
    except ValueError:
        return False

    expected_sig = compute_hmac_signature(
        secret=settings.INTERNAL_AI_SECRET,
        method="GET",
        path=websocket.url.path,
        timestamp_str=ts_header,
        query=websocket.url.query or "",
        request_id=req_id_header,
    )
    if not hmac.compare_digest(expected_sig.lower(), sig_header.lower()):
        return False
    return replay_nonce_cache.check_and_record(req_id_header)


@router.websocket("/ws/face-stream")
async def websocket_face_stream(websocket: WebSocket):
    """
    WebSocket endpoint phục vụ theo dõi thời gian thực và tự động chụp 5 góc khuôn mặt:
    - Nhận frame liên tục từ webcam trình duyệt (base64)
    - Trả về Bounding Box, Landmarks, Tư thế hiện tại (STRAIGHT, TURN_LEFT, TURN_RIGHT, LOOK_UP, LOOK_DOWN)
    - Trả về kết quả khớp góc mục tiêu (target_angle) để UI tự động lưu ảnh khi đạt chuẩn
    """
    if not _ws_is_authorized(websocket):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        while True:
            data = await websocket.receive_json()
            frame_base64 = data.get("frame")
            target_angle = data.get("target_angle") # straight, left, right, up, down

            if not frame_base64:
                await websocket.send_json({"error": "Missing frame data"})
                continue

            img_bgr = decode_base64_image(frame_base64)
            if img_bgr is None:
                await websocket.send_json({"face_detected": False, "error": "Invalid frame"})
                continue

            action_res = face_service.detect_face_action(img_bgr, identify=False)

            # Check if current pose matches target angle
            target_matched = False
            pose_str = action_res.get("pose", {}).get("pose", "NONE") if action_res.get("face_detected") else "NONE"
            
            angle_map = {
                "straight": "STRAIGHT",
                "left": "TURN_LEFT",
                "right": "TURN_RIGHT",
                "up": "LOOK_UP",
                "down": "LOOK_DOWN"
            }

            if target_angle and angle_map.get(target_angle.lower()) == pose_str:
                # Also check quality
                quality = action_res.get("quality", {})
                if quality.get("valid", True):
                    target_matched = True

            action_res["target_angle"] = target_angle
            action_res["target_matched"] = target_matched

            await websocket.send_json(action_res)
    except WebSocketDisconnect:
        pass
    except Exception as e:
        print(f"[WS face-stream error] {e}")
        try:
            await websocket.send_json({"error": "INTERNAL_PROCESSING_ERROR"})
        except Exception:
            pass

@router.get("/faces/list", response_model=List[EmployeeFaceProfile], summary="Danh sách nhân viên đã lưu khuôn mặt")
async def list_registered_faces():
    return await run_in_threadpool(face_service.storage.list_faces)

@router.delete("/faces/clear-all", summary="Xoá toàn bộ cache và dữ liệu khuôn mặt")
async def clear_all_faces(delete_images: bool = Query(True, description="Xoá toàn bộ ảnh đã lưu trong thư mục")):
    deleted_count = await run_in_threadpool(face_service.storage.clear_all, delete_images=delete_images)
    return {
        "success": True,
        "message": f"Đã xoá thành công toàn bộ {deleted_count} hồ sơ khuôn mặt và dọn sạch cache!",
        "deleted_count": deleted_count
    }

@router.delete("/faces/{employee_id}", summary="Xoá khuôn mặt nhân viên")
async def delete_face(employee_id: str):
    clean_emp_id = _validate_employee_id(employee_id)
    success = await run_in_threadpool(face_service.storage.delete_face, clean_emp_id)
    if not success:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy nhân viên ID '{clean_emp_id}'.")
    return {"success": True, "message": f"Đã xoá thành công dữ liệu khuôn mặt cho {clean_emp_id}"}


# ====================================================================
# EXAM PROCTORING SUITE — CORE FACE AI & REALTIME MONITORING
# ====================================================================

def _parse_str_list(raw: Optional[str]) -> Optional[List[str]]:
    if not raw or not str(raw).strip():
        return None
    text = str(raw).strip()
    try:
        parsed = json.loads(text)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except Exception:
        pass
    return [s.strip() for s in text.split(",") if s.strip()]

def _parse_float_list(raw: Optional[str]) -> Optional[List[float]]:
    if not raw or not str(raw).strip():
        return None
    try:
        parsed = json.loads(str(raw).strip())
        if not isinstance(parsed, list) or len(parsed) not in (128, 512):
            return None
        vals = [float(x) for x in parsed]
        if not all(math.isfinite(v) for v in vals):
            return None
        norm = float(np.linalg.norm(np.array(vals, dtype=np.float32)))
        if not math.isfinite(norm) or norm < 1e-6:
            return None
        return vals
    except Exception:
        return None

@router.post("/proctor/inspect-frame", summary="Phân tích 1 frame giám sát thi (Pose, số mặt, gian lận)")
async def inspect_proctor_frame(
    image: UploadFile = File(..., description="Ảnh frame từ camera thí sinh"),
    student_id: Optional[str] = Form(None, description="Mã thí sinh dự kiến để xác thực danh tính"),
    candidate_ids: Optional[str] = Form(None, description="Danh sách ID dự phòng của thí sinh (JSON hoặc CSV)"),
    staff_ids: Optional[str] = Form(None, description="Danh sách ID Giám thị phòng thi cho Staff Whitelist"),
    deployment_mode: str = Form("LAB_PC", description="LAB_PC, BYOD_LAPTOP, ONLINE_EXAM, ONLINE_QUIZ"),
    enable_liveness: bool = Form(True, description="Bật kiểm tra Liveness"),
    liveness_mode: Optional[str] = Form(None, description="Chế độ Liveness: ONNX_MINIFASNET, OPENCV_MULTICUE, OFF"),
    enable_pose: bool = Form(True, description="Bật 3D Head Pose Tracking"),
    enable_face_verify: bool = Form(True, description="Bật đối chiếu 1:1 liên tục"),
    enable_occlusion: bool = Form(True, description="Bật phát hiện che mặt / vật lạ trên mặt"),
    enable_eye_gaze: bool = Form(True, description="Bật quan sát ánh nhìn / con ngươi"),
    config_json: Optional[str] = Form(None, description="JSON override thông số ngưỡng do Admin cấu hình"),
    anchor_embedding: Optional[str] = Form(None, description="JSON vector 512-D neo phiên (Force Check-in)"),
):
    """
    Phân tích frame camera phòng thi:
    - Kiểm tra số mặt (0: rời vị trí, >1: lọc nền + whitelist giám thị)
    - Kiểm tra tư thế 3D solvePnP (HEAD_POSE_PHONE, SUSPICIOUS_SIDE, LOOK_AWAY)
    - Kiểm tra che mặt / vật lạ, liveness liên tục & ánh nhìn con ngươi
    - Đối chiếu 1:1 thí sinh hoặc Session Anchor (tránh nhầm khẩu trang là thi hộ)
    """
    contents = await _read_upload_bounded(image)
    img_bgr = decode_image_file(contents)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Không thể đọc định dạng ảnh.")

    config_overrides = None
    if config_json:
        try:
            parsed_cfg = json.loads(config_json)
            if isinstance(parsed_cfg, dict):
                _sanitize_runtime_config(parsed_cfg)
                config_overrides = parsed_cfg
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(status_code=400, detail="config_json không đúng định dạng JSON.")

    safe_liveness_mode = None
    if liveness_mode:
        lm = liveness_mode.strip().upper()
        if lm not in _ALLOWED_LIVENESS_MODES:
            raise HTTPException(status_code=422, detail=f"liveness_mode '{lm}' không hợp lệ.")
        if os.getenv("NODE_ENV", "").strip().lower() == "production" and lm == "OFF":
            lm = "OPENCV_MULTICUE"
        safe_liveness_mode = lm

    return await run_in_threadpool(
        face_service.analyze_proctor_frame,
        img_bgr,
        expected_student_id=student_id.strip() if student_id else None,
        staff_ids=_parse_str_list(staff_ids),
        deployment_mode=deployment_mode,
        enable_liveness=enable_liveness,
        liveness_mode=safe_liveness_mode,
        enable_pose=enable_pose,
        enable_face_verify=enable_face_verify,
        enable_occlusion=enable_occlusion,
        enable_eye_gaze=enable_eye_gaze,
        config_overrides=config_overrides,
        anchor_embedding=_parse_float_list(anchor_embedding),
        candidate_ids=_parse_str_list(candidate_ids),
    )


@router.post("/proctor/runtime-config", summary="Cập nhật ngưỡng AI trong bộ nhớ theo cấu hình Admin")
async def update_runtime_config(payload: dict):
    validated = _sanitize_runtime_config(payload)
    for attr, val in validated.items():
        setattr(settings, attr, val)
    return {"success": True, "applied": validated}


@router.post("/proctor/analyze-batch", response_model=ProctorBatchAnalyzeResponse, summary="Phân tích hàng loạt frames từ nhiều thí sinh (Batch)")
async def analyze_proctor_batch(request: ProctorBatchAnalyzeRequest):
    """
    Phân tích batch nhiều frame từ các bàn thi khác nhau trong một lượt gọi API:
    - Giảm chi phí kết nối mạng HTTP overhead
    - Xử lý tuần tự/song song các frame
    """
    start_time = time.time()
    results = []

    for item in request.frames:
        img_bgr = decode_base64_image(item.image_base64)
        if img_bgr is None:
            results.append(ProctorBatchItemResult(
                frame_id=item.frame_id,
                student_id=item.student_id,
                result=FaceActionDetectionResult(face_detected=False, num_faces=0),
                violations=["INVALID_FRAME"],
                severity="NONE",
                suggested_penalty=0
            ))
            continue

        analysis = await run_in_threadpool(
            face_service.analyze_proctor_frame,
            img_bgr,
            expected_student_id=item.expected_student_id,
        )
        raw_result = analysis.get("result", {})

        action_model = FaceActionDetectionResult(
            face_detected=raw_result.get("face_detected", False),
            num_faces=raw_result.get("num_faces", 0),
            bbox=raw_result.get("bbox"),
            landmarks=raw_result.get("landmarks"),
            pose=raw_result.get("pose"),
            quality=raw_result.get("quality"),
            liveness_score=raw_result.get("liveness_score", 1.0),
            occlusion=raw_result.get("occlusion"),
            identity=raw_result.get("identity"),
            all_poses=raw_result.get("all_poses")
        )

        results.append(ProctorBatchItemResult(
            frame_id=item.frame_id,
            student_id=item.student_id,
            result=action_model,
            violations=analysis.get("violations", []),
            severity=analysis.get("severity", "NONE"),
            suggested_penalty=analysis.get("suggested_penalty", 0)
        ))

    execution_time_ms = round((time.time() - start_time) * 1000, 2)

    return ProctorBatchAnalyzeResponse(
        success=True,
        results=results,
        total_processed=len(results),
        execution_time_ms=execution_time_ms
    )


@router.post("/proctor/anti-cheat-event", response_model=AntiCheatEventResponse, summary="Đánh giá sự kiện chống gian lận trình duyệt")
async def evaluate_anti_cheat_event(event: AntiCheatEventRequest):
    """
    Đánh giá mức độ nghiêm trọng và điểm phạt cho các sự kiện chống gian lận:
    - TAB_SWITCH: Chuyển tab / đổi cửa sổ
    - COPY_PASTE: Copy/paste nội dung câu hỏi/đáp án
    - RIGHT_CLICK: Chuột phải tra cứu
    - DEVTOOLS_OPEN: Mở F12 / công cụ kiểm duyệt
    - FULLSCREEN_EXIT: Thoát chế độ toàn màn hình
    """
    event_type = event.event_type.upper()
    severity_map = {
        "DEVTOOLS_OPEN": ("CRITICAL", 30, "Thí sinh cố tình mở Developer Tools để can thiệp bài thi!"),
        "TAB_SWITCH": ("MEDIUM", 10, "Thí sinh chuyển tab hoặc rời cửa sổ bài thi."),
        "COPY_PASTE": ("MEDIUM", 10, "Thí sinh thực hiện thao tác sao chép / dán nội dung."),
        "FULLSCREEN_EXIT": ("MEDIUM", 10, "Thí sinh thoát khỏi chế độ thi toàn màn hình."),
        "RIGHT_CLICK": ("LOW", 5, "Thí sinh click chuột phải trong giao diện thi.")
    }

    severity, penalty, msg = severity_map.get(
        event_type,
        ("LOW", 5, f"Ghi nhận hành vi bất thường: {event_type}")
    )

    return AntiCheatEventResponse(
        success=True,
        event_type=event_type,
        severity=severity,
        suggested_penalty=penalty,
        message=msg
    )


@router.websocket("/ws/proctor-stream")
async def websocket_proctor_stream(websocket: WebSocket):
    """
    WebSocket endpoint phục vụ giám sát nhiều thí sinh thời gian thực trong phòng thi:
    - Nhận { student_id, session_id, frame }
    - Phân tích và phát hiện tức thì gian lận (0 mặt, nhiều mặt, cúi nhìn điện thoại, quay đầu)
    - Trả về cảnh báo ngay lập tức để Giám thị xử lý
    """
    if not _ws_is_authorized(websocket):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        while True:
            data = await websocket.receive_json()
            frame_base64 = data.get("frame")
            student_id = data.get("student_id")
            session_id = data.get("session_id")

            if not frame_base64:
                await websocket.send_json({"error": "Missing frame data"})
                continue

            img_bgr = decode_base64_image(frame_base64)
            if img_bgr is None:
                await websocket.send_json({
                    "student_id": student_id,
                    "session_id": session_id,
                    "face_detected": False,
                    "violations": ["INVALID_FRAME"],
                    "severity": "NONE"
                })
                continue

            analysis = face_service.analyze_proctor_frame(img_bgr, expected_student_id=student_id)
            analysis["student_id"] = student_id
            analysis["session_id"] = session_id
            analysis["timestamp"] = time.time()

            await websocket.send_json(analysis)
    except WebSocketDisconnect:
        pass
    except Exception as e:
        print(f"[WS proctor-stream error] {e}")
        try:
            await websocket.send_json({"error": "INTERNAL_PROCESSING_ERROR"})
        except Exception:
            pass

