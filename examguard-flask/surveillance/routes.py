# ==============================================================================
# EXAMGUARD AI - SURVEILLANCE FLASK BLUEPRINT ROUTES
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import os
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "16777216")
import base64
import time

import cv2
import numpy as np
from flask import Blueprint, Response, jsonify, request

from .auth_helper import verify_flask_request
from .cctv_worker import CCTVStreamManager
from .config import SurveillanceConfig
from .event_dispatcher import EventDispatcher
from .immobility_analyzer import ImmobilityAnalyzer
from .posture_classifier import PostureClassifier
from .rate_limiter import ClientRateLimiter

MAX_FRAME_BYTES = 5 * 1024 * 1024

surveillance_bp = Blueprint("surveillance", __name__, url_prefix="/api/surveillance")


@surveillance_bp.before_request
def _verify_internal_key():
    """Khóa toàn bộ API nội bộ Flask Surveillance bằng HMAC-SHA256."""
    return verify_flask_request()

# Singleton Core Services
rate_limiter = ClientRateLimiter(min_interval_sec=SurveillanceConfig.CLIENT_MIN_REQUEST_INTERVAL_SEC)
posture_classifier = PostureClassifier()
immobility_analyzer = ImmobilityAnalyzer()
event_dispatcher = EventDispatcher()
cctv_manager = CCTVStreamManager(
    classifier=posture_classifier,
    immobility=immobility_analyzer,
    dispatcher=event_dispatcher,
)


def _decode_image_from_request(req) -> np.ndarray:
    """Giải mã hình ảnh từ multipart file upload hoặc Base64 JSON có giới hạn kích thước."""
    try:
        if "frame" in req.files:
            file_storage = req.files["frame"]
            file_bytes = file_storage.read(MAX_FRAME_BYTES + 1)
            if not file_bytes or len(file_bytes) > MAX_FRAME_BYTES:
                return None
            nparr = np.frombuffer(file_bytes, np.uint8)
            return cv2.imdecode(nparr, cv2.IMREAD_COLOR)

        data = req.get_json(silent=True)
        if data and isinstance(data.get("frameBase64"), str):
            base64_str = data["frameBase64"]
            if len(base64_str) > 7 * 1024 * 1024:
                return None
            if "," in base64_str:
                base64_str = base64_str.split(",", 1)[1]
            img_bytes = base64.b64decode(base64_str)
            if not img_bytes or len(img_bytes) > MAX_FRAME_BYTES:
                return None
            nparr = np.frombuffer(img_bytes, np.uint8)
            return cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    except Exception:
        return None

    return None


