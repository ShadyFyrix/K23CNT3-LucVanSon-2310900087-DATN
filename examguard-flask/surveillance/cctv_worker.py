# ==============================================================================
# EXAMGUARD AI - MULTI-CAMERA CCTV STREAM MANAGER & ONNX BEHAVIOR WORKER POOL
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import base64
import ipaddress
import os
import re
import socket
import sys
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

os.environ.setdefault("OPENCV_FFMPEG_CAPTURE_OPTIONS", "rtsp_transport;tcp|stimeout;5000000")
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "16777216")

import cv2
import numpy as np

from .behavior_analyzer import RoomBehaviorAnalyzer
from .config import SurveillanceConfig
from .event_dispatcher import EventDispatcher
from .immobility_analyzer import ImmobilityAnalyzer
from .multi_person_tracker import MultiPersonTracker
from .posture_classifier import PostureClassifier

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def _parse_stream_source(stream_url: str) -> Tuple[Any, str]:
    """
    Chuẩn hóa nguồn camera đầu vào:
    - 'usb://0' hoặc '0' -> int(0), 'USB_WEBCAM'
    - 'rtsp://...' -> str, 'RTSP'
    - 'http://...' / 'https://...' -> str, 'HTTP_IPCAM'
    - File video local -> str, 'VIDEO_FILE'
    """
    raw = str(stream_url or "").strip()
    if raw.lower().startswith("usb://"):
        idx_str = raw[6:].strip() or "0"
        return (int(idx_str) if idx_str.isdigit() else 0), "USB_WEBCAM"
    if raw.isdigit():
        return int(raw), "USB_WEBCAM"
    lower = raw.lower()
    if lower.startswith("rtsp://") or lower.startswith("rtsps://"):
        return raw, "RTSP"
    if lower.startswith("http://") or lower.startswith("https://"):
        return raw, "HTTP_IPCAM"
    return raw, "VIDEO_FILE"


_BLOCKED_INTERNAL_HOSTS = {
    "localhost",
    "127.0.0.1",
    "::1",
    "0.0.0.0",
    "examguard-core",
    "examguard-ai",
    "examguard-flask",
    "mongo",
    "mysql",
    "metadata.google.internal",
}
_TEST_PROBE_SEMAPHORE = threading.BoundedSemaphore(2)


def _mask_stream_url(url: str) -> str:
    if not url or not isinstance(url, str):
        return str(url or "")
    return re.sub(r"(?i)^((?:rtsps?|https?)://)([^:@/\s]+):([^@/\s]+)@", r"\1***:***@", url)


def _is_obfuscated_ip_host(host: str) -> bool:
    """Phát hiện địa chỉ IP viết dạng số nguyên thập phân (2130706433), hex (0x7f000001), bát phân (0177.0.0.1) hoặc rút gọn (127.1)."""
    h = str(host or "").strip().strip("[]").lower()
    if not h:
        return True
    if ":" in h:
        try:
            ipaddress.IPv6Address(h.split("%", 1)[0])
            return False
        except ValueError:
            return True

    labels = h.split(".")
    if h.isdigit() or h.startswith("0x") or all(re.match(r"^(?:0x[0-9a-f]+|\d+)$", lbl) for lbl in labels):
        if len(labels) != 4:
            return True
        for lbl in labels:
            if not re.match(r"^(?:0|[1-9]\d{0,2})$", lbl):
                return True
            if int(lbl) > 255:
                return True
        return False

    try:
        packed = socket.inet_aton(h)
        if str(ipaddress.IPv4Address(packed)) != h:
            return True
    except OSError:
        pass
    return False


def _assert_safe_cctv_ip(ip_str: str) -> None:
    clean_ip = str(ip_str or "").strip().strip("[]").split("%", 1)[0]
    ip_obj = ipaddress.ip_address(clean_ip)
    candidates = [ip_obj]
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        candidates.append(ip_obj.ipv4_mapped)
    for cand in candidates:
        if cand.is_loopback or cand.is_link_local or cand.is_unspecified or cand.is_multicast or cand.is_reserved:
            raise ValueError(f"Địa chỉ IP '{ip_str}' không được phép sử dụng cho luồng CCTV.")


