import numpy as np
from typing import Dict, Any, Optional
from app.schemas.models import BoundingBox, FaceLandmarks

class HeadPose3DEstimator:
    """
    3D Head Pose Estimator calculating exact Euler Angles (Yaw, Pitch, Roll in Degrees)
    from facial landmarks and bounding box geometry.
    
    Enhanced for ExamGuard AI Proctoring with:
    - PHONE_LOOK_DOWN: Phát hiện cúi đầu sâu (nghi dùng điện thoại dưới bàn)
    - SUSPICIOUS_SIDE_LEFT / SUSPICIOUS_SIDE_RIGHT: Nghiêng mạnh sang bên (nghi nhìn bài)
    - Severity levels: NONE / LOW / MEDIUM / HIGH / CRITICAL
    - Confidence scoring dựa trên khoảng cách so với ngưỡng
    """

    # ── Ngưỡng phân loại tư thế (Calibrated Thresholds) ──
    # Deadband tránh nhận nhầm khi SV dao động nhẹ tự nhiên
    THRESHOLDS = {
        "TURN_LEFT":             {"yaw_min": 13.0,  "yaw_max": 30.0},
        "TURN_RIGHT":            {"yaw_min": -30.0, "yaw_max": -13.0},
        "SUSPICIOUS_SIDE_LEFT":  {"yaw_min": 30.0,  "yaw_max": 90.0},
        "SUSPICIOUS_SIDE_RIGHT": {"yaw_min": -90.0, "yaw_max": -30.0},
        "LOOK_UP":               {"pitch_min": 10.0, "pitch_max": 45.0},
        "LOOK_DOWN":             {"pitch_min": -22.0, "pitch_max": -10.0},
        "PHONE_LOOK_DOWN":       {"pitch_min": -45.0, "pitch_max": -22.0},
        "STRAIGHT":              {"yaw_range": 8.0, "pitch_range": 8.0},
    }

    # ── Bảng severity cho hệ thống Proctoring ──
    SEVERITY_MAP = {
        "STRAIGHT":              "NONE",
        "LOOK_UP":               "LOW",
        "LOOK_DOWN":             "LOW",
        "TURN_LEFT":             "MEDIUM",
        "TURN_RIGHT":            "MEDIUM",
        "SUSPICIOUS_SIDE_LEFT":  "HIGH",
        "SUSPICIOUS_SIDE_RIGHT": "HIGH",
        "PHONE_LOOK_DOWN":       "HIGH",
    }

    # ── Mức phạt điểm uy tín gợi ý (server sẽ quyết định cuối cùng) ──
    PENALTY_SUGGESTION = {
        "STRAIGHT":              0,
        "LOOK_UP":               0,
        "LOOK_DOWN":             3,
        "TURN_LEFT":             5,
        "TURN_RIGHT":            5,
        "SUSPICIOUS_SIDE_LEFT":  12,
        "SUSPICIOUS_SIDE_RIGHT": 12,
        "PHONE_LOOK_DOWN":       15,
    }

    @staticmethod
    def _calculate_2d_geometric_angles(landmarks: FaceLandmarks) -> Dict[str, float]:
        """Legacy 2D geometric projection fallback when solvePnP is disabled or fails."""
        re = landmarks.right_eye
        le = landmarks.left_eye
        nose = landmarks.nose_tip
        mr = landmarks.mouth_right
        ml = landmarks.mouth_left

        dx_eyes = le.x - re.x
        dy_eyes = le.y - re.y
        roll_deg = float(np.degrees(np.arctan2(dy_eyes, dx_eyes)))

        mid_eye_x = (re.x + le.x) / 2.0
        mid_eye_y = (re.y + le.y) / 2.0
        mid_mouth_y = (mr.y + ml.y) / 2.0

        eye_dist = max(np.sqrt(dx_eyes**2 + dy_eyes**2), 1.0)
        dx_nose_mid = nose.x - mid_eye_x
        yaw_norm = float(np.clip(dx_nose_mid / (eye_dist * 0.5), -1.0, 1.0))
        yaw_deg = float(yaw_norm * 45.0)

        eye_to_nose = max(0.1, nose.y - mid_eye_y)
        nose_to_mouth = max(0.1, mid_mouth_y - nose.y)
        vert_ratio = float(eye_to_nose / nose_to_mouth)
        # Baseline straight ratio for YuNet 5-point landmarks is ~1.12
        if vert_ratio < 1.12:
            pitch_deg = float((1.12 - vert_ratio) / 1.12 * 45.0)
        else:
            pitch_deg = float(-min(1.0, (vert_ratio - 1.12) / 1.25) * 45.0)

        return {
            "yaw_deg": yaw_deg,
            "pitch_deg": pitch_deg,
            "roll_deg": roll_deg,
            "vert_ratio": vert_ratio,
            "method": "2d_fallback",
        }

    @staticmethod
    def calculate_euler_angles(
        landmarks: FaceLandmarks,
        bbox: Optional[BoundingBox] = None,
        image_shape: Optional[tuple] = None,
        thresholds: Optional[Dict[str, float]] = None,
    ) -> Dict[str, Any]:
        """
        Calculates 3D Euler Angles via cv2.solvePnP (with 2D geometric fallback):
        - yaw_deg: Horizontal turn (-Left / +Right in camera view, 0 deg = straight)
        - pitch_deg: Vertical tilt (+Up / -Down, 0 deg = straight)
        - roll_deg: In-plane tilt (-Left ear / +Right ear tilt)
        """
        if landmarks is None:
            return {
                "pose": "STRAIGHT",
                "yaw_deg": 0.0,
                "pitch_deg": 0.0,
                "roll_deg": 0.0,
                "confidence": 0.0,
                "severity": "NONE",
                "penalty_suggestion": 0,
                "method": "none",
            }

        re = landmarks.right_eye
        le = landmarks.left_eye
        nose = landmarks.nose_tip
        mr = landmarks.mouth_right
        ml = landmarks.mouth_left

        mid_eye_x = (re.x + le.x) / 2.0
        mid_eye_y = (re.y + le.y) / 2.0
        mid_mouth_x = (mr.x + ml.x) / 2.0
        mid_mouth_y = (mr.y + ml.y) / 2.0
        eye_to_nose = max(0.1, nose.y - mid_eye_y)
        nose_to_mouth = max(0.1, mid_mouth_y - nose.y)
        vert_ratio = float(eye_to_nose / nose_to_mouth)

        angles_result = None
        try:
            from app.config import settings
            use_pnp = bool(getattr(settings, "ENABLE_HEAD_POSE_PNP", True))
        except Exception:
            use_pnp = True

        if use_pnp:
            try:
                import cv2

                # Infer approximate image frame if caller did not pass image_shape
                if image_shape is not None and len(image_shape) >= 2:
                    img_h, img_w = int(image_shape[0]), int(image_shape[1])
                elif bbox is not None:
                    img_w = max(640, int((bbox.x + bbox.width) * 1.5))
                    img_h = max(480, int((bbox.y + bbox.height) * 1.5))
                else:
                    img_w = max(640, int(max(le.x, re.x, nose.x, ml.x, mr.x) * 1.5))
                    img_h = max(480, int(max(ml.y, mr.y, nose.y) * 1.5))

                # Exact 5-point 3D head model aligned with YuNet landmarks (+X right, +Y down, +Z depth)
                model_points = np.array([
                    (0.0, 0.0, 0.0),        # Nose tip
                    (-33.0, -35.0, 35.0),   # Right eye (viewer's left)
                    (33.0, -35.0, 35.0),    # Left eye (viewer's right)
                    (-24.0, 28.0, 20.0),    # Right mouth corner
                    (24.0, 28.0, 20.0),     # Left mouth corner
                ], dtype=np.float64)

                image_points = np.array([
                    (nose.x, nose.y),
                    (re.x, re.y),
                    (le.x, le.y),
                    (mr.x, mr.y),
                    (ml.x, ml.y),
                ], dtype=np.float64)

                focal_length = float(max(img_w, img_h))
                camera_matrix = np.array([
                    [focal_length, 0.0, img_w / 2.0],
                    [0.0, focal_length, img_h / 2.0],
                    [0.0, 0.0, 1.0],
                ], dtype=np.float64)
                dist_coeffs = np.zeros((4, 1), dtype=np.float64)

                success, rvec, tvec = cv2.solvePnP(
                    model_points,
                    image_points,
                    camera_matrix,
                    dist_coeffs,
                    flags=cv2.SOLVEPNP_SQPNP,
                )
                if success and float(tvec[2][0]) > 10.0:
                    rmat, _ = cv2.Rodrigues(rvec)
                    euler, _, _, _, _, _ = cv2.RQDecomp3x3(rmat)
                    # Sign convention aligned with THRESHOLDS:
                    # pitch_deg > 0 = Up, < 0 = Down; yaw_deg < 0 = Viewer Left, > 0 = Viewer Right
                    pitch_deg = float(np.clip(-euler[0], -75.0, 75.0))
                    yaw_deg = float(np.clip(-euler[1], -75.0, 75.0))
                    roll_deg = float(np.clip(euler[2], -75.0, 75.0))
                    angles_result = {
                        "yaw_deg": yaw_deg,
                        "pitch_deg": pitch_deg,
                        "roll_deg": roll_deg,
                        "vert_ratio": vert_ratio,
                        "method": "solvepnp_sqpnp_3d",
                    }
            except Exception:
                angles_result = None

        if angles_result is None:
            angles_result = HeadPose3DEstimator._calculate_2d_geometric_angles(landmarks)

        yaw_deg = angles_result["yaw_deg"]
        pitch_deg = angles_result["pitch_deg"]
        roll_deg = angles_result["roll_deg"]

        eff_thresh = HeadPose3DEstimator._resolve_thresholds(thresholds)
        pose = HeadPose3DEstimator._classify_pose(yaw_deg, pitch_deg, eff_thresh)
        confidence = HeadPose3DEstimator._calculate_confidence(yaw_deg, pitch_deg, pose, eff_thresh)
        severity = HeadPose3DEstimator.SEVERITY_MAP.get(pose, "NONE")
        penalty = HeadPose3DEstimator.PENALTY_SUGGESTION.get(pose, 0)

        return {
            "pose": pose,
            "yaw_deg": round(yaw_deg, 1),
            "pitch_deg": round(pitch_deg, 1),
            "roll_deg": round(roll_deg, 1),
            "vert_ratio": round(angles_result["vert_ratio"], 2),
            "confidence": round(confidence, 2),
            "severity": severity,
            "penalty_suggestion": penalty,
            "method": angles_result["method"],
        }

    @staticmethod
    def _resolve_thresholds(overrides: Optional[Dict[str, float]] = None) -> Dict[str, float]:
        try:
            from app.config import settings
            defaults = {
                "yaw_safe_deg": float(getattr(settings, "YAW_SAFE_DEG", 18.0)),
                "yaw_suspicious_deg": float(getattr(settings, "YAW_SUSPICIOUS_DEG", 30.0)),
                "pitch_look_down_deg": float(getattr(settings, "PITCH_LOOK_DOWN_DEG", -15.0)),
                "pitch_phone_down_deg": float(getattr(settings, "PITCH_PHONE_DOWN_DEG", -25.0)),
                "pitch_look_up_deg": 12.0,
            }
        except Exception:
            defaults = {
                "yaw_safe_deg": 18.0,
                "yaw_suspicious_deg": 30.0,
                "pitch_look_down_deg": -15.0,
                "pitch_phone_down_deg": -25.0,
                "pitch_look_up_deg": 12.0,
            }
        if isinstance(overrides, dict):
            for k in defaults:
                if k in overrides and overrides[k] is not None:
                    try:
                        defaults[k] = float(overrides[k])
                    except (TypeError, ValueError):
                        pass
        # Keep invariants sensible
        defaults["yaw_safe_deg"] = max(8.0, min(40.0, defaults["yaw_safe_deg"]))
        defaults["yaw_suspicious_deg"] = max(defaults["yaw_safe_deg"] + 4.0, min(60.0, defaults["yaw_suspicious_deg"]))
        defaults["pitch_look_down_deg"] = min(-6.0, max(-35.0, defaults["pitch_look_down_deg"]))
        defaults["pitch_phone_down_deg"] = min(defaults["pitch_look_down_deg"] - 4.0, max(-50.0, defaults["pitch_phone_down_deg"]))
        return defaults

    @staticmethod
    def _classify_pose(yaw_deg: float, pitch_deg: float, thresh: Optional[Dict[str, float]] = None) -> str:
        """
        Phân loại tư thế theo thứ tự ưu tiên với ngưỡng tùy chỉnh:
        1. Nghi vấn nghiêm trọng (SUSPICIOUS_SIDE, PHONE_LOOK_DOWN)
        2. Quay mặt thông thường (TURN_LEFT/RIGHT, LOOK_UP/DOWN)
        3. Thẳng (STRAIGHT)
        """
        t = HeadPose3DEstimator._resolve_thresholds(thresh)
        yaw_safe = t["yaw_safe_deg"]
        yaw_susp = t["yaw_suspicious_deg"]
        pitch_down = t["pitch_look_down_deg"]
        pitch_phone = t["pitch_phone_down_deg"]
        pitch_up = t["pitch_look_up_deg"]

        # Ưu tiên kiểm tra nghiêng mạnh sang bên (nghi nhìn bài/tài liệu)
        if yaw_deg >= yaw_susp:
            return "SUSPICIOUS_SIDE_LEFT"
        if yaw_deg <= -yaw_susp:
            return "SUSPICIOUS_SIDE_RIGHT"

        # Kiểm tra cúi đầu sâu (nghi dùng điện thoại dưới bàn)
        if pitch_deg <= pitch_phone:
            return "PHONE_LOOK_DOWN"

        # Quay mặt thông thường
        if yaw_deg >= yaw_safe:
            return "TURN_LEFT"
        if yaw_deg <= -yaw_safe:
            return "TURN_RIGHT"
        if pitch_deg >= pitch_up:
            return "LOOK_UP"
        if pitch_deg <= pitch_down:
            return "LOOK_DOWN"

        return "STRAIGHT"

    @staticmethod
    def _calculate_confidence(yaw_deg: float, pitch_deg: float, pose: str, thresh: Optional[Dict[str, float]] = None) -> float:
        """
        Tính độ tin cậy của phân loại (0.0 = sát ngưỡng, 1.0 = rõ ràng nhất).
        Dùng để lọc false positive khi giá trị gần biên.
        """
        t = HeadPose3DEstimator._resolve_thresholds(thresh)
        yaw_safe = t["yaw_safe_deg"]
        yaw_susp = t["yaw_suspicious_deg"]
        pitch_down = abs(t["pitch_look_down_deg"])
        pitch_phone = abs(t["pitch_phone_down_deg"])
        pitch_up = t["pitch_look_up_deg"]

        if pose == "STRAIGHT":
            max_dev = max(abs(yaw_deg), abs(pitch_deg))
            return float(np.clip(1.0 - max_dev / max(yaw_safe, 8.0), 0.1, 1.0))

        if pose in ("TURN_LEFT", "TURN_RIGHT"):
            margin = abs(abs(yaw_deg) - yaw_safe)
            return float(np.clip(margin / max(4.0, yaw_susp - yaw_safe), 0.1, 1.0))

        if pose in ("SUSPICIOUS_SIDE_LEFT", "SUSPICIOUS_SIDE_RIGHT"):
            margin = abs(abs(yaw_deg) - yaw_susp)
            return float(np.clip(margin / 15.0, 0.2, 1.0))

        if pose == "LOOK_UP":
            margin = abs(pitch_deg - pitch_up)
            return float(np.clip(margin / 20.0, 0.1, 1.0))

        if pose == "LOOK_DOWN":
            margin = abs(abs(pitch_deg) - pitch_down)
            return float(np.clip(margin / max(4.0, pitch_phone - pitch_down), 0.1, 1.0))

        if pose == "PHONE_LOOK_DOWN":
            margin = abs(abs(pitch_deg) - pitch_phone)
            return float(np.clip(margin / 15.0, 0.2, 1.0))

        return 0.5