# ------------------------------------------------------------------------------
# 1. CANDIDATE WEBCAM INSPECTION (MÁY THÍ SINH - CHỐNG NGHẼN & RATE LIMITING)
# ------------------------------------------------------------------------------
@surveillance_bp.route("/candidate/inspect-frame", methods=["POST"])
def inspect_candidate_frame():
    """
    Endpoint nhận frame từ máy thí sinh (ReactJS TakeExam / Node.js).
    Tích hợp Token Bucket Rate Limiting + YOLO11 ONNX Behavior & Object Detection.
    """
    json_body = request.get_json(silent=True) or {}
    student_id = request.form.get("sessionStudentId") or json_body.get("sessionStudentId")
    if not student_id:
        student_id = "anonymous_candidate"

    allowed, elapsed, cached_result = rate_limiter.check_and_update(student_id)
    if not allowed and cached_result is not None:
        return jsonify(
            {
                "success": True,
                "rate_limited": True,
                "cached": True,
                "elapsed_since_last_req_sec": round(elapsed, 2),
                **cached_result,
            }
        )

    frame = _decode_image_from_request(request)
    if frame is None:
        return jsonify(
            {
                "success": False,
                "message": "Không tìm thấy dữ liệu ảnh (Cần gửi multipart 'frame' hoặc 'frameBase64').",
            }
        ), 400

    analysis = posture_classifier.analyze_frame(frame, is_cctv=False)
    posture_state = analysis.get("posture_state", "NORMAL_SITTING")
    phone_detected = bool(analysis.get("phone_detected", False))
    book_detected = bool(analysis.get("book_detected", False))
    hand_near_face = bool(analysis.get("hand_near_face", False))

    immobility_res = immobility_analyzer.update_and_check(student_id, frame)
    is_immobile = immobility_res.get("is_immobile", False)

    metadata = {
        "student_id": student_id,
        "people_count": analysis.get("people_count", 0),
        "detected_objects": [o.get("label") for o in analysis.get("detected_objects", [])],
        "angles": analysis.get("angles", {}),
        "hand_near_face": hand_near_face,
        "confidence": analysis.get("confidence", 0.0),
        "motion_energy": immobility_res.get("motion_energy", 0.0),
        "immobile_duration": immobility_res.get("immobile_duration_sec", 0.0),
        "engine": analysis.get("engine", "UNKNOWN"),
    }

    skip_webhook_raw = (
        request.form.get("skip_webhook")
        or (request.get_json(silent=True) or {}).get("skip_webhook")
        or request.args.get("skip_webhook")
        or ""
    )
    skip_webhook = str(skip_webhook_raw).strip().lower() in ("1", "true", "yes")

    detected_event = "NORMAL"
    penalty = 0
    if not skip_webhook:
        violation_event = event_dispatcher.filter_and_enqueue(
            entity_id=student_id,
            current_state=posture_state,
            is_immobile=is_immobile,
            metadata=metadata,
            is_cctv=False,
        )

        if phone_detected:
            obj_ev = event_dispatcher.dispatch_direct_event(
                entity_id=student_id,
                event_type="PHONE_DETECTED",
                metadata=metadata,
                is_cctv=False,
                cooldown_sec=15.0,
            )
            if obj_ev and not violation_event:
                violation_event = obj_ev
        elif book_detected:
            obj_ev = event_dispatcher.dispatch_direct_event(
                entity_id=student_id,
                event_type="BOOK_DETECTED",
                metadata=metadata,
                is_cctv=False,
                cooldown_sec=20.0,
            )
            if obj_ev and not violation_event:
                violation_event = obj_ev

        if violation_event:
            detected_event = violation_event.get("event_type", "NORMAL")
            penalty = violation_event.get("penalty", 0)
    else:
        # Synchronous mode called from Node.js inspectCameraFrame -> avoid duplicate async webhook!
        if phone_detected:
            detected_event = "PHONE_DETECTED"
            penalty = 20
        elif book_detected:
            detected_event = "BOOK_DETECTED"
            penalty = 10
        elif is_immobile:
            detected_event = "PROLONGED_IMMOBILITY"
            penalty = 15

    response_data = {
        "posture_state": posture_state,
        "is_absent": analysis.get("is_absent", False),
        "people_count": analysis.get("people_count", 0),
        "phone_detected": phone_detected,
        "book_detected": book_detected,
        "hand_near_face": hand_near_face,
        "detected_objects": analysis.get("detected_objects", []),
        "is_immobile": is_immobile,
        "immobile_duration_sec": immobility_res.get("immobile_duration_sec", 0.0),
        "motion_energy": immobility_res.get("motion_energy", 0.0),
        "confidence": analysis.get("confidence", 0.0),
        "angles": analysis.get("angles", {}),
        "detected_event": detected_event,
        "penalty": penalty,
        "inference_ms": analysis.get("inference_ms", 0.0),
        "engine": analysis.get("engine", "UNKNOWN"),
    }

    rate_limiter.store_cache(student_id, response_data)

    return jsonify({"success": True, "rate_limited": False, **response_data})


# ------------------------------------------------------------------------------
# 2. ROOM MULTI-CAMERA CCTV MANAGEMENT & MJPEG LIVE STREAMING
# ------------------------------------------------------------------------------
@surveillance_bp.route("/cctv/register", methods=["POST"])
def register_cctv():
    """Đăng ký và kích hoạt 1 luồng Camera (RTSP / HTTP / USB / Video) thuộc phòng thi."""
    data = request.get_json(silent=True) or request.form or {}
    room_id = data.get("roomId") or data.get("room_id")
    stream_url = data.get("streamUrl") or data.get("stream_url")
    camera_id = data.get("cameraId") or data.get("camera_id") or (f"cam_{room_id}" if room_id else None)
    camera_name = data.get("cameraName") or data.get("camera_name") or camera_id
    position = data.get("position") or "CENTER_CEILING"
    target_fps = float(data.get("targetFps", SurveillanceConfig.CCTV_TARGET_FPS))
    seat_rois = data.get("seatRois") or data.get("seat_rois") or []

    if not room_id or not stream_url:
        return jsonify({"success": False, "message": "Yêu cầu cung cấp roomId và streamUrl."}), 400

    try:
        status = cctv_manager.register_camera(
            camera_id=str(camera_id),
            room_id=str(room_id),
            stream_url=str(stream_url),
            camera_name=str(camera_name),
            position=str(position),
            target_fps=target_fps,
            seat_rois=seat_rois if isinstance(seat_rois, list) else [],
        )
    except ValueError as ve:
        return jsonify({"success": False, "message": str(ve)}), 400
    return jsonify(
        {
            "success": True,
            "message": f"Đã kích hoạt camera {camera_name} cho phòng {room_id}.",
            "camera": status,
        }
    )


