import numpy as np
from typing import Tuple, List
from app.config import settings
from app.schemas.models import QualityCheck, BoundingBox

try:
    import cv2
except ImportError:
    cv2 = None

class FaceQualityChecker:
    """
    Checks face image quality:
    1. Brightness (avoid under/over-exposure)
    2. Sharpness/Blur (Laplacian variance)
    3. Minimum face size & ratio
    4. Centering and bounding box bounds
    """

    @staticmethod
    def calculate_brightness(image_bgr: np.ndarray, bbox: BoundingBox) -> float:
        h, w = image_bgr.shape[:2]
        x1 = max(0, bbox.x)
        y1 = max(0, bbox.y)
        x2 = min(w, bbox.x + bbox.width)
        y2 = min(h, bbox.y + bbox.height)

        crop = image_bgr[y1:y2, x1:x2]
        if crop.size == 0:
            return 0.0

        if cv2 is not None:
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        else:
            # Grayscale approximation: 0.299 R + 0.587 G + 0.114 B (BGR format: 0.114 B + 0.587 G + 0.299 R)
            gray = crop[:, :, 0] * 0.114 + crop[:, :, 1] * 0.587 + crop[:, :, 2] * 0.299

        return float(np.mean(gray))

    @staticmethod
    def calculate_blur_score(image_bgr: np.ndarray, bbox: BoundingBox, normalized_size: Tuple[int, int] = (160, 160)) -> float:
        """
        Calculates scale-invariant sharpness by normalizing the face crop to a standard dimension (160x160)
        before computing the Laplacian variance. This ensures fair, consistent blur scoring across 480p, 720p, 1080p, and 4K cameras.
        """
        h, w = image_bgr.shape[:2]
        x1 = max(0, bbox.x)
        y1 = max(0, bbox.y)
        x2 = min(w, bbox.x + bbox.width)
        y2 = min(h, bbox.y + bbox.height)

        crop = image_bgr[y1:y2, x1:x2]
        if crop.size == 0:
            return 0.0

        if cv2 is not None:
            # Resize crop to standard dimension for scale-invariant measurement
            crop_resized = cv2.resize(crop, normalized_size, interpolation=cv2.INTER_AREA if crop.shape[0] > normalized_size[0] else cv2.INTER_LINEAR)
            gray = cv2.cvtColor(crop_resized, cv2.COLOR_BGR2GRAY)
            laplacian = cv2.Laplacian(gray, cv2.CV_64F)
            return float(laplacian.var())
        else:
            gray = (crop[:, :, 0] * 0.114 + crop[:, :, 1] * 0.587 + crop[:, :, 2] * 0.299).astype(np.float64)
            if gray.shape[0] < 3 or gray.shape[1] < 3:
                return 0.0
            gh, gw = gray.shape
            conv = (
                gray[0:gh-2, 1:gw-1] +
                gray[2:gh,   1:gw-1] +
                gray[1:gh-1, 0:gw-2] +
                gray[1:gh-1, 2:gw] -
                4.0 * gray[1:gh-1, 1:gw-1]
            )
            return float(np.var(conv))

    @staticmethod
    def analyze_lighting_balance(image_bgr: np.ndarray, bbox: BoundingBox) -> Tuple[float, float]:
        """Returns (left_right_brightness_diff, glare_ratio) inside central face crop."""
        h, w = image_bgr.shape[:2]
        x1 = max(0, int(bbox.x))
        y1 = max(0, int(bbox.y))
        x2 = min(w, int(bbox.x + bbox.width))
        y2 = min(h, int(bbox.y + bbox.height))

        crop = image_bgr[y1:y2, x1:x2]
        if crop.size == 0 or crop.shape[0] < 10 or crop.shape[1] < 10:
            return 0.0, 0.0

        if cv2 is not None:
            gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        else:
            gray = crop[:, :, 0] * 0.114 + crop[:, :, 1] * 0.587 + crop[:, :, 2] * 0.299

        ch, cw = gray.shape[:2]
        mid_x = cw // 2
        left_half = gray[int(ch * 0.15):int(ch * 0.85), int(cw * 0.10):mid_x]
        right_half = gray[int(ch * 0.15):int(ch * 0.85), mid_x:int(cw * 0.90)]
        left_mean = float(np.mean(left_half)) if left_half.size > 0 else 0.0
        right_mean = float(np.mean(right_half)) if right_half.size > 0 else 0.0
        asym = abs(left_mean - right_mean)
        glare_ratio = float(np.mean(gray > 250))
        return asym, glare_ratio

    @classmethod
    def check_quality(cls, image_bgr: np.ndarray, bbox: BoundingBox) -> QualityCheck:
        img_h, img_w = image_bgr.shape[:2]
        reasons: List[str] = []

        # 1. Adaptive Face Size & Ratio Check
        img_area = float(img_h * img_w)
        face_area = float(bbox.width * bbox.height)
        face_ratio = face_area / max(img_area, 1.0)

        if bbox.width < settings.MIN_FACE_SIZE or bbox.height < settings.MIN_FACE_SIZE:
            reasons.append(
                f"FACE_TOO_SMALL: Khuôn mặt quá nhỏ ({bbox.width}x{bbox.height}px, tối thiểu {settings.MIN_FACE_SIZE}px). Vui lòng tiến lại gần camera."
            )
        elif face_ratio < settings.MIN_FACE_RATIO and (bbox.width < 120 or bbox.height < 120):
            reasons.append(
                f"FACE_TOO_FAR: Khuôn mặt chỉ chiếm {face_ratio*100:.1f}% khung hình (tối thiểu {settings.MIN_FACE_RATIO*100:.1f}%). Vui lòng ngồi gần hơn."
            )

        # 2. Check Brightness & Backlight/Uneven Lighting Asymmetry
        brightness = cls.calculate_brightness(image_bgr, bbox)
        lighting_asym, glare_ratio = cls.analyze_lighting_balance(image_bgr, bbox)
        max_asym = float(getattr(settings, "MAX_LIGHTING_ASYMMETRY", 75.0))

        if brightness < settings.MIN_BRIGHTNESS:
            reasons.append(
                f"LIGHTING_TOO_DARK: Ảnh quá tối (độ sáng {brightness:.1f}/{settings.MIN_BRIGHTNESS}). Vui lòng bật thêm đèn."
            )
        elif brightness > settings.MAX_BRIGHTNESS:
            reasons.append(
                f"LIGHTING_OVEREXPOSED: Ảnh bị chói/lóa sáng ({brightness:.1f}/{settings.MAX_BRIGHTNESS}). Tránh nguồn sáng chiếu thẳng."
            )

        if lighting_asym > max_asym or glare_ratio > 0.35:
            reasons.append(
                f"LIGHTING_UNEVEN: Ánh sáng ngược hoặc chênh lệch sáng tối hai bên mặt quá gắt (lệch {lighting_asym:.1f}/{max_asym:.0f})."
            )

        # 3. Scale-Invariant Blur / Sharpness Check
        blur_score = cls.calculate_blur_score(image_bgr, bbox)
        if blur_score < settings.MIN_BLUR_SCORE:
            reasons.append(
                f"IMAGE_BLURRY: Ảnh bị mờ/nhòe (độ nét {blur_score:.1f}, tối thiểu {settings.MIN_BLUR_SCORE}). Vui lòng giữ yên camera."
            )

        is_valid = len(reasons) == 0
        return QualityCheck(
            valid=is_valid,
            brightness=round(brightness, 2),
            blur_score=round(blur_score, 2),
            face_ratio=round(face_ratio, 4),
            lighting_asymmetry=round(lighting_asym, 2),
            glare_ratio=round(glare_ratio, 3),
            reasons=reasons
        )

