# ==============================================================================
# EXAMGUARD AI - MULTI-ENGINE POSTURE & BEHAVIOR CLASSIFIER (ONNX CPU PRIMARY)
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import math
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from .behavior_analyzer import RoomBehaviorAnalyzer
from .config import SurveillanceConfig
from .yolo_onnx_engine import get_onnx_engine

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


class PostureClassifier:
    """
    Phân loại tư thế & hành vi người theo thứ tự ưu tiên:
    1. YOLO11n-Pose + YOLO11n Object Detection (ONNX Runtime CPU — Đa người, server-ready)
    2. MediaPipe BlazePose Lite (nếu Python < 3.13 có cài mediapipe)
    3. OpenCV Geometric Kinematics Fallback (nếu chưa có file ONNX)
    """

    def __init__(self):
        self.engine_type = "OPENCV_KINEMATICS"
        self.mp_pose = None
        self.pose_detector = None
        self.onnx_engine = get_onnx_engine()
        self.behavior_analyzer = RoomBehaviorAnalyzer()

        if self.onnx_engine.is_ready:
            self.engine_type = self.onnx_engine.engine_name
            print(f"[SURVEILLANCE] Kích hoạt thành công {self.engine_type} (Multi-Person + Object Detection).")
            return

        # Fallback: MediaPipe nếu môi trường hỗ trợ
        try:
            import mediapipe as mp

            self.mp_pose = mp.solutions.pose
            self.pose_detector = self.mp_pose.Pose(
                static_image_mode=False,
                model_complexity=0,
                enable_segmentation=False,
                min_detection_confidence=0.5,
                min_tracking_confidence=0.5,
            )
            self.engine_type = "MEDIAPIPE_BLAZEPOSE_LITE"
            print("[SURVEILLANCE] Đã nạp MediaPipe Pose Lite Engine.")
        except Exception as e:
            self.engine_type = "OPENCV_KINEMATICS"
            print(f"[SURVEILLANCE] ONNX/MediaPipe chưa sẵn sàng ({str(e)}). Dùng OpenCV Kinematics Fallback.")

    @staticmethod
    def calculate_angle(a: Tuple[float, float], b: Tuple[float, float], c: Tuple[float, float]) -> float:
        """Tính góc giữa 3 điểm a -> b -> c tại khớp nối b (đơn vị: độ)."""
        ba = (a[0] - b[0], a[1] - b[1])
        bc = (c[0] - b[0], c[1] - b[1])

        dot_product = ba[0] * bc[0] + ba[1] * bc[1]
        magnitude_ba = math.sqrt(ba[0] ** 2 + ba[1] ** 2)
        magnitude_bc = math.sqrt(bc[0] ** 2 + bc[1] ** 2)

        if magnitude_ba * magnitude_bc == 0:
            return 0.0

        cosine_angle = max(-1.0, min(1.0, dot_product / (magnitude_ba * magnitude_bc)))
        return round(math.degrees(math.acos(cosine_angle)), 2)

    def analyze_frame(self, frame_bgr: np.ndarray, is_cctv: bool = False) -> Dict[str, Any]:
        """Phân tích frame hình ảnh và trả về ma trận hành vi đa người cùng chỉ số động học."""
        start_time = time.perf_counter()

        if frame_bgr is None or frame_bgr.size == 0:
            return {
                "posture_state": "ABSENT",
                "is_absent": True,
                "people_count": 0,
                "persons": [],
                "detected_objects": [],
                "phone_detected": False,
                "book_detected": False,
                "confidence": 0.0,
                "engine": self.engine_type,
                "angles": {},
                "inference_ms": 0.0,
            }

        target_w = SurveillanceConfig.CCTV_FRAME_WIDTH if is_cctv else SurveillanceConfig.CLIENT_FRAME_MAX_WIDTH
        target_h = SurveillanceConfig.CCTV_FRAME_HEIGHT if is_cctv else SurveillanceConfig.CLIENT_FRAME_MAX_HEIGHT

        h, w = frame_bgr.shape[:2]
        if w > target_w or h > target_h:
            frame_resized = cv2.resize(frame_bgr, (target_w, target_h), interpolation=cv2.INTER_AREA)
        else:
            frame_resized = frame_bgr

        if self.onnx_engine.is_ready:
            result = self._analyze_yolo_onnx(frame_resized)
            self.engine_type = self.onnx_engine.engine_name
        elif self.engine_type == "MEDIAPIPE_BLAZEPOSE_LITE" and self.pose_detector is not None:
            result = self._analyze_mediapipe(frame_resized)
        else:
            result = self._analyze_opencv_kinematics(frame_resized)

        elapsed_ms = (time.perf_counter() - start_time) * 1000.0
        result["inference_ms"] = round(elapsed_ms, 2)
        result["engine"] = self.engine_type
        return result

    def _analyze_yolo_onnx(self, frame_bgr: np.ndarray) -> Dict[str, Any]:
        infer = self.onnx_engine.infer_frame(frame_bgr, run_objects=True)
        poses = infer["poses"]
        objects = infer["objects"]

        tracked_pseudo = [
            {
                "track_id": idx + 1,
                "bbox": p["bbox"],
                "keypoints": p["keypoints"],
                "conf": p["conf"],
            }
            for idx, p in enumerate(poses)
        ]
        summary = self.behavior_analyzer.analyze(
            frame_bgr=frame_bgr,
            tracked_persons=tracked_pseudo,
            detected_objects=objects,
        )
        persons = summary["persons"]
        primary = persons[0] if persons else None

        return {
            "posture_state": summary["dominant_state"],
            "is_absent": summary["is_absent"],
            "people_count": summary["people_count"],
            "persons": persons,
            "detected_objects": objects,
            "phone_detected": summary["phone_detected"],
            "book_detected": summary["book_detected"],
            "hand_near_face": bool(primary.get("hand_near_face", False)) if primary else False,
            "crowding_detected": summary["crowding_detected"],
            "confidence": primary["confidence"] if primary else 0.0,
            "landmarks_count": primary.get("visible_keypoints", 0) if primary else 0,
            "angles": primary["angles"] if primary else {"torso_tilt": 0.0, "hip_angle": 0.0, "knee_angle": 0.0},
        }

    def _analyze_mediapipe(self, frame_bgr: np.ndarray) -> Dict[str, Any]:
        """Phân tích góc khớp qua MediaPipe Pose Keypoints (33 landmarks)."""
        frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        results = self.pose_detector.process(frame_rgb)

        if not results.pose_landmarks:
            return {
                "posture_state": "ABSENT",
                "is_absent": True,
                "people_count": 0,
                "persons": [],
                "detected_objects": [],
                "phone_detected": False,
                "book_detected": False,
                "confidence": 0.0,
                "landmarks_count": 0,
                "angles": {"torso_tilt": 0.0, "hip_angle": 0.0, "knee_angle": 0.0},
            }

        lm = results.pose_landmarks.landmark
        left_shoulder = (lm[self.mp_pose.PoseLandmark.LEFT_SHOULDER.value].x, lm[self.mp_pose.PoseLandmark.LEFT_SHOULDER.value].y)
        right_shoulder = (lm[self.mp_pose.PoseLandmark.RIGHT_SHOULDER.value].x, lm[self.mp_pose.PoseLandmark.RIGHT_SHOULDER.value].y)
        mid_shoulder = ((left_shoulder[0] + right_shoulder[0]) / 2, (left_shoulder[1] + right_shoulder[1]) / 2)

        left_hip = (lm[self.mp_pose.PoseLandmark.LEFT_HIP.value].x, lm[self.mp_pose.PoseLandmark.LEFT_HIP.value].y)
        right_hip = (lm[self.mp_pose.PoseLandmark.RIGHT_HIP.value].x, lm[self.mp_pose.PoseLandmark.RIGHT_HIP.value].y)
        mid_hip = ((left_hip[0] + right_hip[0]) / 2, (left_hip[1] + right_hip[1]) / 2)

        left_knee = (lm[self.mp_pose.PoseLandmark.LEFT_KNEE.value].x, lm[self.mp_pose.PoseLandmark.LEFT_KNEE.value].y)
        left_ankle = (lm[self.mp_pose.PoseLandmark.LEFT_ANKLE.value].x, lm[self.mp_pose.PoseLandmark.LEFT_ANKLE.value].y)

        dx = abs(mid_shoulder[0] - mid_hip[0])
        dy = abs(mid_shoulder[1] - mid_hip[1]) + 1e-6
        torso_tilt = math.degrees(math.atan2(dx, dy))

        knee_angle = self.calculate_angle(left_hip, left_knee, left_ankle)
        hip_angle = self.calculate_angle(mid_shoulder, mid_hip, left_knee)

        posture = "NORMAL_SITTING"
        if torso_tilt > 45.0 or mid_shoulder[1] > mid_hip[1] - 0.05:
            posture = "COLLAPSE"
        elif knee_angle > 155.0 and torso_tilt < 25.0:
            posture = "STANDING"
        elif 75.0 <= knee_angle <= 145.0 and torso_tilt < 30.0:
            posture = "NORMAL_SITTING"
        else:
            posture = "IRREGULAR_POSTURE"

        avg_conf = sum(p.visibility for p in lm[:25]) / 25.0

        return {
            "posture_state": posture,
            "is_absent": False,
            "people_count": 1,
            "persons": [],
            "detected_objects": [],
            "phone_detected": False,
            "book_detected": False,
            "confidence": round(avg_conf, 2),
            "landmarks_count": len(lm),
            "angles": {
                "torso_tilt": round(torso_tilt, 1),
                "hip_angle": round(hip_angle, 1),
                "knee_angle": round(knee_angle, 1),
            },
        }

    def _analyze_opencv_kinematics(self, frame_bgr: np.ndarray) -> Dict[str, Any]:
        """Fallback Engine khi chưa có ONNX hoặc MediaPipe."""
        gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
        h, w = gray.shape

        blurred = cv2.GaussianBlur(gray, (5, 5), 0)
        _, thresh = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        contours, _ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        min_body_area = (w * h) * 0.04
        valid_contours = [c for c in contours if cv2.contourArea(c) > min_body_area]

        if not valid_contours:
            return {
                "posture_state": "ABSENT",
                "is_absent": True,
                "people_count": 0,
                "persons": [],
                "detected_objects": [],
                "phone_detected": False,
                "book_detected": False,
                "confidence": 0.85,
                "landmarks_count": 0,
                "angles": {"torso_tilt": 0.0, "hip_angle": 0.0, "knee_angle": 0.0},
            }

        largest_c = max(valid_contours, key=cv2.contourArea)
        x, y, cw, ch = cv2.boundingRect(largest_c)
        M = cv2.moments(largest_c)
        cx = int(M["m10"] / M["m00"]) if M["m00"] != 0 else x + cw // 2
        cy = int(M["m01"] / M["m00"]) if M["m00"] != 0 else y + ch // 2

        aspect_ratio = ch / float(cw + 1e-5)
        relative_cy = cy / float(h)
        body_height_ratio = ch / float(h)

        if body_height_ratio < 0.20:
            posture, is_absent, torso_tilt = "ABSENT", True, 0.0
        elif relative_cy > 0.75 or aspect_ratio < 0.65:
            posture, is_absent, torso_tilt = "COLLAPSE", False, 55.0
        elif body_height_ratio > 0.75 and aspect_ratio > 1.6:
            posture, is_absent, torso_tilt = "STANDING", False, 10.0
        else:
            posture, is_absent, torso_tilt = "NORMAL_SITTING", False, 15.0

        return {
            "posture_state": posture,
            "is_absent": is_absent,
            "people_count": 0 if is_absent else 1,
            "persons": [],
            "detected_objects": [],
            "phone_detected": False,
            "book_detected": False,
            "confidence": 0.90,
            "landmarks_count": len(largest_c),
            "angles": {
                "torso_tilt": torso_tilt,
                "hip_angle": 90.0 if posture == "NORMAL_SITTING" else (170.0 if posture == "STANDING" else 45.0),
                "knee_angle": 90.0 if posture == "NORMAL_SITTING" else (175.0 if posture == "STANDING" else 40.0),
            },
            "bounding_box": [int(x), int(y), int(cw), int(ch)],
            "center_of_mass": [int(cx), int(cy)],
        }