def validate_stream_url(stream_url: str) -> Tuple[Any, str]:
    """
    Validates CCTV stream URL against SSRF, local file read, and unauthorized host webcam access.
    """
    source, source_type = _parse_stream_source(stream_url)
    allow_local = bool(SurveillanceConfig.ALLOW_LOCAL_CCTV_SOURCES)

    if source_type in ("VIDEO_FILE", "USB_WEBCAM"):
        if not allow_local:
            raise ValueError(
                f"Nguồn camera loại '{source_type}' bị vô hiệu hóa vì lý do bảo mật (chỉ chấp nhận RTSP/HTTP camera). "
                f"(Nếu đang demo cục bộ, hãy đặt ALLOW_LOCAL_CCTV_SOURCES=true trong examguard-flask/.env)"
            )
        if source_type == "VIDEO_FILE":
            if ".." in str(source) or str(source).startswith(("/etc", "/proc", "/var/run", "C:\\Windows")):
                raise ValueError("Đường dẫn tệp video cục bộ không hợp lệ.")
        return source, source_type

    parsed = urlparse(str(source))
    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("Địa chỉ streamUrl thiếu hostname hợp lệ.")

    if not allow_local:
        if host in _BLOCKED_INTERNAL_HOSTS or host.endswith((".localhost", ".internal", ".localdomain", ".invalid")):
            raise ValueError(
                f"Không được phép kết nối CCTV tới máy chủ nội bộ '{host}'. "
                f"(Nếu đang demo cục bộ với MediaMTX/localhost, hãy đặt ALLOW_LOCAL_CCTV_SOURCES=true trong examguard-flask/.env)"
            )
        if _is_obfuscated_ip_host(host):
            raise ValueError(f"Địa chỉ IP không chuẩn hoặc bị che giấu '{host}' không được phép sử dụng cho luồng CCTV.")

        # Nếu là IP literal hợp lệ (IPv4/IPv6), kiểm tra trực tiếp trước khi phân giải
        try:
            ipaddress.ip_address(host.split("%", 1)[0])
            _assert_safe_cctv_ip(host)
            return source, source_type
        except ValueError as ve:
            if "không được phép" in str(ve):
                raise

        try:
            infos = socket.getaddrinfo(host, parsed.port or 554, proto=socket.IPPROTO_TCP)
        except OSError:
            raise ValueError(f"Không thể phân giải hoặc xác minh an toàn địa chỉ máy chủ CCTV '{host}'.")

        if not infos:
            raise ValueError(f"Không thể phân giải hoặc xác minh an toàn địa chỉ máy chủ CCTV '{host}'.")
        for info in infos:
            _assert_safe_cctv_ip(info[4][0])

    return source, source_type


def _open_capture(stream_url: str) -> Tuple[Optional[cv2.VideoCapture], str]:
    """Mở kết nối OpenCV VideoCapture tối ưu cho từng loại nguồn camera thật."""
    source, source_type = validate_stream_url(stream_url)
    cap = None

    if source_type == "USB_WEBCAM":
        if os.name == "nt":
            cap = cv2.VideoCapture(source, cv2.CAP_DSHOW)
            if not cap.isOpened():
                cap.release()
                cap = cv2.VideoCapture(source)
        else:
            cap = cv2.VideoCapture(source)
    elif source_type == "RTSP":
        cap = cv2.VideoCapture(source, cv2.CAP_FFMPEG)
        if not cap.isOpened():
            cap.release()
            cap = cv2.VideoCapture(source)
    else:
        cap = cv2.VideoCapture(source)

    if cap is not None and cap.isOpened():
        try:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        except Exception:
            pass
    return cap, source_type