@surveillance_bp.route("/cctv/stop", methods=["POST"])
def stop_cctv():
    """Dừng giám sát một camera theo cameraId (hoặc tương thích roomId)."""
    data = request.get_json(silent=True) or request.form or {}
    camera_id = data.get("cameraId") or data.get("camera_id")
    room_id = data.get("roomId") or data.get("room_id")

    if camera_id:
        stopped = cctv_manager.stop_camera(str(camera_id))
        return jsonify(
            {
                "success": stopped,
                "message": f"Đã dừng camera {camera_id}." if stopped else f"Không tìm thấy camera {camera_id}.",
            }
        )

    if room_id:
        count = cctv_manager.stop_room_cameras(str(room_id))
        return jsonify(
            {
                "success": count > 0,
                "stopped_count": count,
                "message": f"Đã dừng {count} camera phòng {room_id}.",
            }
        )

    return jsonify({"success": False, "message": "Yêu cầu cung cấp cameraId hoặc roomId."}), 400


@surveillance_bp.route("/cctv/stop-room", methods=["POST"])
def stop_room_cctv():
    """Dừng toàn bộ camera thuộc một phòng thi."""
    data = request.get_json(silent=True) or request.form or {}
    room_id = data.get("roomId") or data.get("room_id")
    if not room_id:
        return jsonify({"success": False, "message": "Yêu cầu cung cấp roomId."}), 400
    count = cctv_manager.stop_room_cameras(str(room_id))
    return jsonify({"success": True, "stopped_count": count, "message": f"Đã dừng {count} camera phòng {room_id}."})


@surveillance_bp.route("/cctv/update-rois", methods=["POST"])
def update_cctv_rois():
    """Cập nhật vùng Polygon bàn thi (ROI) nóng cho camera đang chạy."""
    data = request.get_json(silent=True) or {}
    camera_id = data.get("cameraId") or data.get("camera_id")
    seat_rois = data.get("seatRois") or data.get("seat_rois") or []
    if not camera_id:
        return jsonify({"success": False, "message": "Thiếu cameraId."}), 400
    updated = cctv_manager.update_camera_rois(str(camera_id), seat_rois)
    return jsonify({"success": updated, "message": "Đã cập nhật ROI." if updated else "Camera chưa chạy."})


@surveillance_bp.route("/cctv/test-connection", methods=["POST"])
def test_cctv_connection():
    """Kiểm tra kết nối camera thật (RTSP/HTTP/USB/Video) và trả về ảnh xem trước."""
    data = request.get_json(silent=True) or request.form or {}
    stream_url = data.get("streamUrl") or data.get("stream_url")
    if not stream_url:
        return jsonify({"success": False, "error": "Thiếu địa chỉ streamUrl."}), 400
    res = cctv_manager.test_stream_connection(str(stream_url), timeout_sec=6.0)
    return jsonify(res), (200 if res.get("success") else 400)


@surveillance_bp.route("/cctv/discover-onvif", methods=["GET"])
def discover_onvif():
    """Quét nhanh camera ONVIF trên mạng LAN nội bộ."""
    cameras = cctv_manager.discover_onvif_cameras(timeout_sec=2.5)
    return jsonify({"success": True, "count": len(cameras), "cameras": cameras})


@surveillance_bp.route("/cctv/streams", methods=["GET"])
def list_cctv_streams():
    """Xem danh sách các camera CCTV đang hoạt động (tùy chọn lọc theo roomId)."""
    room_id = request.args.get("roomId")
    cameras = cctv_manager.get_all_status(room_id=room_id)
    return jsonify({"success": True, "total_active_cameras": len(cameras), "streams": cameras})


@surveillance_bp.route("/cctv/snapshot/<camera_id>", methods=["GET"])
def get_cctv_snapshot(camera_id: str):
    """Lấy 1 ảnh JPEG mới nhất từ camera đang chạy."""
    overlay = request.args.get("overlay", "1") != "0"
    cam = cctv_manager.get_camera(camera_id)
    if not cam:
        return jsonify({"success": False, "message": "Camera không đang chạy."}), 404
    jpeg = cam.get_latest_jpeg(overlay=overlay)
    if not jpeg:
        return jsonify({"success": False, "message": "Camera chưa có khung hình."}), 503
    return Response(jpeg, mimetype="image/jpeg")


