import numpy as np
from typing import Dict, Any, Optional
from app.config import settings
from app.schemas.models import LivenessCheck, BoundingBox

try:
    import cv2
except ImportError:
    cv2 = None

class LivenessChecker:
    """
    Anti-Spoofing & Liveness verification:
    1. High-frequency texture & Moiré pattern analysis (detecting phone screens / paper prints).
    2. Skin color chroma distribution (YCrCb & HSV).
    3. Specular reflection / glare spikes on flat surfaces.
    """

    _fas_session = None
    _fas_load_attempted = False

    @classmethod
    def _get_minifasnet_session(cls):
        """Lazy-load optional MiniFASNetV2 ONNX session with CPUExecutionProvider."""
        if cls._fas_session is not None or cls._fas_load_attempted:
            return cls._fas_session
        cls._fas_load_attempted = True
        try:
            import os
            import onnxruntime as ort
            model_path = getattr(settings, "MINIFASNET_MODEL_PATH", "")
            if model_path and os.path.exists(model_path):
                cls._fas_session = ort.InferenceSession(
                    model_path,
                    providers=["CPUExecutionProvider"],
                )
        except Exception:
            cls._fas_session = None
        return cls._fas_session

    @staticmethod
    def _build_eye_exclusion_mask(crop_shape: tuple, bbox: BoundingBox, landmarks=None) -> np.ndarray:
        """Returns boolean mask where True indicates skin/non-eyeglass pixels to inspect for flat screen glare."""
        ch, cw = crop_shape[:2]
        mask = np.ones((ch, cw), dtype=bool)
        if landmarks is not None and hasattr(landmarks, "right_eye") and hasattr(landmarks, "left_eye"):
            eye_pad_x = max(6, int(cw * 0.16))
            eye_pad_y = max(5, int(ch * 0.12))
            for pt in (landmarks.right_eye, landmarks.left_eye):
                ex = int(pt.x - bbox.x)
                ey = int(pt.y - bbox.y)
                ex1 = max(0, ex - eye_pad_x)
                ex2 = min(cw, ex + eye_pad_x)
                ey1 = max(0, ey - eye_pad_y)
                ey2 = min(ch, ey + eye_pad_y)
                mask[ey1:ey2, ex1:ex2] = False
        else:
            # Conservative anatomical eye band fallback when landmarks are absent
            ey1, ey2 = int(ch * 0.22), int(ch * 0.44)
            ex1, ex2 = int(cw * 0.15), int(cw * 0.85)
            mask[ey1:ey2, ex1:ex2] = False
        return mask

    @classmethod
    def analyze_occlusion(
        cls,
        image_bgr: np.ndarray,
        landmarks=None,
        bbox: BoundingBox = None,
        asymmetry_threshold: Optional[float] = None,
    ) -> dict:
        """
        Detects glasses glare, dark sunglasses (eye occlusion), non-skin masks,
        skin-colored hand/object covering mouth/nose, and one-sided face occlusion
        to distinguish harmless clear eyewear from deliberate face covering.
        """
        default_res = {
            "eye_occluded": False,
            "mouth_occluded": False,
            "hand_mouth_occluded": False,
            "side_occluded": False,
            "face_occluded": False,
            "occlusion_type": "NONE",
            "glasses_glare_detected": False,
            "lower_skin_ratio": 1.0,
            "upper_skin_ratio": 1.0,
            "asymmetry_diff": 0.0,
        }
        if cv2 is None or image_bgr is None or image_bgr.size == 0 or bbox is None:
            return default_res

        h, w = image_bgr.shape[:2]
        x1 = max(0, int(bbox.x))
        y1 = max(0, int(bbox.y))
        x2 = min(w, int(bbox.x + bbox.width))
        y2 = min(h, int(bbox.y + bbox.height))
        crop = image_bgr[y1:y2, x1:x2]
        if crop.size == 0 or crop.shape[0] < 24 or crop.shape[1] < 24:
            return default_res

        ch, cw = crop.shape[:2]
        ycrcb = cv2.cvtColor(crop, cv2.COLOR_BGR2YCrCb)
        hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        skin_mask = (ycrcb[:, :, 1] >= 130) & (ycrcb[:, :, 1] <= 175) & (ycrcb[:, :, 2] >= 75) & (ycrcb[:, :, 2] <= 130)

        # 1. Upper vs Lower skin comparison for medical masks / non-skin mouth covers
        upper_roi = skin_mask[int(ch * 0.12):int(ch * 0.48), int(cw * 0.18):int(cw * 0.82)]
        lower_y1 = int(ch * 0.56)
        if landmarks is not None and hasattr(landmarks, "nose_tip"):
            nose_rel_y = int(landmarks.nose_tip.y - y1)
            lower_y1 = int(np.clip(nose_rel_y, int(ch * 0.42), int(ch * 0.72)))
        lower_roi = skin_mask[lower_y1:int(ch * 0.94), int(cw * 0.20):int(cw * 0.80)]

        upper_skin_ratio = float(np.mean(upper_roi)) if upper_roi.size > 0 else 0.0
        lower_skin_ratio = float(np.mean(lower_roi)) if lower_roi.size > 0 else 0.0
        mouth_occluded = bool(upper_skin_ratio >= 0.24 and lower_skin_ratio < 0.10)

        # 1b. Skin-colored hand / palm over mouth-chin detection (gradient smoothness / vertical finger boundaries)
        hand_mouth_occluded = False
        if ch >= 60 and cw >= 48 and upper_skin_ratio >= 0.20 and lower_skin_ratio >= 0.12:
            mouth_roi = gray[lower_y1:int(ch * 0.90), int(cw * 0.26):int(cw * 0.74)]
            if mouth_roi.size > 0 and mouth_roi.shape[0] >= 12 and mouth_roi.shape[1] >= 16:
                gx = cv2.Sobel(mouth_roi, cv2.CV_64F, 1, 0, ksize=3)
                gy = cv2.Sobel(mouth_roi, cv2.CV_64F, 0, 1, ksize=3)
                sobelx_var = float(gx.var())
                sobely_var = float(gy.var())
                dyn_range = float(np.percentile(mouth_roi, 95) - np.percentile(mouth_roi, 5))
                if (sobely_var < 16.0 and dyn_range < 26.0) or (
                    sobelx_var > 2.3 * max(sobely_var, 1.0) and sobely_var < 28.0
                ):
                    hand_mouth_occluded = True

        # 2. Eye strip check for dark sunglasses vs clear glasses specular glare + single-eye occlusion
        eye_mask = ~cls._build_eye_exclusion_mask(crop.shape, bbox, landmarks)
        eye_vals = hsv[:, :, 2][eye_mask]
        eye_gray = gray[eye_mask]
        non_eye_vals = hsv[:, :, 2][~eye_mask]

        eye_occluded = False
        glasses_glare_detected = False
        if eye_vals.size > 0:
            eye_mean_v = float(np.mean(eye_vals))
            eye_median_v = float(np.median(eye_vals))
            eye_dark_ratio = float(np.mean(eye_vals < 65))
            eye_std_gray = float(np.std(eye_gray)) if eye_gray.size > 0 else 0.0
            eye_occluded = bool(
                (eye_mean_v < 45.0 and eye_std_gray < 18.0)
                or (eye_dark_ratio >= 0.65 and eye_median_v < 60.0)
            )

            eye_glare_ratio = float(np.mean(eye_vals > 245))
            non_eye_glare_ratio = float(np.mean(non_eye_vals > 245)) if non_eye_vals.size > 0 else 0.0
            glasses_glare_detected = bool(eye_glare_ratio > 0.035 and non_eye_glare_ratio < 0.04)

        # 3. Left-Right hemisphere skin & eye asymmetry (object/paper/hair covering one side of frontal face)
        side_occluded = False
        asym_thresh = float(
            asymmetry_threshold
            if asymmetry_threshold is not None
            else getattr(settings, "OCCLUSION_ASYMMETRY_THRESHOLD", 0.32)
        )
        nose_centered = True
        if landmarks is not None and hasattr(landmarks, "nose_tip"):
            nose_rel_x = (landmarks.nose_tip.x - x1) / max(1.0, float(cw))
            nose_centered = 0.36 <= nose_rel_x <= 0.64

        mid_x = int(cw * 0.5)
        left_half = skin_mask[int(ch * 0.15):int(ch * 0.85), int(cw * 0.08):mid_x]
        right_half = skin_mask[int(ch * 0.15):int(ch * 0.85), mid_x:int(cw * 0.92)]
        left_skin = float(np.mean(left_half)) if left_half.size > 0 else 0.0
        right_skin = float(np.mean(right_half)) if right_half.size > 0 else 0.0
        asymmetry_diff = abs(left_skin - right_skin)

        if nose_centered and max(left_skin, right_skin) >= 0.30 and min(left_skin, right_skin) < 0.08 and asymmetry_diff >= asym_thresh:
            side_occluded = True

        # Check individual eyes for one-sided eye obstruction
        if landmarks is not None and hasattr(landmarks, "right_eye") and hasattr(landmarks, "left_eye") and not eye_occluded:
            ew = max(6, int(cw * 0.16))
            eh = max(5, int(ch * 0.10))
            eye_darks = []
            for pt in (landmarks.right_eye, landmarks.left_eye):
                ex1 = max(0, int(pt.x - x1 - ew))
                ex2 = min(cw, int(pt.x - x1 + ew))
                ey1 = max(0, int(pt.y - y1 - eh))
                ey2 = min(ch, int(pt.y - y1 + eh))
                ev = hsv[ey1:ey2, ex1:ex2, 2]
                if ev.size > 0:
                    eye_darks.append((float(np.mean(ev)), float(np.mean(ev < 55))))
            if len(eye_darks) == 2:
                (m1, d1), (m2, d2) = eye_darks
                if ((d1 >= 0.72 and m1 < 55.0) and (m2 > 80.0 and d2 < 0.35)) or (
                    (d2 >= 0.72 and m2 < 55.0) and (m1 > 80.0 and d1 < 0.35)
                ):
                    side_occluded = True

        face_occluded = bool(eye_occluded or mouth_occluded or hand_mouth_occluded or side_occluded)
        occlusion_type = "NONE"
        if eye_occluded:
            occlusion_type = "EYE_COVERED"
        elif mouth_occluded:
            occlusion_type = "MOUTH_MASK"
        elif hand_mouth_occluded:
            occlusion_type = "HAND_OR_OBJECT_ON_FACE"
        elif side_occluded:
            occlusion_type = "SIDE_FACE_COVERED"

        return {
            "eye_occluded": eye_occluded,
            "mouth_occluded": mouth_occluded,
            "hand_mouth_occluded": hand_mouth_occluded,
            "side_occluded": side_occluded,
            "face_occluded": face_occluded,
            "occlusion_type": occlusion_type,
            "glasses_glare_detected": glasses_glare_detected,
            "lower_skin_ratio": round(lower_skin_ratio, 3),
            "upper_skin_ratio": round(upper_skin_ratio, 3),
            "asymmetry_diff": round(asymmetry_diff, 3),
        }

    @classmethod
    def check_liveness(
        cls,
        image_bgr: np.ndarray,
        bbox: BoundingBox,
        landmarks=None,
        mode: str = None,
        threshold: Optional[float] = None,
    ) -> LivenessCheck:
        active_mode = (mode or getattr(settings, "LIVENESS_MODE", "OPENCV_MULTICUE")).upper()
        active_threshold = float(threshold if threshold is not None else getattr(settings, "LIVENESS_THRESHOLD", 0.52))
        if active_mode == "OFF":
            return LivenessCheck(is_live=True, score=1.0, details={"mode": "OFF", "status": "bypass"})

        if cv2 is None or image_bgr is None or image_bgr.size == 0:
            return LivenessCheck(is_live=True, score=1.0, details={"status": "bypass"})

        h, w = image_bgr.shape[:2]
        x1 = max(0, int(bbox.x))
        y1 = max(0, int(bbox.y))
        x2 = min(w, int(bbox.x + bbox.width))
        y2 = min(h, int(bbox.y + bbox.height))

        crop = image_bgr[y1:y2, x1:x2]
        if crop.size == 0:
            return LivenessCheck(is_live=False, score=0.0, details={"reason": "empty_crop"})

        # Optional MiniFASNetV2 ONNX fast CPU inference when model weights exist on disk
        if active_mode == "ONNX_MINIFASNET":
            fas_sess = cls._get_minifasnet_session()
            if fas_sess is None and not getattr(cls, "_warned_missing_minifasnet", False):
                cls._warned_missing_minifasnet = True
                print(
                    f"[LivenessChecker] ⚠️ WARNING: LIVENESS_MODE=ONNX_MINIFASNET but model file "
                    f"'{getattr(settings, 'MINIFASNET_MODEL_PATH', '')}' not found; falling back to OPENCV_MULTICUE."
                )
            if fas_sess is not None:
                try:
                    cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0
                    box_size = max(x2 - x1, y2 - y1) * 2.7
                    fx1 = max(0, int(cx - box_size / 2.0))
                    fy1 = max(0, int(cy - box_size / 2.0))
                    fx2 = min(w, int(cx + box_size / 2.0))
                    fy2 = min(h, int(cy + box_size / 2.0))
                    fas_crop = cv2.resize(image_bgr[fy1:fy2, fx1:fx2], (80, 80))
                    inp = fas_crop.transpose(2, 0, 1)[np.newaxis, ...].astype(np.float32)
                    in_name = fas_sess.get_inputs()[0].name
                    logits = fas_sess.run(None, {in_name: inp})[0][0]
                    exp_l = np.exp(logits - np.max(logits))
                    probs = exp_l / np.sum(exp_l)
                    live_prob = float(probs[1]) if len(probs) >= 2 else float(probs[0])
                    is_live = live_prob >= active_threshold
                    return LivenessCheck(
                        is_live=is_live,
                        score=round(live_prob, 3),
                        details={"mode": "ONNX_MINIFASNET", "threshold": active_threshold},
                    )
                except Exception:
                    pass

        # Tuned OPENCV_MULTICUE (with localized eyeglass glare exemption on eye band)
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        laplacian = cv2.Laplacian(gray, cv2.CV_64F)
        texture_score = float(laplacian.var())
        norm_texture = min(1.0, texture_score / 300.0)

        ycrcb = cv2.cvtColor(crop, cv2.COLOR_BGR2YCrCb)
        cr = ycrcb[:, :, 1]
        cb = ycrcb[:, :, 2]

        skin_mask = (cr >= 130) & (cr <= 175) & (cb >= 75) & (cb <= 130)
        skin_ratio = float(np.sum(skin_mask)) / float(crop.shape[0] * crop.shape[1])
        chroma_score = min(1.0, skin_ratio / 0.4)

        hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
        val = hsv[:, :, 2]
        non_eye_mask = cls._build_eye_exclusion_mask(crop.shape, bbox, landmarks)
        glare_region = val[non_eye_mask] if np.any(non_eye_mask) else val.reshape(-1)
        glare_ratio = float(np.mean(glare_region > 250)) if glare_region.size > 0 else 0.0
        glare_penalty = max(0.0, 1.0 - (glare_ratio * 10.0))

        # Multiplicative geometric fusion + hard floor gates:
        # Chặn lỗ hổng ảnh in màu trên giấy nhám (matte paper) có chroma=1.0, glare=1.0 nhưng norm_texture thấp
        # không thể cộng bù tuyến tính để vượt ngưỡng LIVENESS_THRESHOLD (0.52).
        eps = 1e-4
        composite_score = float(
            (max(norm_texture, eps) ** 0.40)
            * (max(chroma_score, eps) ** 0.40)
            * (max(glare_penalty, eps) ** 0.20)
        )
        composite_score = float(np.clip(composite_score, 0.0, 1.0))

        texture_floor = 0.18
        chroma_floor = 0.35
        floor_passed = (norm_texture >= texture_floor) and (chroma_score >= chroma_floor)
        is_live = (composite_score >= active_threshold) and floor_passed

        return LivenessCheck(
            is_live=is_live,
            score=round(composite_score, 3),
            details={
                "mode": "OPENCV_MULTICUE",
                "fusion": "geometric_weighted_with_floor",
                "texture_score": round(texture_score, 1),
                "norm_texture": round(norm_texture, 3),
                "chroma_score": round(chroma_score, 3),
                "glare_penalty": round(glare_penalty, 3),
                "floor_passed": floor_passed,
                "threshold": active_threshold,
            }
        )

    @staticmethod
    def analyze_eye_gaze(
        image_bgr: np.ndarray,
        landmarks,
        bbox: BoundingBox,
        pose_info: Optional[Dict[str, Any]] = None,
        occlusion_info: Optional[Dict[str, Any]] = None,
        eye_info: Optional[Dict[str, Any]] = None,
        gaze_h_thresh: Optional[float] = None,
        gaze_v_thresh: Optional[float] = None,
    ) -> Dict[str, Any]:
        """
        Estimates iris/pupil centroid offset inside left and right eye sockets to detect
        sidelong glances or looking down while keeping head straight.
        Automatically yields CENTER when eyes blink, face is too small, or glasses glare is strong.
        """
        default_gaze = {
            "gaze_away": False,
            "direction": "CENTER",
            "gaze_x": 0.0,
            "gaze_y": 0.0,
            "confidence": 0.0,
            "skipped_reason": "",
        }
        if cv2 is None or image_bgr is None or landmarks is None or bbox is None:
            default_gaze["skipped_reason"] = "missing_input"
            return default_gaze

        if bbox.width < 56 or bbox.height < 56:
            default_gaze["skipped_reason"] = "face_too_small"
            return default_gaze

        if occlusion_info:
            if occlusion_info.get("eye_occluded") or occlusion_info.get("glasses_glare_detected"):
                default_gaze["skipped_reason"] = "eye_occluded_or_glare"
                return default_gaze

        if eye_info and (eye_info.get("blink_detected") or float(eye_info.get("eye_open_score", 1.0)) < 0.42):
            default_gaze["skipped_reason"] = "blink_or_closed"
            return default_gaze

        h_thresh = float(
            gaze_h_thresh if gaze_h_thresh is not None else getattr(settings, "GAZE_HORIZONTAL_THRESHOLD", 0.32)
        )
        v_thresh = float(
            gaze_v_thresh if gaze_v_thresh is not None else getattr(settings, "GAZE_VERTICAL_DOWN_THRESHOLD", 0.36)
        )

        h, w = image_bgr.shape[:2]
        ew = max(10, int(bbox.width * 0.14))
        eh = max(6, int(bbox.height * 0.065))
        clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4))

        eye_offsets_x = []
        eye_offsets_y = []
        eye_confs = []

        for eye_pt in (landmarks.right_eye, landmarks.left_eye):
            ex1 = max(0, int(eye_pt.x - ew))
            ey1 = max(0, int(eye_pt.y - eh))
            ex2 = min(w, int(eye_pt.x + ew))
            ey2 = min(h, int(eye_pt.y + eh))
            crop = image_bgr[ey1:ey2, ex1:ex2]
            if crop.size == 0 or crop.shape[0] < 8 or crop.shape[1] < 12:
                continue

            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
            enhanced = clahe.apply(gray)
            ch, cw = enhanced.shape[:2]

            # Ignore top 20% upper-eyelid/lash band to focus on sclera/iris contrast
            top_trim = max(1, int(ch * 0.20))
            sub = enhanced[top_trim:, :]
            sh, sw = sub.shape[:2]
            if sh < 4 or sw < 8:
                continue

            dyn_range = float(np.percentile(sub, 95) - np.percentile(sub, 5))
            if dyn_range < 22.0:
                continue

            dark_cut = float(np.percentile(sub, 22))
            weights = np.clip(dark_cut - sub.astype(np.float32) + 1.0, 0.0, None)
            weights[sub > dark_cut] = 0.0
            total_w = float(np.sum(weights))
            if total_w <= 1e-3:
                continue

            yy, xx = np.mgrid[0:sh, 0:sw]
            cx = float(np.sum(xx * weights) / total_w)
            cy = float(np.sum(yy * weights) / total_w) + top_trim

            dx = (cx - (cw / 2.0)) / max(1.0, cw / 2.0)
            dy = (cy - (ch / 2.0)) / max(1.0, ch / 2.0)
            eye_offsets_x.append(float(np.clip(dx, -1.0, 1.0)))
            eye_offsets_y.append(float(np.clip(dy, -1.0, 1.0)))
            eye_confs.append(min(1.0, dyn_range / 75.0))

        if len(eye_offsets_x) == 0:
            default_gaze["skipped_reason"] = "no_valid_eye_roi"
            return default_gaze

        # Require binocular agreement when both eyes are measured
        if len(eye_offsets_x) == 2 and abs(eye_offsets_x[0] - eye_offsets_x[1]) > 0.45:
            default_gaze["skipped_reason"] = "binocular_mismatch"
            return default_gaze

        mean_dx = float(np.mean(eye_offsets_x))
        mean_dy = float(np.mean(eye_offsets_y))
        yaw_deg = float((pose_info or {}).get("yaw_deg", 0.0))
        dx_adj = mean_dx - (yaw_deg / 45.0) * 0.20

        direction = "CENTER"
        gaze_away = False
        if abs(dx_adj) >= h_thresh:
            gaze_away = True
            direction = "RIGHT" if dx_adj > 0 else "LEFT"
        elif mean_dy >= v_thresh:
            gaze_away = True
            direction = "DOWN"
        elif mean_dy <= -max(0.42, v_thresh):
            gaze_away = True
            direction = "UP"

        return {
            "gaze_away": gaze_away,
            "direction": direction,
            "gaze_x": round(dx_adj, 3),
            "gaze_y": round(mean_dy, 3),
            "confidence": round(float(np.mean(eye_confs)), 2),
            "skipped_reason": "",
        }

    @staticmethod
    def estimate_head_pose(landmarks, bbox: Optional[BoundingBox] = None) -> Dict[str, Any]:
        """
        Estimates 3D Head Pose with Euler Angles (Pitch, Yaw, Roll in Degrees)
        """
        from app.core.head_pose_3d import HeadPose3DEstimator
        return HeadPose3DEstimator.calculate_euler_angles(landmarks, bbox)

    @staticmethod
    def analyze_eye_state(image_bgr: np.ndarray, landmarks, bbox: BoundingBox) -> Dict[str, Any]:
        """
        Detects eye state (open vs blink/closed) by analyzing eye region dark pupil circularity,
        vertical aspect ratio, and vertical gradient intensity.
        """
        if cv2 is None or image_bgr is None or landmarks is None:
            return {"blink_detected": False, "eye_open_score": 1.0}

        h, w = image_bgr.shape[:2]
        # Eye bounding box radius based on face width
        eye_w = max(10, int(bbox.width * 0.12))
        eye_h = max(8, int(bbox.height * 0.08))
        
        open_scores = []
        for eye in [landmarks.right_eye, landmarks.left_eye]:
            ex1 = max(0, int(eye.x - eye_w))
            ey1 = max(0, int(eye.y - eye_h))
            ex2 = min(w, int(eye.x + eye_w))
            ey2 = min(h, int(eye.y + eye_h))

            eye_crop = image_bgr[ey1:ey2, ex1:ex2]
            if eye_crop.size > 0 and eye_crop.shape[0] >= 4 and eye_crop.shape[1] >= 4:
                gray = cv2.cvtColor(eye_crop, cv2.COLOR_BGR2GRAY)
                
                # 1. Vertical Gradient contrast
                sobely = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
                grad_score = min(1.0, float(sobely.var()) / 120.0)

                # 2. Dark pupil component analysis (isolated dark pixels)
                # An open eye has a clear dark iris/pupil in the center
                min_val = float(np.min(gray))
                max_val = float(np.max(gray))
                contrast_range = max_val - min_val

                if contrast_range > 25:
                    # Threshold bottom 20% darkest pixels in eye region
                    thresh_val = min_val + 0.35 * contrast_range
                    dark_mask = (gray <= thresh_val).astype(np.uint8)
                    
                    # Find dark pupil bounding box
                    y_indices, x_indices = np.where(dark_mask > 0)
                    if len(y_indices) >= 4:
                        pupil_h = float(np.max(y_indices) - np.min(y_indices) + 1)
                        pupil_w = float(np.max(x_indices) - np.min(x_indices) + 1)
                        pupil_ratio = pupil_h / max(pupil_w, 1.0)
                        # Open eye pupil ratio is typically 0.5 - 1.0, closed eye is flat < 0.25
                        pupil_score = min(1.0, pupil_ratio / 0.5)
                    else:
                        pupil_score = 0.2
                else:
                    pupil_score = 0.15 # Very low contrast = closed eyelid skin

                # Composite openness score
                eye_score = float(0.6 * pupil_score + 0.4 * grad_score)
                open_scores.append(eye_score)

        avg_open = float(np.mean(open_scores)) if open_scores else 1.0
        # When eyes are closed/blinking, avg_open drops significantly (< 0.40)
        is_blink = avg_open < 0.40

        return {
            "blink_detected": is_blink,
            "eye_open_score": round(avg_open, 3)
        }

    @staticmethod
    def detect_ear_accessory(image_bgr: np.ndarray, landmarks, bbox: BoundingBox) -> Dict[str, Any]:
        """
        Phát hiện thiết bị đeo vùng tai (tai nghe in-ear, Bluetooth earbuds, tai nghe chụp tai)
        trên khung hình webcam bằng phân tích ROI hai bên tai kết hợp so sánh màu da Lab,
        mật độ cạnh sắc nét và điểm phản sáng vật liệu nhựa/kim loại.
        """
        default_res = {
            "detected": False,
            "side": "NONE",
            "confidence": 0.0,
            "reason": ""
        }
        if cv2 is None or image_bgr is None or landmarks is None or bbox is None:
            return default_res

        h, w = image_bgr.shape[:2]
        bw = float(bbox.width)
        bh = float(bbox.height)
        if bw < 70 or bh < 70:
            return default_res

        try:
            # 1. Lấy mẫu màu da vùng má trung tâm làm chuẩn
            cx1 = max(0, int(bbox.x + bw * 0.28))
            cx2 = min(w, int(bbox.x + bw * 0.72))
            cy1 = max(0, int(bbox.y + bh * 0.42))
            cy2 = min(h, int(bbox.y + bh * 0.65))
            cheek_bgr = image_bgr[cy1:cy2, cx1:cx2]
            if cheek_bgr.size == 0 or cheek_bgr.shape[0] < 8 or cheek_bgr.shape[1] < 8:
                return default_res

            cheek_lab = cv2.cvtColor(cheek_bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
            skin_mean = np.mean(cheek_lab.reshape(-1, 3), axis=0)

            # 2. Xác định 2 vùng ROI tai trái & tai phải theo tọa độ mắt/mũi/bbox
            eye_y = int((float(landmarks.left_eye.y) + float(landmarks.right_eye.y)) * 0.5)
            mouth_y = int((float(landmarks.mouth_left.y) + float(landmarks.mouth_right.y)) * 0.5)
            ear_y1 = max(0, eye_y - int(bh * 0.05))
            ear_y2 = min(h, max(mouth_y + int(bh * 0.06), ear_y1 + int(bh * 0.34)))
            ear_w = max(14, int(bw * 0.20))

            # Viền trái ảnh tương ứng tai phải của người, viền phải ảnh tương ứng tai trái
            rois = {
                "RIGHT": (max(0, int(bbox.x - ear_w * 0.75)), min(w, int(bbox.x + ear_w * 0.45))),
                "LEFT": (max(0, int(bbox.x + bw - ear_w * 0.45)), min(w, int(bbox.x + bw + ear_w * 0.75))),
            }

            detected_sides = []
            best_conf = 0.0

            for side, (ex1, ex2) in rois.items():
                if ex2 - ex1 < 12 or ear_y2 - ear_y1 < 16:
                    continue
                crop = image_bgr[ear_y1:ear_y2, ex1:ex2]
                if crop.size == 0:
                    continue

                lab = cv2.cvtColor(crop, cv2.COLOR_BGR2LAB).astype(np.float32)
                gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
                hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)

                # Khoảng cách màu so với da má chuẩn
                delta_e = np.linalg.norm(lab - skin_mean, axis=2)
                skin_mask = (delta_e < 22.0).astype(np.uint8)
                skin_ratio = float(np.mean(skin_mask))

                # Chỉ phân tích nếu thực sự thấy vùng tai (có ít nhất 12% pixel da tai)
                if skin_ratio < 0.12:
                    continue

                # Tìm dị vật nhỏ nằm trong/sát vùng da tai: khác màu da (delta_e > 26),
                # không phải tóc đen tuyền (V > 38), có phản sáng hoặc cạnh rõ nét
                edges = cv2.Canny(gray, 55, 145)
                v_chan = hsv[:, :, 2]
                s_chan = hsv[:, :, 1]

                # Phản sáng kim loại/nhựa bóng (như tai nghe trắng, bạc, vàng đồng, đen bóng)
                specular_mask = ((v_chan >= 175) & (delta_e >= 24.0)).astype(np.uint8)
                foreign_mask = ((delta_e >= 26.0) & (v_chan >= 38) & (v_chan <= 245)).astype(np.uint8)

                # Loại nhiễu nhỏ bằng morphological opening
                kernel = np.ones((3, 3), np.uint8)
                foreign_clean = cv2.morphologyEx(foreign_mask, cv2.MORPH_OPEN, kernel)

                # Tìm connected components để xác định cụm tai nghe nhỏ gọn
                num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(foreign_clean, connectivity=8)
                roi_area = float(crop.shape[0] * crop.shape[1])

                side_score = 0.0
                for lbl in range(1, num_labels):
                    comp_area = float(stats[lbl, cv2.CC_STAT_AREA])
                    area_ratio = comp_area / max(roi_area, 1.0)
                    # Cụm tai nghe thường chiếm 3% - 36% diện tích ROI tai
                    if not (0.03 <= area_ratio <= 0.36):
                        continue

                    comp_mask = (labels == lbl)
                    comp_edge_density = float(np.mean(edges[comp_mask] > 0))
                    comp_spec_ratio = float(np.mean(specular_mask[comp_mask] > 0))
                    comp_sat = float(np.mean(s_chan[comp_mask]))

                    # Điểm tổng hợp từ cạnh sắc nét + độ bóng vật liệu + độ bão hòa/tương phản
                    score = (
                        min(1.0, comp_edge_density / 0.18) * 0.45
                        + min(1.0, comp_spec_ratio / 0.12) * 0.35
                        + (0.20 if comp_sat > 45 or comp_spec_ratio > 0.08 else 0.08)
                    )
                    if score > side_score:
                        side_score = score

                if side_score >= 0.62:
                    detected_sides.append(side)
                    best_conf = max(best_conf, side_score)

            if detected_sides:
                side_str = "BOTH" if len(detected_sides) == 2 else detected_sides[0]
                return {
                    "detected": True,
                    "side": side_str,
                    "confidence": round(min(0.99, best_conf), 3),
                    "reason": f"Phát hiện vật thể nghi vấn tai nghe ở vùng tai ({side_str})"
                }
            return default_res
        except Exception:
            return default_res