def _encode_jpeg(frame_bgr: np.ndarray, quality: int = 75, max_width: int = 960) -> Optional[bytes]:
    if frame_bgr is None or frame_bgr.size == 0:
        return None
    h, w = frame_bgr.shape[:2]
    img = frame_bgr
    if w > max_width:
        scale = max_width / float(w)
        img = cv2.resize(frame_bgr, (max_width, max(1, int(h * scale))), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    return buf.tobytes() if ok else None


class CCTVCameraWorker:
    """
    Worker độc lập phụ trách 1 Camera phòng thi (hỗ trợ nhiều camera trong 1 phòng):
    - Đọc luồng từ RTSP / HTTP IP Webcam / USB Webcam / Video mô phỏng
    - Phân tích đa người bằng ONNX CPU (YOLO11n-Pose + YOLO11n Object Detection) ở 2.5 - 3.0 FPS
    - Xuất luồng MJPEG preview mượt (~12 FPS) kèm lớp phủ Skeleton + BBox + ROI
    - Tự động kết nối lại khi mất mạng (Watchdog Auto-reconnect)
    """

    def __init__(
        self,
        camera_id: str,
        room_id: str,
        stream_url: str,
        classifier: PostureClassifier,
        immobility: ImmobilityAnalyzer,
        dispatcher: EventDispatcher,
        camera_name: str = "",
        position: str = "CENTER_CEILING",
        target_fps: float = SurveillanceConfig.CCTV_TARGET_FPS,
        seat_rois: Optional[List[Dict[str, Any]]] = None,
    ):
        self.camera_id = camera_id
        self.room_id = room_id
        self.camera_name = camera_name or camera_id
        self.position = position
        self.stream_url = stream_url
        self.classifier = classifier
        self.immobility = immobility
        self.dispatcher = dispatcher
        self.target_fps = max(0.5, float(target_fps or SurveillanceConfig.CCTV_TARGET_FPS))
        self.sample_interval = 1.0 / self.target_fps
        self.seat_rois: List[Dict[str, Any]] = seat_rois or []

        self.tracker = MultiPersonTracker(iou_threshold=0.25, max_missed_frames=10)
        self.behavior_analyzer = RoomBehaviorAnalyzer()

        self.is_running = False
        self.connection_status = "STOPPED"  # STOPPED | CONNECTING | LIVE | RECONNECTING
        self._stop_event = threading.Event()
        self._worker_thread: Optional[threading.Thread] = None
        self._frame_lock = threading.Lock()
        self._roi_lock = threading.Lock()

        # Frame buffers & live telemetry
        self._latest_raw_jpeg: Optional[bytes] = None
        self._latest_annotated_jpeg: Optional[bytes] = None
        self._latest_annotated_frame: Optional[np.ndarray] = None
        self._latest_analysis: Optional[Dict[str, Any]] = None

        self.total_frames_read = 0
        self.frames_analyzed = 0
        self.frames_dropped = 0
        self.last_analysis_time = 0.0
        self.last_inference_ms = 0.0
        self.actual_ai_fps = 0.0
        self.people_count = 0
        self.detected_objects_count = 0
        self.current_state = "NORMAL_SITTING"
        self.source_width = 0
        self.source_height = 0
        self.source_type = _parse_stream_source(stream_url)[1]
        self.last_error = ""
        self._cycle_idx = 0
        self._seen_occupied_seats = set()

    def update_seat_rois(self, seat_rois: Optional[List[Dict[str, Any]]]):
        with self._roi_lock:
            self.seat_rois = seat_rois or []
            self._seen_occupied_seats.clear()

    def update_target_fps(self, new_fps: float):
        clamped = max(0.5, min(10.0, float(new_fps)))
        self.target_fps = clamped
        self.sample_interval = 1.0 / clamped

    def get_seat_rois(self) -> List[Dict[str, Any]]:
        with self._roi_lock:
            return list(self.seat_rois)

    def start(self):
        if self.is_running:
            return
        self.is_running = True
        self.connection_status = "CONNECTING"
        self._stop_event.clear()
        self._worker_thread = threading.Thread(target=self._run_loop, daemon=True)
        self._worker_thread.start()
        print(f"[CCTV] Khởi chạy Camera {self.camera_id} (Phòng {self.room_id}) -> {self.stream_url}")

    def stop(self):
        self.is_running = False
        self.connection_status = "STOPPED"
        self._stop_event.set()
        if self._worker_thread and self._worker_thread.is_alive():
            self._worker_thread.join(timeout=2.5)
        print(f"[CCTV] Đã dừng Camera {self.camera_id} (Phòng {self.room_id})")

    def _encode_snapshot_base64(self) -> str:
        with self._frame_lock:
            frame = self._latest_annotated_frame
        if frame is None:
            return ""
        jpeg_bytes = _encode_jpeg(frame, quality=70, max_width=640)
        if not jpeg_bytes:
            return ""
        return base64.b64encode(jpeg_bytes).decode("ascii")

    def _run_loop(self):
        while not self._stop_event.is_set():
            cap = None
            try:
                self.connection_status = "CONNECTING"
                cap, source_type = _open_capture(self.stream_url)
                self.source_type = source_type

                if cap is None or not cap.isOpened():
                    self.connection_status = "RECONNECTING"
                    self.last_error = f"Không thể mở luồng: {self.stream_url}"
                    self._stop_event.wait(SurveillanceConfig.CCTV_RECONNECT_TIMEOUT_SEC)
                    continue

                self.last_error = ""
                self.connection_status = "LIVE"
                self.source_width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
                self.source_height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
                file_fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
                is_local_file = source_type == "VIDEO_FILE" and os.path.exists(self.stream_url)
                file_frame_delay = 1.0 / max(10.0, min(60.0, file_fps)) if is_local_file else 0.0

                last_sample_time = 0.0
                last_preview_time = 0.0

                while not self._stop_event.is_set() and cap.isOpened():
                    preview_interval = 1.0 / max(1.0, min(25.0, float(SurveillanceConfig.CCTV_PREVIEW_FPS)))
                    ret = cap.grab()
                    if not ret:
                        if is_local_file:
                            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                            time.sleep(0.03)
                            continue
                        self.connection_status = "RECONNECTING"
                        self.last_error = "Mất tín hiệu từ camera (Frame Grab Failed)"
                        break

                    self.total_frames_read += 1
                    now = time.time()
                    need_ai = (now - last_sample_time) >= self.sample_interval
                    need_preview = (now - last_preview_time) >= preview_interval

                    if need_ai or need_preview:
                        ret_retrieve, frame = cap.retrieve()
                        if not ret_retrieve or frame is None:
                            continue

                        if self.source_width == 0:
                            self.source_height, self.source_width = frame.shape[:2]

                        if need_ai:
                            dt_ai = now - last_sample_time if last_sample_time > 0 else self.sample_interval
                            last_sample_time = now
                            self.frames_analyzed += 1
                            self._cycle_idx += 1
                            self.actual_ai_fps = round(1.0 / max(0.05, dt_ai), 2)

                            self._run_ai_pipeline(frame)

                        if need_preview:
                            last_preview_time = now
                            self._update_preview_buffers(frame)
                    else:
                        self.frames_dropped += 1

                    if is_local_file and file_frame_delay > 0:
                        time.sleep(file_frame_delay)

            except Exception as e:
                self.connection_status = "RECONNECTING"
                self.last_error = str(e)
            finally:
                if cap is not None:
                    cap.release()

            if not self._stop_event.is_set():
                self._stop_event.wait(SurveillanceConfig.CCTV_RECONNECT_TIMEOUT_SEC)

    def _run_ai_pipeline(self, frame_bgr: np.ndarray):
        t0 = time.perf_counter()
        rois = self.get_seat_rois()

        # Resize working copy for consistent fast CPU inference
        h, w = frame_bgr.shape[:2]
        target_w, target_h = SurveillanceConfig.CCTV_FRAME_WIDTH, SurveillanceConfig.CCTV_FRAME_HEIGHT
        if w > target_w or h > target_h:
            scale = min(target_w / float(w), target_h / float(h))
            work_frame = cv2.resize(
                frame_bgr,
                (max(1, int(w * scale)), max(1, int(h * scale))),
                interpolation=cv2.INTER_AREA,
            )
        else:
            work_frame = frame_bgr

        onnx_engine = self.classifier.onnx_engine
        if onnx_engine.is_ready:
            # Chạy Pose mỗi chu kỳ; chạy Object Detection (điện thoại/sách) xen kẽ hoặc mỗi chu kỳ khi ít cam
            run_objects = True
            infer = onnx_engine.infer_frame(work_frame, run_objects=run_objects)
            tracked = self.tracker.update(infer["poses"])
            analysis = self.behavior_analyzer.analyze(
                frame_bgr=work_frame,
                tracked_persons=tracked,
                detected_objects=infer["objects"],
                seat_rois=rois,
                immobility_analyzer=self.immobility,
                camera_id=self.camera_id,
            )
            engine_label = onnx_engine.engine_name
        else:
            # Fallback khi chưa có ONNX model
            fb = self.classifier.analyze_frame(work_frame, is_cctv=True)
            imm = self.immobility.update_and_check(f"cctv_{self.camera_id}", work_frame)
            analysis = {
                "people_count": fb.get("people_count", 0),
                "dominant_state": fb.get("posture_state", "NORMAL_SITTING"),
                "is_absent": fb.get("is_absent", True),
                "persons": [
                    {
                        "track_id": 1,
                        "bbox": [0, 0, work_frame.shape[1], work_frame.shape[0]],
                        "keypoints": [],
                        "conf": fb.get("confidence", 0.5),
                        "seat_key": None,
                        "posture_state": fb.get("posture_state", "NORMAL_SITTING"),
                        "angles": fb.get("angles", {}),
                        "nearby_objects": [],
                        "is_immobile": imm.get("is_immobile", False),
                        "immobile_duration_sec": imm.get("immobile_duration_sec", 0.0),
                        "motion_energy": imm.get("motion_energy", 0.0),
                    }
                ]
                if not fb.get("is_absent", True)
                else [],
                "detected_objects": [],
                "phone_detected": False,
                "book_detected": False,
                "crowding_detected": False,
                "crowding_pairs": [],
            }
            engine_label = self.classifier.engine_type

        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        self.last_inference_ms = round(elapsed_ms, 2)
        self.last_analysis_time = time.time()
        self.people_count = analysis.get("people_count", 0)
        self.detected_objects_count = len(analysis.get("detected_objects", []))
        self.current_state = analysis.get("dominant_state", "NORMAL_SITTING")

        annotated = self.behavior_analyzer.draw_overlay(
            work_frame,
            analysis,
            seat_rois=rois,
            fps=self.actual_ai_fps,
            camera_label=self.camera_name,
            engine_name=engine_label,
        )
        with self._frame_lock:
            self._latest_analysis = analysis
            self._latest_annotated_frame = annotated

        # Phát tán sự kiện vi phạm qua Hysteresis Filter + Webhook
        detected_obj_labels = sorted({o["label"] for o in analysis.get("detected_objects", [])})
        current_occupied_seats = {}

        for p in analysis.get("persons", []):
            track_entity = f"cam_{self.camera_id}_p{p['track_id']}"
            seat_key = p.get("seat_key")
            if seat_key:
                current_occupied_seats[seat_key] = p.get("posture_state", "NORMAL_SITTING")
                self._seen_occupied_seats.add(seat_key)

            meta_base = {
                "room_id": self.room_id,
                "camera_id": self.camera_id,
                "camera_name": self.camera_name,
                "position": self.position,
                "track_id": p["track_id"],
                "seat_key": seat_key,
                "people_count": self.people_count,
                "detected_objects": detected_obj_labels,
                "angles": p.get("angles", {}),
                "confidence": p.get("confidence", 0.0),
                "motion_energy": p.get("motion_energy", 0.0),
                "immobile_duration": p.get("immobile_duration_sec", 0.0),
                "engine": engine_label,
                "inference_ms": self.last_inference_ms,
            }

            # Dùng entity_id theo track để debounce từng người, nhưng đánh dấu is_cctv=True + room_id trong metadata
            self.dispatcher.filter_and_enqueue(
                entity_id=track_entity,
                current_state=p["posture_state"],
                is_immobile=p.get("is_immobile", False),
                metadata=meta_base,
                is_cctv=True,
                snapshot_provider=self._encode_snapshot_base64,
            )

            if "cell_phone" in p.get("nearby_objects", []):
                self.dispatcher.dispatch_direct_event(
                    entity_id=track_entity,
                    event_type="PHONE_DETECTED",
                    metadata=meta_base,
                    is_cctv=True,
                    cooldown_sec=15.0,
                    snapshot_provider=self._encode_snapshot_base64,
                )
            if "book" in p.get("nearby_objects", []):
                self.dispatcher.dispatch_direct_event(
                    entity_id=track_entity,
                    event_type="BOOK_DETECTED",
                    metadata=meta_base,
                    is_cctv=True,
                    cooldown_sec=20.0,
                    snapshot_provider=self._encode_snapshot_base64,
                )

        # Theo dõi rời vị trí theo vùng bàn (Seat ROI): nếu bàn từng có người ngồi nay trống -> ABSENT sau debounce
        for seat_key in list(self._seen_occupied_seats):
            seat_entity = f"cam_{self.camera_id}_seat_{seat_key}"
            seat_state = current_occupied_seats.get(seat_key, "ABSENT")
            self.dispatcher.filter_and_enqueue(
                entity_id=seat_entity,
                current_state=seat_state if seat_state == "ABSENT" else "NORMAL_SITTING",
                is_immobile=False,
                metadata={
                    "room_id": self.room_id,
                    "camera_id": self.camera_id,
                    "camera_name": self.camera_name,
                    "position": self.position,
                    "seat_key": seat_key,
                    "people_count": self.people_count,
                    "detected_objects": detected_obj_labels,
                    "engine": engine_label,
                    "inference_ms": self.last_inference_ms,
                },
                is_cctv=True,
                snapshot_provider=self._encode_snapshot_base64,
            )

        if analysis.get("crowding_detected"):
            self.dispatcher.dispatch_direct_event(
                entity_id=f"room_{self.room_id}_{self.camera_id}",
                event_type="CROWDING_DETECTED",
                metadata={
                    "room_id": self.room_id,
                    "camera_id": self.camera_id,
                    "camera_name": self.camera_name,
                    "people_count": self.people_count,
                    "crowding_pairs": analysis.get("crowding_pairs", []),
                    "detected_objects": detected_obj_labels,
                    "engine": engine_label,
                },
                is_cctv=True,
                cooldown_sec=15.0,
                snapshot_provider=self._encode_snapshot_base64,
            )

    def _update_preview_buffers(self, frame_bgr: np.ndarray):
        raw_jpeg = _encode_jpeg(frame_bgr, quality=72, max_width=854)

        with self._frame_lock:
            analysis = self._latest_analysis
        rois = self.get_seat_rois()

        h, w = frame_bgr.shape[:2]
        target_w, target_h = SurveillanceConfig.CCTV_FRAME_WIDTH, SurveillanceConfig.CCTV_FRAME_HEIGHT
        if w > target_w or h > target_h:
            scale = min(target_w / float(w), target_h / float(h))
            work_frame = cv2.resize(
                frame_bgr,
                (max(1, int(w * scale)), max(1, int(h * scale))),
                interpolation=cv2.INTER_AREA,
            )
        else:
            work_frame = frame_bgr

        annotated = self.behavior_analyzer.draw_overlay(
            work_frame,
            analysis,
            seat_rois=rois,
            fps=self.actual_ai_fps,
            camera_label=self.camera_name,
            engine_name=self.classifier.engine_type,
        )
        ann_jpeg = _encode_jpeg(annotated, quality=72, max_width=854)

        with self._frame_lock:
            if raw_jpeg:
                self._latest_raw_jpeg = raw_jpeg
            if ann_jpeg:
                self._latest_annotated_jpeg = ann_jpeg
                self._latest_annotated_frame = annotated

    def get_latest_jpeg(self, overlay: bool = True) -> Optional[bytes]:
        with self._frame_lock:
            if overlay:
                return self._latest_annotated_jpeg or self._latest_raw_jpeg
            return self._latest_raw_jpeg or self._latest_annotated_jpeg

    def get_status(self) -> Dict[str, Any]:
        drop_rate = (
            round((self.frames_dropped / (self.total_frames_read + 1e-6)) * 100, 2)
            if self.total_frames_read > 0
            else 0.0
        )
        with self._frame_lock:
            persons_summary = []
            if self._latest_analysis:
                for p in self._latest_analysis.get("persons", []):
                    persons_summary.append(
                        {
                            "track_id": p["track_id"],
                            "seat_key": p.get("seat_key"),
                            "posture_state": p.get("posture_state"),
                            "nearby_objects": p.get("nearby_objects", []),
                            "confidence": p.get("confidence", 0.0),
                        }
                    )

        return {
            "camera_id": self.camera_id,
            "room_id": self.room_id,
            "camera_name": self.camera_name,
            "position": self.position,
            "stream_url": _mask_stream_url(self.stream_url),
            "source_type": self.source_type,
            "resolution": f"{self.source_width}x{self.source_height}" if self.source_width else "",
            "is_running": self.is_running,
            "connection_status": self.connection_status,
            "total_frames_read": self.total_frames_read,
            "frames_analyzed": self.frames_analyzed,
            "frames_dropped": self.frames_dropped,
            "drop_rate_percentage": drop_rate,
            "target_fps": self.target_fps,
            "actual_ai_fps": self.actual_ai_fps,
            "inference_ms": self.last_inference_ms,
            "people_count": self.people_count,
            "detected_objects_count": self.detected_objects_count,
            "current_state": self.current_state,
            "persons": persons_summary,
            "last_error": self.last_error,
        }


class CCTVStreamManager:
    """Quản lý tập trung toàn bộ các luồng Camera CCTV (hỗ trợ nhiều camera / phòng thi)."""

    def __init__(
        self,
        classifier: PostureClassifier,
        immobility: ImmobilityAnalyzer,
        dispatcher: EventDispatcher,
    ):
        self.classifier = classifier
        self.immobility = immobility
        self.dispatcher = dispatcher
        self._cameras: Dict[str, CCTVCameraWorker] = {}
        self._lock = threading.Lock()

    def register_camera(
        self,
        camera_id: str,
        room_id: str,
        stream_url: str,
        camera_name: str = "",
        position: str = "CENTER_CEILING",
        target_fps: Optional[float] = None,
        seat_rois: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        validate_stream_url(stream_url)
        effective_fps = float(target_fps) if target_fps is not None else SurveillanceConfig.CCTV_TARGET_FPS
        with self._lock:
            if camera_id not in self._cameras and len(self._cameras) >= SurveillanceConfig.MAX_WORKER_THREADS:
                raise ValueError(
                    f"Đã đạt giới hạn tối đa {SurveillanceConfig.MAX_WORKER_THREADS} luồng CCTV đồng thời."
                )
            if camera_id in self._cameras:
                self._cameras[camera_id].stop()

            worker = CCTVCameraWorker(
                camera_id=camera_id,
                room_id=room_id,
                stream_url=stream_url,
                classifier=self.classifier,
                immobility=self.immobility,
                dispatcher=self.dispatcher,
                camera_name=camera_name or f"Camera {camera_id}",
                position=position,
                target_fps=effective_fps,
                seat_rois=seat_rois,
            )
            self._cameras[camera_id] = worker
            worker.start()
            return worker.get_status()

    def update_all_target_fps(self, new_fps: float) -> int:
        with self._lock:
            cams = list(self._cameras.values())
        for cam in cams:
            cam.update_target_fps(new_fps)
        return len(cams)

    def stop_camera(self, camera_id: str) -> bool:
        with self._lock:
            if camera_id in self._cameras:
                self._cameras[camera_id].stop()
                del self._cameras[camera_id]
                return True
            return False

    def stop_room_cameras(self, room_id: str) -> int:
        with self._lock:
            to_stop = [cid for cid, cam in self._cameras.items() if cam.room_id == room_id]
            for cid in to_stop:
                self._cameras[cid].stop()
                del self._cameras[cid]
            return len(to_stop)

    def update_camera_rois(self, camera_id: str, seat_rois: Optional[List[Dict[str, Any]]]) -> bool:
        with self._lock:
            cam = self._cameras.get(camera_id)
            if not cam:
                return False
            cam.update_seat_rois(seat_rois)
            return True

    def get_camera(self, camera_id: str) -> Optional[CCTVCameraWorker]:
        with self._lock:
            return self._cameras.get(camera_id)

    def get_all_status(self, room_id: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock:
            cams = list(self._cameras.values())
        if room_id:
            cams = [c for c in cams if c.room_id == room_id]
        return [cam.get_status() for cam in cams]

    def stop_all(self):
        with self._lock:
            for cam in self._cameras.values():
                cam.stop()
            self._cameras.clear()

    @staticmethod
    def test_stream_connection(stream_url: str, timeout_sec: float = 6.0) -> Dict[str, Any]:
        """Kiểm tra kết nối camera thật có giới hạn thời gian và trả về 1 frame preview base64."""
        try:
            validate_stream_url(stream_url)
        except ValueError as ve:
            return {"success": False, "error": str(ve)}

        if not _TEST_PROBE_SEMAPHORE.acquire(blocking=False):
            return {"success": False, "error": "Hệ thống đang kiểm tra quá nhiều luồng camera đồng thời. Vui lòng thử lại sau giây lát."}

        result_box: Dict[str, Any] = {
            "success": False,
            "error": "Timeout kết nối tới camera",
        }

        def _probe():
            cap = None
            try:
                cap, source_type = _open_capture(stream_url)
                if cap is None or not cap.isOpened():
                    result_box["error"] = f"Không thể kết nối tới nguồn camera ({source_type}): {_mask_stream_url(stream_url)}"
                    return

                frame = None
                for _ in range(5):
                    ret, frm = cap.read()
                    if ret and frm is not None and frm.size > 0:
                        frame = frm
                        break
                    time.sleep(0.05)

                if frame is None:
                    result_box["error"] = "Kết nối được camera nhưng chưa nhận được khung hình video."
                    return

                h, w = frame.shape[:2]
                fps = round(float(cap.get(cv2.CAP_PROP_FPS) or 0.0), 1)
                jpeg = _encode_jpeg(frame, quality=80, max_width=960)
                preview_b64 = (
                    "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")
                    if jpeg
                    else ""
                )
                result_box.clear()
                result_box.update(
                    {
                        "success": True,
                        "source_type": source_type,
                        "width": int(w),
                        "height": int(h),
                        "resolution": f"{int(w)}x{int(h)}",
                        "fps": fps if fps > 0 else 25.0,
                        "preview_base64": preview_b64,
                    }
                )
            except Exception as exc:
                result_box["error"] = str(exc)
            finally:
                if cap is not None:
                    cap.release()
                _TEST_PROBE_SEMAPHORE.release()

        t = threading.Thread(target=_probe, daemon=True)
        t.start()
        t.join(timeout=timeout_sec)
        return result_box

    @staticmethod
    def discover_onvif_cameras(timeout_sec: float = 2.5) -> List[Dict[str, str]]:
        """
        Gửi gói tin UDP WS-Discovery (ONVIF) tới 239.255.255.250:3702
        để tự động tìm các camera IP hỗ trợ ONVIF trên mạng LAN.
        """
        probe_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" '
            'xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" '
            'xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" '
            'xmlns:dn="http://www.onvif.org/ver10/network/wsdl">'
            "<e:Header>"
            "<w:MessageID>uuid:examguard-onvif-probe-001</w:MessageID>"
            "<w:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>"
            "<w:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action>"
            "</e:Header>"
            "<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body>"
            "</e:Envelope>"
        ).encode("utf-8")

        found: Dict[str, Dict[str, str]] = {}
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        try:
            sock.settimeout(timeout_sec)
            sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
            sock.sendto(probe_xml, ("239.255.255.250", 3702))

            deadline = time.time() + timeout_sec
            while time.time() < deadline:
                try:
                    data, addr = sock.recvfrom(8192)
                except socket.timeout:
                    break
                text = data.decode("utf-8", errors="ignore")
                ip = addr[0]
                xaddrs_match = re.search(r"<[^>]*XAddrs[^>]*>(.*?)</[^>]*XAddrs>", text, re.S)
                xaddrs = xaddrs_match.group(1).strip() if xaddrs_match else ""
                found[ip] = {
                    "ip": ip,
                    "xaddrs": xaddrs,
                    "suggested_rtsp": f"rtsp://admin:password@{ip}:554/stream1",
                }
        except Exception:
            pass
        finally:
            sock.close()

        return list(found.values())