@surveillance_bp.route("/cctv/stream/<camera_id>", methods=["GET"])
def stream_cctv_mjpeg(camera_id: str):
    """Phát luồng MJPEG trực tiếp kèm lớp phủ AI Skeleton + ROI."""
    overlay = request.args.get("overlay", "1") != "0"
    cam = cctv_manager.get_camera(camera_id)
    if not cam:
        return jsonify({"success": False, "message": "Camera không đang chạy."}), 404

    def generate():
        last_sent = b""
        while cam.is_running:
            jpeg = cam.get_latest_jpeg(overlay=overlay)
            if jpeg and jpeg != last_sent:
                last_sent = jpeg
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n" + jpeg + b"\r\n"
                )
            preview_fps = max(1.0, min(25.0, float(SurveillanceConfig.CCTV_PREVIEW_FPS)))
            time.sleep(1.0 / preview_fps)

    return Response(generate(), mimetype="multipart/x-mixed-replace; boundary=frame")


# ------------------------------------------------------------------------------
# 3. METRICS & ENGINE STATUS
# ------------------------------------------------------------------------------
@surveillance_bp.route("/metrics", methods=["GET"])
def get_surveillance_metrics():
    """Lấy thông số hiệu năng hệ thống phân tích hành vi ONNX CPU và luồng CCTV."""
    rate_stats = rate_limiter.get_stats()
    cctv_stats = cctv_manager.get_all_status()
    onnx = posture_classifier.onnx_engine
    total_people = sum(int(c.get("people_count", 0)) for c in cctv_stats)
    return jsonify(
        {
            "success": True,
            "engine": posture_classifier.engine_type,
            "onnx_models_loaded": onnx.pose_ready,
            "pose_ready": onnx.pose_ready,
            "detect_ready": onnx.detect_ready,
            "cpu_threads": SurveillanceConfig.ONNX_INTRA_OP_THREADS,
            "client_rate_limiter": rate_stats,
            "active_cctv_streams": len(cctv_stats),
            "total_people_detected": total_people,
            "cctv_details": cctv_stats,
            "config": {
                "max_workers": SurveillanceConfig.MAX_WORKER_THREADS,
                "client_min_interval_sec": SurveillanceConfig.CLIENT_MIN_REQUEST_INTERVAL_SEC,
                "cctv_target_fps": SurveillanceConfig.CCTV_TARGET_FPS,
                "cctv_preview_fps": SurveillanceConfig.CCTV_PREVIEW_FPS,
                "debounce_absent_sec": SurveillanceConfig.DEBOUNCE_ABSENT_SEC,
                "immobility_threshold_sec": SurveillanceConfig.IMMOBILITY_TIME_THRESHOLD_SEC,
            },
        }
    )


@surveillance_bp.route("/runtime-config", methods=["POST"])
def update_surveillance_runtime_config():
    """Cập nhật nóng thời gian duy trì tư thế, bất động & FPS Camera theo cấu hình Admin."""
    data = request.get_json(silent=True) or {}
    applied = {}

    if data.get("immobilityTimeoutSec") is not None:
        val = max(15.0, min(300.0, float(data["immobilityTimeoutSec"])))
        SurveillanceConfig.IMMOBILITY_TIME_THRESHOLD_SEC = val
        applied["IMMOBILITY_TIME_THRESHOLD_SEC"] = val

    if data.get("cctvPostureConfirmSec") is not None:
        base = max(1.0, min(15.0, float(data["cctvPostureConfirmSec"])))
        SurveillanceConfig.DEBOUNCE_ABSENT_SEC = base
        SurveillanceConfig.DEBOUNCE_STANDING_SEC = base
        SurveillanceConfig.DEBOUNCE_TURN_SIDE_SEC = round(base + 0.5, 1)
        SurveillanceConfig.DEBOUNCE_COLLAPSE_SEC = round(base + 1.0, 1)
        SurveillanceConfig.DEBOUNCE_CROWDING_SEC = round(base + 1.0, 1)
        applied["DEBOUNCE_BASE_SEC"] = base

    if data.get("cctvAiTargetFps") is not None:
        fps_val = max(0.5, min(10.0, float(data["cctvAiTargetFps"])))
        SurveillanceConfig.CCTV_TARGET_FPS = fps_val
        SurveillanceConfig.CCTV_SAMPLE_INTERVAL_SEC = 1.0 / fps_val
        updated_cams = cctv_manager.update_all_target_fps(fps_val)
        applied["CCTV_TARGET_FPS"] = fps_val
        applied["UPDATED_ACTIVE_CAMERAS"] = updated_cams

    if data.get("cctvPreviewFps") is not None:
        prev_fps = max(5.0, min(25.0, float(data["cctvPreviewFps"])))
        SurveillanceConfig.CCTV_PREVIEW_FPS = prev_fps
        applied["CCTV_PREVIEW_FPS"] = prev_fps

    return jsonify({"success": True, "applied": applied})
