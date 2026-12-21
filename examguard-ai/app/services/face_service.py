import os
import time
import numpy as np
from typing import Optional, Dict, Any, List
from pathlib import Path
from app.config import settings
from app.core.face_detector import FaceDetector
from app.core.face_embedder import FaceEmbedder
from app.core.liveness_checker import LivenessChecker
from app.core.face_storage import FaceStorage
from app.schemas.models import (
    FaceEnrollResponse,
    FaceRecognizeResponse,
    FaceVerifyResponse,
    FaceRecognitionCandidate,
    DetectedFace
)

try:
    import cv2
except ImportError:
    cv2 = None

class FaceService:
    """
    Core orchestrator combining Detection, Quality, Liveness, Alignment, Embedding, and Storage.
    """

    def __init__(self):
        self.detector = FaceDetector()
        self.embedder = FaceEmbedder()
        self.storage = FaceStorage()

    @staticmethod
    def _angle_label_vi(angle_key: str) -> str:
        return {
            "straight": "Chính diện",
            "left": "Nghiêng trái",
            "right": "Nghiêng phải",
            "up": "Ngước lên",
            "down": "Cúi xuống",
        }.get(angle_key, angle_key)

    @staticmethod
    def _filter_occlusion_for_pose(occlusion: Dict[str, Any], yaw_deg: float, pitch_deg: float) -> Dict[str, Any]:
        """Avoid false side/hand-occlusion alerts on extreme side/up/down KYC angles."""
        is_frontal = abs(float(yaw_deg)) <= 15.0 and abs(float(pitch_deg)) <= 15.0
        if is_frontal:
            return occlusion
        eye_occ = bool(occlusion.get("eye_occluded"))
        mouth_occ = bool(occlusion.get("mouth_occluded"))
        face_occ = eye_occ or mouth_occ
        occ_type = "EYE_COVERED" if eye_occ else ("MOUTH_MASK" if mouth_occ else "NONE")
        return {
            **occlusion,
            "hand_mouth_occluded": False,
            "side_occluded": False,
            "face_occluded": face_occ,
            "occlusion_type": occ_type,
        }

    def enroll_employee(
        self,
        image_bgr: np.ndarray,
        employee_id: str,
        full_name: Optional[str] = None,
        department: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
        check_quality: Optional[bool] = None,
        reject_occlusion: Optional[bool] = None,
        prevent_duplicate: Optional[bool] = None,
        duplicate_threshold: Optional[float] = None,
        exclude_ids: Optional[List[str]] = None,
    ) -> FaceEnrollResponse:
        """
        Enrolls a new face profile for an employee/student with strict quality, occlusion & anti-duplicate checks.
        """
        eff_check_quality = bool(settings.KYC_STRICT_QUALITY if check_quality is None else check_quality)
        eff_reject_occ = bool(getattr(settings, "KYC_REJECT_OCCLUSION", True) if reject_occlusion is None else reject_occlusion)
        eff_prevent_dup = bool(getattr(settings, "KYC_PREVENT_DUPLICATE", True) if prevent_duplicate is None else prevent_duplicate)
        eff_dup_thresh = float(getattr(settings, "KYC_DUPLICATE_THRESHOLD", 0.70) if duplicate_threshold is None else duplicate_threshold)

        if image_bgr is None:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message="Ảnh đầu vào không hợp lệ.",
                face_detected=False,
                quality_passed=False,
                reason_code="INVALID_IMAGE",
                reasons=["Could not decode image"]
            )

        faces = self.detector.detect_faces(image_bgr)
        if len(faces) == 0:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message="Không phát hiện khuôn mặt trong ảnh.",
                face_detected=False,
                quality_passed=False,
                reason_code="FACE_NOT_FOUND",
                reasons=["FACE_NOT_FOUND: Vui lòng đưa khuôn mặt vào chính giữa khung hình."]
            )

        faces.sort(key=lambda f: f.bbox.width * f.bbox.height, reverse=True)

        if len(faces) > 1:
            largest_area = faces[0].bbox.width * faces[0].bbox.height
            second_area = faces[1].bbox.width * faces[1].bbox.height
            if largest_area < 3.0 * second_area:
                return FaceEnrollResponse(
                    success=False,
                    employee_id=employee_id,
                    message="Phát hiện nhiều hơn 1 khuôn mặt trong ảnh đăng ký.",
                    face_detected=True,
                    quality_passed=False,
                    reason_code="MULTIPLE_FACES",
                    reasons=["MULTIPLE_FACES: Chỉ được phép có duy nhất 1 người trong khung hình khi đăng ký eKYC."]
                )

        face = faces[0]

        if eff_check_quality and not face.quality.valid:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message="Ảnh khuôn mặt chưa đạt chuẩn chất lượng/ánh sáng.",
                face_detected=True,
                quality_passed=False,
                reason_code="QUALITY_FAILED",
                reasons=face.quality.reasons
            )

        if eff_reject_occ:
            occ = LivenessChecker.analyze_occlusion(image_bgr, face.landmarks, face.bbox)
            if occ.get("face_occluded"):
                return FaceEnrollResponse(
                    success=False,
                    employee_id=employee_id,
                    message="Phát hiện che mặt (khẩu trang / kính râm / tay che mặt). Vui lòng tháo bỏ vật che để đăng ký.",
                    face_detected=True,
                    quality_passed=False,
                    reason_code="FACE_OCCLUDED",
                    reasons=[f"FACE_OCCLUDED: {occ.get('occlusion_type', 'CHE_MAT')}"]
                )

        if str(getattr(settings, "LIVENESS_MODE", "OPENCV_MULTICUE")).upper() != "OFF":
            live_res = LivenessChecker.check_liveness(image_bgr, face.bbox, landmarks=face.landmarks)
            if not live_res.is_live:
                return FaceEnrollResponse(
                    success=False,
                    employee_id=employee_id,
                    message="Không đạt kiểm tra người thật (Liveness). Vui lòng không dùng ảnh chụp hoặc màn hình để đăng ký.",
                    face_detected=True,
                    quality_passed=False,
                    reason_code="SPOOF_DETECTED",
                    reasons=[f"SPOOF_DETECTED: Liveness score {live_res.score:.2f} < {settings.LIVENESS_THRESHOLD}"]
                )

        aligned_face = self.embedder.align_face(image_bgr, face)
        embedding = self.embedder.extract_embedding(aligned_face)

        if eff_prevent_dup and self.storage is not None:
            all_excl = [employee_id, *(exclude_ids or [])]
            dup = self.storage.find_duplicate_owner(embedding, exclude_ids=all_excl, threshold=eff_dup_thresh)
            if dup:
                pct = round(dup["similarity"] * 100, 1)
                return FaceEnrollResponse(
                    success=False,
                    employee_id=employee_id,
                    message=f"Phát hiện khuôn mặt trùng khớp ({pct}%) với hồ sơ đã đăng ký: {dup.get('full_name')} ({dup.get('employee_id')}).",
                    face_detected=True,
                    quality_passed=True,
                    reason_code="DUPLICATE_FACE_DETECTED",
                    duplicate_of=dup,
                    reasons=[f"DUPLICATE_FACE_DETECTED: Trùng khuôn mặt với {dup.get('full_name')} ({pct}%)"]
                )

        self.storage.save_face(
            employee_id=employee_id,
            embedding=embedding,
            full_name=full_name,
            department=department,
            image_path="",
            metadata=metadata
        )

        return FaceEnrollResponse(
            success=True,
            employee_id=employee_id,
            message=f"Đăng ký khuôn mặt thành công cho {full_name or employee_id}",
            face_detected=True,
            quality_passed=True,
            image_saved_path="",
            registered_angles=["straight"],
            embeddings={"straight": embedding.tolist() if hasattr(embedding, 'tolist') else list(embedding)},
            reasons=[]
        )

    def enroll_employee_multi_angle(
        self,
        images_dict: Dict[str, np.ndarray],
        employee_id: str,
        full_name: Optional[str] = None,
        department: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
        check_quality: Optional[bool] = None,
        require_straight: Optional[bool] = None,
        min_angles: Optional[int] = None,
        reject_occlusion: Optional[bool] = None,
        check_cross_angle: Optional[bool] = None,
        cross_angle_min_sim: Optional[float] = None,
        prevent_duplicate: Optional[bool] = None,
        duplicate_threshold: Optional[float] = None,
        exclude_ids: Optional[List[str]] = None,
    ) -> FaceEnrollResponse:
        """
        Enrolls multi-angle face embeddings strictly:
        - Enforces straight angle & minimum angle count (Admin configurable)
        - Enforces brightness / lighting asymmetry / blur / min face size (no unsafe fallback)
        - Rejects multiple faces & facial occlusion (mask, dark sunglasses, hand over mouth)
        - Verifies cross-angle identity consistency & prevents duplicate registration with another user
        """
        eff_check_quality = bool(getattr(settings, "KYC_STRICT_QUALITY", True) if check_quality is None else check_quality)
        eff_req_straight = bool(getattr(settings, "KYC_REQUIRE_STRAIGHT", True) if require_straight is None else require_straight)
        eff_min_angles = max(1, min(5, int(getattr(settings, "KYC_MIN_ANGLES", 5) if min_angles is None else min_angles)))
        eff_reject_occ = bool(getattr(settings, "KYC_REJECT_OCCLUSION", True) if reject_occlusion is None else reject_occlusion)
        eff_cross_check = bool(getattr(settings, "KYC_CHECK_CROSS_ANGLE", True) if check_cross_angle is None else check_cross_angle)
        eff_cross_sim = float(getattr(settings, "KYC_CROSS_ANGLE_MIN_SIM", 0.45) if cross_angle_min_sim is None else cross_angle_min_sim)
        eff_prevent_dup = bool(getattr(settings, "KYC_PREVENT_DUPLICATE", True) if prevent_duplicate is None else prevent_duplicate)
        eff_dup_thresh = float(getattr(settings, "KYC_DUPLICATE_THRESHOLD", 0.70) if duplicate_threshold is None else duplicate_threshold)

        valid_inputs = {k: v for k, v in (images_dict or {}).items() if v is not None and getattr(v, "size", 0) > 0}
        if not valid_inputs:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message="Chưa nhận được ảnh khuôn mặt hợp lệ nào để đăng ký.",
                face_detected=False,
                quality_passed=False,
                reason_code="MISSING_IMAGES",
                reasons=["MISSING_IMAGES: Vui lòng cung cấp ảnh khuôn mặt hợp lệ."]
            )

        if eff_req_straight and "straight" not in valid_inputs:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message="Bắt buộc phải có ảnh góc Chính diện (straight) để làm vector chuẩn danh tính.",
                face_detected=False,
                quality_passed=False,
                reason_code="MISSING_STRAIGHT_ANGLE",
                reasons=["MISSING_STRAIGHT_ANGLE: Thiếu ảnh góc Chính diện (1. Chính Diện)."]
            )

        if len(valid_inputs) < eff_min_angles:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message=f"Chưa đủ số góc bắt buộc: mới có {len(valid_inputs)}/{eff_min_angles} góc.",
                face_detected=False,
                quality_passed=False,
                reason_code="MISSING_REQUIRED_ANGLES",
                reasons=[f"MISSING_REQUIRED_ANGLES: Yêu cầu tối thiểu {eff_min_angles} góc khuôn mặt."]
            )

        from app.core.head_pose_3d import HeadPose3DEstimator

        embeddings_dict: Dict[str, np.ndarray] = {}
        all_reasons: List[str] = []
        rejected_angles: Dict[str, List[str]] = {}
        registered_angles: List[str] = []
        any_face_detected = False

        for angle_name, img_bgr in valid_inputs.items():
            angle_lbl = self._angle_label_vi(angle_name)
            angle_errors: List[str] = []

            faces = self.detector.detect_faces(img_bgr)
            if len(faces) == 0:
                msg = f"[{angle_lbl}] FACE_NOT_FOUND: Không phát hiện khuôn mặt trong ảnh."
                angle_errors.append(msg)
                all_reasons.append(msg)
                rejected_angles[angle_name] = angle_errors
                continue

            any_face_detected = True
            faces.sort(key=lambda f: f.bbox.width * f.bbox.height, reverse=True)

            if len(faces) > 1:
                largest_area = faces[0].bbox.width * faces[0].bbox.height
                second_area = faces[1].bbox.width * faces[1].bbox.height
                if largest_area < 3.0 * second_area:
                    msg = f"[{angle_lbl}] MULTIPLE_FACES: Phát hiện nhiều hơn 1 khuôn mặt trong khung hình."
                    angle_errors.append(msg)
                    all_reasons.append(msg)
                    rejected_angles[angle_name] = angle_errors
                    continue

            face = faces[0]

            if eff_check_quality and not face.quality.valid:
                for r in face.quality.reasons:
                    msg = f"[{angle_lbl}] {r}"
                    angle_errors.append(msg)
                    all_reasons.append(msg)

            pose_info = HeadPose3DEstimator.calculate_euler_angles(face.landmarks, face.bbox, image_shape=img_bgr.shape[:2])
            yaw_deg = float(pose_info.get("yaw_deg", 0.0))
            pitch_deg = float(pose_info.get("pitch_deg", 0.0))

            if eff_check_quality and angle_name == "straight":
                if abs(yaw_deg) > 20.0 or abs(pitch_deg) > 20.0:
                    msg = f"[{angle_lbl}] INVALID_STRAIGHT_POSE: Ảnh chính diện bị nghiêng quá mức (Yaw={yaw_deg:.1f}°, Pitch={pitch_deg:.1f}°)."
                    angle_errors.append(msg)
                    all_reasons.append(msg)

            if eff_reject_occ:
                raw_occ = LivenessChecker.analyze_occlusion(img_bgr, face.landmarks, face.bbox)
                eff_occ = self._filter_occlusion_for_pose(raw_occ, yaw_deg, pitch_deg)
                if angle_name == "straight":
                    eff_occ = raw_occ
                if eff_occ.get("face_occluded"):
                    msg = f"[{angle_lbl}] FACE_OCCLUDED: Phát hiện che mặt/vật lạ ({eff_occ.get('occlusion_type', 'OCCLUDED')}). Vui lòng tháo khẩu trang, kính râm hoặc bỏ tay khỏi mặt."
                    angle_errors.append(msg)
                    all_reasons.append(msg)

            if angle_name == "straight" and str(getattr(settings, "LIVENESS_MODE", "OPENCV_MULTICUE")).upper() != "OFF":
                live_res = LivenessChecker.check_liveness(img_bgr, face.bbox, landmarks=face.landmarks)
                if not live_res.is_live:
                    msg = f"[{angle_lbl}] SPOOF_DETECTED: Ảnh chính diện không vượt qua kiểm tra người thật (Liveness {live_res.score:.2f})."
                    angle_errors.append(msg)
                    all_reasons.append(msg)

            if angle_errors:
                rejected_angles[angle_name] = angle_errors
                continue

            aligned = self.embedder.align_face(img_bgr, face)
            vec = self.embedder.extract_embedding(aligned)
            embeddings_dict[angle_name] = vec
            registered_angles.append(angle_name)

        # Fail-closed when strict quality / occlusion rejects any angle or fails requirements
        if (eff_check_quality or eff_reject_occ) and rejected_angles:
            first_code = "QUALITY_OR_OCCLUSION_FAILED"
            joined = " ".join(all_reasons)
            if "FACE_OCCLUDED" in joined:
                first_code = "FACE_OCCLUDED"
            elif "MULTIPLE_FACES" in joined:
                first_code = "MULTIPLE_FACES"
            elif "LIGHTING_" in joined:
                first_code = "LIGHTING_QUALITY_FAILED"
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message=f"Có {len(rejected_angles)} góc ảnh chưa đạt tiêu chuẩn đăng ký eKYC: {', '.join(self._angle_label_vi(k) for k in rejected_angles.keys())}.",
                face_detected=any_face_detected,
                quality_passed=False,
                reason_code=first_code,
                rejected_angles=rejected_angles,
                reasons=all_reasons,
            )

        if eff_req_straight and "straight" not in embeddings_dict:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message="Không trích xuất được vector hợp lệ cho góc Chính diện (straight).",
                face_detected=any_face_detected,
                quality_passed=False,
                reason_code="MISSING_STRAIGHT_ANGLE",
                rejected_angles=rejected_angles,
                reasons=all_reasons or ["Thiếu vector góc Chính diện hợp lệ."],
            )

        if len(embeddings_dict) < eff_min_angles:
            return FaceEnrollResponse(
                success=False,
                employee_id=employee_id,
                message=f"Chỉ có {len(embeddings_dict)}/{eff_min_angles} góc đạt chuẩn. Vui lòng chụp lại các góc bị lỗi.",
                face_detected=any_face_detected,
                quality_passed=False,
                reason_code="INSUFFICIENT_VALID_ANGLES",
                rejected_angles=rejected_angles,
                reasons=all_reasons or [f"Cần tối thiểu {eff_min_angles} góc đạt chuẩn."],
            )

        # Cross-angle identity consistency verification (prevent mixing different people's photos)
        if eff_cross_check and len(embeddings_dict) >= 2:
            anchor_key = "straight" if "straight" in embeddings_dict else registered_angles[0]
            anchor_vec = np.array(embeddings_dict[anchor_key], dtype=np.float32)
            a_norm = np.linalg.norm(anchor_vec)
            if a_norm > 1e-6:
                anchor_unit = anchor_vec / a_norm
                inconsistent_msgs: List[str] = []
                for ang, vec in embeddings_dict.items():
                    if ang == anchor_key:
                        continue
                    v_arr = np.array(vec, dtype=np.float32)
                    v_norm = np.linalg.norm(v_arr)
                    if v_norm > 1e-6 and len(v_arr) == len(anchor_unit):
                        sim = float(np.clip(np.dot(anchor_unit, v_arr / v_norm), 0.0, 1.0))
                        if sim < eff_cross_sim:
                            ang_lbl = self._angle_label_vi(ang)
                            msg = f"[{ang_lbl}] INCONSISTENT_ANGLES: Độ khớp với góc {self._angle_label_vi(anchor_key)} chỉ đạt {sim*100:.1f}% (yêu cầu >= {eff_cross_sim*100:.0f}%)."
                            inconsistent_msgs.append(msg)
                            rejected_angles[ang] = rejected_angles.get(ang, []) + [msg]
                if inconsistent_msgs:
                    return FaceEnrollResponse(
                        success=False,
                        employee_id=employee_id,
                        message="Các góc khuôn mặt không đồng nhất danh tính (nghi vấn ghép ảnh người khác). Vui lòng tự quét lại cùng 1 người.",
                        face_detected=True,
                        quality_passed=False,
                        reason_code="INCONSISTENT_ANGLES",
                        rejected_angles=rejected_angles,
                        reasons=inconsistent_msgs,
                    )

        # Anti-duplicate enrollment check against OTHER enrolled students/users
        if eff_prevent_dup and self.storage is not None:
            all_excl = [employee_id, *(exclude_ids or [])]
            probe_vecs: List[np.ndarray] = []
            if "straight" in embeddings_dict:
                probe_vecs.append(np.array(embeddings_dict["straight"], dtype=np.float32))
            avg_vec = np.mean([np.array(v, dtype=np.float32) for v in embeddings_dict.values()], axis=0)
            norm = np.linalg.norm(avg_vec)
            if norm > 1e-6:
                probe_vecs.append(avg_vec / norm)

            for p_vec in probe_vecs:
                dup = self.storage.find_duplicate_owner(p_vec, exclude_ids=all_excl, threshold=eff_dup_thresh)
                if dup:
                    pct = round(dup["similarity"] * 100, 1)
                    return FaceEnrollResponse(
                        success=False,
                        employee_id=employee_id,
                        message=f"Từ chối đăng ký: Khuôn mặt này đã được đăng ký cho tài khoản khác — {dup.get('full_name')} (độ khớp {pct}%).",
                        face_detected=True,
                        quality_passed=True,
                        reason_code="DUPLICATE_FACE_DETECTED",
                        duplicate_of=dup,
                        reasons=[f"DUPLICATE_FACE_DETECTED: Trùng khuôn mặt với {dup.get('full_name')} ({dup.get('employee_id')}, khớp {pct}%)"],
                    )

        # Save all validated vectors to Storage (JSON Vector DB + MongoDB)
        self.storage.save_face_multi_angle(
            employee_id=employee_id,
            embeddings=embeddings_dict,
            full_name=full_name,
            department=department,
            image_paths={},
            metadata=metadata
        )

        serializable_embeddings = {
            k: (v.tolist() if hasattr(v, 'tolist') else list(v))
            for k, v in embeddings_dict.items()
        }

        return FaceEnrollResponse(
            success=True,
            employee_id=employee_id,
            message=f"Đăng ký thành công {len(registered_angles)} góc khuôn mặt đạt chuẩn ({', '.join(registered_angles)}) cho {full_name or employee_id}",
            face_detected=True,
            quality_passed=True,
            image_saved_path="",
            registered_angles=registered_angles,
            embeddings=serializable_embeddings,
            reasons=all_reasons
        )

    def recognize_face(
        self,
        image_bgr: np.ndarray,
        threshold: float = settings.SIMILARITY_THRESHOLD,
        check_liveness: bool = True,
        check_quality: bool = True
    ) -> FaceRecognizeResponse:
        """
        1:N Search - Identifies who is in the image against all enrolled profiles.
        """
        if image_bgr is None:
            return FaceRecognizeResponse(
                matched=False,
                similarity=0.0,
                threshold=threshold,
                liveness_passed=False,
                liveness_score=0.0,
                reasons=["Could not decode image"]
            )

        # 1. Detect faces
        faces = self.detector.detect_faces(image_bgr)
        if len(faces) == 0:
            return FaceRecognizeResponse(
                matched=False,
                similarity=0.0,
                threshold=threshold,
                liveness_passed=False,
                liveness_score=0.0,
                reasons=["FACE_NOT_FOUND: No face detected."]
            )

        # Sort faces by area descending (largest first)
        faces.sort(key=lambda f: f.bbox.width * f.bbox.height, reverse=True)

        # If multiple faces exist, check if the largest face is the dominant foreground subject
        if len(faces) > 1:
            largest_area = faces[0].bbox.width * faces[0].bbox.height
            second_area = faces[1].bbox.width * faces[1].bbox.height
            if largest_area < 2.5 * second_area:
                return FaceRecognizeResponse(
                    matched=False,
                    similarity=0.0,
                    threshold=threshold,
                    liveness_passed=False,
                    liveness_score=0.0,
                    reasons=["MULTIPLE_FACES: Multiple subjects detected in frame. Please ensure only 1 person is centered."]
                )

        face = faces[0]

        # 2. Quality Check
        if check_quality and not face.quality.valid:
            return FaceRecognizeResponse(
                matched=False,
                similarity=0.0,
                threshold=threshold,
                liveness_passed=False,
                liveness_score=0.0,
                candidates=[],
                reasons=list(face.quality.reasons) or ["QUALITY_FAILED: Ảnh khuôn mặt chưa đạt chuẩn chất lượng."],
                face_box=face.bbox,
            )

        # 3. Liveness Check
        liveness_passed = True
        liveness_score = 1.0
        reasons = []

        if check_liveness:
            liveness = LivenessChecker.check_liveness(image_bgr, face.bbox, landmarks=face.landmarks)
            liveness_score = liveness.score
            liveness_passed = liveness.is_live
            if not liveness_passed:
                reasons.append(f"SPOOF_DETECTED: Liveness check failed (Score: {liveness_score:.2f}/{settings.LIVENESS_THRESHOLD})")

        # 4. Align & Extract Embedding
        aligned_face = self.embedder.align_face(image_bgr, face)
        query_embedding = self.embedder.extract_embedding(aligned_face)

        # 5. Search in storage
        candidates = self.storage.search_similar_faces(query_embedding, top_k=5, threshold=threshold)

        if not candidates:
            return FaceRecognizeResponse(
                matched=False,
                similarity=0.0,
                threshold=threshold,
                liveness_passed=liveness_passed,
                liveness_score=liveness_score,
                candidates=[],
                reasons=reasons or ["NO_MATCH: No matching employee in database."],
                face_box=face.bbox
            )

        best_match = candidates[0]
        is_matched = (best_match.similarity >= threshold) and liveness_passed

        if not is_matched and best_match.similarity < threshold:
            reasons.append("Khuôn mặt không khớp với dữ liệu đã đăng ký!")

        return FaceRecognizeResponse(
            matched=is_matched,
            employee_id=best_match.employee_id if is_matched else None,
            full_name=best_match.full_name if is_matched else None,
            similarity=best_match.similarity,
            threshold=threshold,
            liveness_passed=liveness_passed,
            liveness_score=liveness_score,
            candidates=candidates,
            reasons=reasons,
            face_box=face.bbox
        )

    def verify_employee(
        self,
        image_bgr: np.ndarray,
        employee_id: str,
        threshold: float = settings.SIMILARITY_THRESHOLD,
        check_liveness: bool = True,
        check_quality: bool = True
    ) -> FaceVerifyResponse:
        """
        1:1 Verification - Verifies if the image matches a claimed employee_id.
        """
        profile = self.storage.get_face(employee_id)
        if not profile:
            return FaceVerifyResponse(
                matched=False,
                employee_id=employee_id,
                similarity=0.0,
                threshold=threshold,
                liveness_passed=False,
                liveness_score=0.0,
                reasons=[f"EMPLOYEE_NOT_ENROLLED: Employee ID '{employee_id}' has not registered face data."]
            )

        # Enforce strict minimum threshold
        effective_threshold = max(float(threshold or 0.68), 0.68)

        # Detect face ONCE and reuse across liveness, occlusion, 1:1 matching, and 1:N anti-impersonation
        faces = self.detector.detect_faces(image_bgr)
        if len(faces) == 0:
            return FaceVerifyResponse(
                matched=False,
                employee_id=employee_id,
                full_name=profile.get("full_name"),
                similarity=0.0,
                threshold=effective_threshold,
                liveness_passed=False,
                liveness_score=0.0,
                reasons=["FACE_NOT_FOUND: Không phát hiện thấy khuôn mặt trong khung hình."]
            )

        faces.sort(key=lambda f: f.bbox.width * f.bbox.height, reverse=True)
        if len(faces) > 1:
            largest_area = faces[0].bbox.width * faces[0].bbox.height
            second_area = faces[1].bbox.width * faces[1].bbox.height
            if largest_area < 2.5 * second_area:
                return FaceVerifyResponse(
                    matched=False,
                    verified=False,
                    employee_id=employee_id,
                    full_name=profile.get("full_name"),
                    similarity=0.0,
                    threshold=effective_threshold,
                    liveness_passed=False,
                    liveness_score=0.0,
                    reason_code="MULTIPLE_FACES",
                    reasons=["MULTIPLE_FACES: Phát hiện nhiều hơn 1 khuôn mặt trong khung hình xác thực."]
                )

        primary_face = faces[0]
        if check_quality and not primary_face.quality.valid:
            return FaceVerifyResponse(
                matched=False,
                verified=False,
                employee_id=employee_id,
                full_name=profile.get("full_name"),
                similarity=0.0,
                threshold=effective_threshold,
                liveness_passed=False,
                liveness_score=0.0,
                reason_code="QUALITY_FAILED",
                reasons=list(primary_face.quality.reasons) or ["QUALITY_FAILED: Chất lượng ảnh xác thực chưa đạt chuẩn."],
                face_box=primary_face.bbox,
            )

        aligned = self.embedder.align_face(image_bgr, primary_face)

        # Multi-angle similarity match
        vectors = self.storage.get_face_vectors(employee_id)
        if not vectors:
            return FaceVerifyResponse(
                matched=False,
                employee_id=employee_id,
                full_name=profile.get("full_name"),
                similarity=0.0,
                threshold=effective_threshold,
                liveness_passed=False,
                liveness_score=0.0,
                reasons=[f"EMPLOYEE_NOT_ENROLLED: Tài khoản '{employee_id}' chưa có dữ liệu vector khuôn mặt."]
            )

        best_sim = 0.0
        best_angle = "straight"
        sim_straight = 0.0

        for angle_name, db_vec in vectors:
            query_vec_for_db = self.embedder.extract_for_db_vector(aligned, db_vec)
            sim = self.embedder.compute_similarity(query_vec_for_db, db_vec)
            if angle_name == "straight":
                sim_straight = sim
            if sim > best_sim:
                best_sim = sim
                best_angle = angle_name

        # Analyze occlusion & liveness ONCE using primary_face
        occlusion = LivenessChecker.analyze_occlusion(
            image_bgr,
            landmarks=primary_face.landmarks,
            bbox=primary_face.bbox,
        )

        liveness_passed = True
        liveness_score = 1.0
        if check_liveness:
            live_check = LivenessChecker.check_liveness(
                image_bgr,
                primary_face.bbox,
                landmarks=primary_face.landmarks,
            )
            liveness_passed = bool(live_check.is_live)
            liveness_score = float(live_check.score)

        # Strict Matching Rule:
        is_legacy = any((v >= 0).all() for _, v in vectors)
        req_threshold = 0.72 if is_legacy else effective_threshold

        # Single 1:N search for both twin ambiguity and anti-impersonation check
        ambiguous_twin = False
        twin_candidate_id = None
        own_identifiers = {str(employee_id), str(profile.get("employee_id") or "")}
        if profile.get("email"):
            own_identifiers.add(str(profile.get("email")))

        top_candidates = []
        if self.storage is not None:
            try:
                query_vec = self.embedder.extract_embedding(aligned)
                top_candidates = self.storage.search_similar_faces(
                    query_vec,
                    top_k=5,
                    threshold=max(0.45, getattr(settings, "GREY_ZONE_MIN_SIMILARITY", 0.52)),
                )
                twin_margin = float(getattr(settings, "TWIN_AMBIGUOUS_MARGIN", 0.05))
                for cand in top_candidates:
                    cid = str(cand.employee_id)
                    if cid not in own_identifiers:
                        if best_sim >= req_threshold and abs(float(cand.similarity) - float(best_sim)) < twin_margin:
                            ambiguous_twin = True
                            twin_candidate_id = cid
                        break
            except Exception:
                top_candidates = []

        # Synthesize rec_res equivalent from single 1:N pass
        best_1n = top_candidates[0] if top_candidates else None
        rec_matched = bool(best_1n and float(best_1n.similarity) >= effective_threshold and liveness_passed)
        rec_emp_id = best_1n.employee_id if rec_matched else None
        rec_full_name = best_1n.full_name if rec_matched else None
        rec_similarity = float(best_1n.similarity) if best_1n else 0.0

        # Anti-impersonation: If camera face was recognized as another enrolled person with clearly higher confidence
        twin_margin = float(getattr(settings, "TWIN_AMBIGUOUS_MARGIN", 0.05))
        if (
            rec_matched
            and rec_emp_id
            and str(rec_emp_id) not in own_identifiers
            and not occlusion.get("mouth_occluded")
            and (rec_similarity - float(best_sim) >= twin_margin or float(best_sim) < req_threshold)
        ):
            other_name = rec_full_name or rec_emp_id
            return FaceVerifyResponse(
                matched=False,
                verified=False,
                employee_id=employee_id,
                full_name=profile.get("full_name"),
                similarity=round(best_sim, 4),
                threshold=effective_threshold,
                matched_angle=best_angle,
                liveness_passed=liveness_passed,
                liveness_score=liveness_score,
                reason_code="IMPERSONATION_BLOCKED",
                ambiguous_twin=False,
                twin_candidate_id=str(rec_emp_id),
                occlusion=occlusion,
                reasons=[f"IMPERSONATION_BLOCKED: Phát hiện khuôn mặt của người khác ({other_name}). Hệ thống từ chối vào thi hộ."],
                face_box=primary_face.bbox
            )

        is_matched = (best_sim >= req_threshold) and liveness_passed and (not occlusion.get("eye_occluded"))
        reasons = []

        if occlusion.get("eye_occluded"):
            reason_code = "EYE_OCCLUDED"
            is_matched = False
            reasons.append("Vui lòng tháo kính râm hoặc bỏ vật che vùng mắt khi check-in.")
        elif occlusion.get("mouth_occluded") and best_sim < req_threshold:
            reason_code = "MOUTH_OCCLUDED"
            reasons.append("Vui lòng tháo khẩu trang hoặc bỏ tay che miệng khi check-in.")
        elif not liveness_passed:
            reason_code = "LIVENESS_FAILED"
            reasons.append("Không đạt kiểm tra người thật (liveness check).")
        elif ambiguous_twin:
            reason_code = "TWIN_AMBIGUITY"
            reasons.append("Phát hiện độ tương đồng sát nhau giữa 2 hồ sơ (nghi vấn song sinh). Cần Giám thị đối chiếu lớp 2.")
        elif is_matched:
            reason_code = "MATCHED"
        elif best_sim >= getattr(settings, "GREY_ZONE_MIN_SIMILARITY", 0.52):
            reason_code = "GREY_ZONE_MATCH"
            reasons.append(f"Điểm tương đồng vùng xám ({best_sim:.2f}). Cần thử lại hoặc Giám thị xác nhận.")
        else:
            reason_code = "FACE_MISMATCH"
            reasons.append(f"Khuôn mặt không khớp với tài khoản '{profile.get('full_name') or employee_id}'.")

        return FaceVerifyResponse(
            matched=is_matched,
            verified=is_matched,
            employee_id=employee_id,
            full_name=profile.get("full_name"),
            similarity=round(best_sim, 4),
            threshold=req_threshold,
            matched_angle=best_angle,
            liveness_passed=liveness_passed,
            liveness_score=liveness_score,
            reason_code=reason_code,
            ambiguous_twin=ambiguous_twin,
            twin_candidate_id=twin_candidate_id,
            occlusion=occlusion,
            reasons=reasons,
            face_box=primary_face.bbox
        )

    def detect_face_action(self, image_bgr: np.ndarray, identify: bool = False) -> Dict[str, Any]:
        """
        Realtime tracking of facial bounding box, 5 landmarks, head pose (yaw/pitch), and eye blinks.
        Identity recognition via ArcFace is disabled by default during tracking to save 80% CPU.
        """
        if image_bgr is None:
            return {"face_detected": False}

        faces = self.detector.detect_faces(image_bgr)
        if not faces:
            return {"face_detected": False}

        # Select primary dominant face
        faces.sort(key=lambda f: f.bbox.width * f.bbox.height, reverse=True)
        face = faces[0]

        # Pose & Eye state analysis
        from app.core.head_pose_3d import HeadPose3DEstimator
        pose_info = HeadPose3DEstimator.calculate_euler_angles(face.landmarks, face.bbox, image_shape=image_bgr.shape[:2])
        eye_info = LivenessChecker.analyze_eye_state(image_bgr, face.landmarks, face.bbox)
        liveness = LivenessChecker.check_liveness(image_bgr, face.bbox, landmarks=face.landmarks)
        raw_occ = LivenessChecker.analyze_occlusion(image_bgr, face.landmarks, face.bbox)
        ear_accessory = LivenessChecker.detect_ear_accessory(image_bgr, face.landmarks, face.bbox)
        occlusion = self._filter_occlusion_for_pose(
            raw_occ,
            float(pose_info.get("yaw_deg", 0.0)),
            float(pose_info.get("pitch_deg", 0.0)),
        )

        combined_pose = {
            "pose": pose_info["pose"],
            "yaw_deg": pose_info.get("yaw_deg", 0.0),
            "pitch_deg": pose_info.get("pitch_deg", 0.0),
            "roll_deg": pose_info.get("roll_deg", 0.0),
            "yaw_ratio": round(pose_info.get("yaw_deg", 0.0) / 45.0, 3),
            "pitch_ratio": round(pose_info.get("pitch_deg", 0.0) / 45.0, 3),
            "vert_ratio": pose_info.get("vert_ratio", 1.4),
            "severity": pose_info.get("severity", "NONE"),
            "confidence": pose_info.get("confidence", 1.0),
            "penalty_suggestion": pose_info.get("penalty_suggestion", 0),
            "blink_detected": eye_info["blink_detected"],
            "eye_open_score": eye_info["eye_open_score"]
        }

        # Analyze poses for secondary faces if any
        all_poses = [combined_pose]
        if len(faces) > 1:
            for extra_face in faces[1:4]: # limit to top 3 extra faces to save CPU
                extra_pose = LivenessChecker.estimate_head_pose(extra_face.landmarks, extra_face.bbox)
                all_poses.append({
                    "pose": extra_pose.get("pose", "UNKNOWN"),
                    "yaw_deg": extra_pose.get("yaw_deg", 0.0),
                    "pitch_deg": extra_pose.get("pitch_deg", 0.0),
                    "severity": extra_pose.get("severity", "NONE")
                })

        # Real-time identification per request (no process-global cache to prevent cross-user identity bleed)
        identity = {
            "matched": False,
            "employee_id": None,
            "full_name": None,
            "similarity": 0.0
        }

        if identify and len(self.storage.profiles) > 0:
            try:
                aligned = self.embedder.align_face(image_bgr, face)
                query_vec = self.embedder.extract_embedding(aligned)
                candidates = self.storage.search_similar_faces(query_vec, top_k=1, threshold=settings.SIMILARITY_THRESHOLD)
                if candidates:
                    best = candidates[0]
                    is_match = best.similarity >= settings.SIMILARITY_THRESHOLD
                    identity = {
                        "matched": is_match,
                        "employee_id": best.employee_id if is_match else None,
                        "full_name": best.full_name if is_match else None,
                        "similarity": best.similarity
                    }
            except Exception:
                pass

        return {
            "face_detected": True,
            "num_faces": len(faces),
            "bbox": face.bbox.model_dump() if hasattr(face.bbox, 'model_dump') else face.bbox.dict(),
            "landmarks": (face.landmarks.model_dump() if hasattr(face.landmarks, 'model_dump') else face.landmarks.dict()) if face.landmarks else None,
            "pose": combined_pose,
            "all_poses": all_poses,
            "quality": face.quality.model_dump() if hasattr(face.quality, 'model_dump') else face.quality.dict(),
            "liveness_score": liveness.score,
            "occlusion": occlusion,
            "ear_accessory": ear_accessory,
            "identity": identity
        }

    def extract_single_embedding(self, image_bgr: np.ndarray) -> Dict[str, Any]:
        """Extracts a normalized 512-D ArcFace embedding from a single frame (used for temporary Session Anchor)."""
        if image_bgr is None:
            return {"success": False, "error": "INVALID_IMAGE", "message": "Ảnh đầu vào không hợp lệ."}

        faces = self.detector.detect_faces(image_bgr)
        if not faces:
            return {"success": False, "error": "NO_FACE", "message": "Không tìm thấy khuôn mặt trong ảnh."}

        faces.sort(key=lambda f: f.bbox.width * f.bbox.height, reverse=True)
        primary_face = faces[0]

        liveness = LivenessChecker.check_liveness(image_bgr, primary_face.bbox, landmarks=primary_face.landmarks)
        if str(getattr(settings, "LIVENESS_MODE", "OPENCV_MULTICUE")).upper() != "OFF" and not liveness.is_live:
            return {
                "success": False,
                "error": "SPOOF_DETECTED",
                "message": "Ảnh không vượt qua kiểm tra người thật (Liveness) để tạo vector neo phiên.",
                "liveness_passed": False,
                "liveness_score": float(liveness.score),
            }

        aligned = self.embedder.align_face(image_bgr, primary_face)
        vec = self.embedder.extract_embedding(aligned)
        norm = float(np.linalg.norm(vec))
        if norm > 0:
            vec = vec / norm

        return {
            "success": True,
            "embedding": [round(float(x), 6) for x in vec],
            "dim": int(len(vec)),
            "liveness_passed": bool(liveness.is_live),
            "liveness_score": float(liveness.score),
        }

    def analyze_proctor_frame(
        self,
        image_bgr: np.ndarray,
        expected_student_id: Optional[str] = None,
        staff_ids: Optional[list] = None,
        deployment_mode: str = "LAB_PC",
        enable_liveness: bool = True,
        liveness_mode: Optional[str] = None,
        enable_pose: bool = True,
        enable_face_verify: bool = True,
        enable_occlusion: bool = True,
        enable_eye_gaze: bool = True,
        config_overrides: Optional[Dict[str, Any]] = None,
        anchor_embedding: Optional[list] = None,
        candidate_ids: Optional[list] = None,
    ) -> Dict[str, Any]:
        """
        Specialized exam proctoring frame analyzer:
        1. Detects face count with Stage 1 spatial filter (seated background peers) & Stage 2 Staff Whitelist crop matching
        2. Evaluates 3D solvePnP head pose (yaw/pitch/roll), occlusion (mask/sunglasses/hand/side), eye gaze, and liveness
        3. Performs direct 1:1 identity verification against stored KYC or Force Check-in Session Anchor
        """
        cfg = config_overrides if isinstance(config_overrides, dict) else {}
        if image_bgr is None:
            return {
                "face_detected": False,
                "num_faces": 0,
                "raw_num_faces": 0,
                "violations": ["NO_FACE"],
                "severity": "MEDIUM",
                "suggested_penalty": 10,
                "message": "Không tìm thấy khuôn mặt trong khung hình."
            }

        faces = self.detector.detect_faces(image_bgr)
        if not faces:
            return {
                "face_detected": False,
                "num_faces": 0,
                "raw_num_faces": 0,
                "violations": ["NO_FACE"],
                "severity": "MEDIUM",
                "suggested_penalty": 10,
                "result": {"face_detected": False, "num_faces": 0},
                "message": "Thí sinh đã rời khỏi khung hình hoặc bị che khuất."
            }

        faces.sort(key=lambda f: f.bbox.width * f.bbox.height, reverse=True)
        primary_face = faces[0]
        primary_area = max(1.0, float(primary_face.bbox.width * primary_face.bbox.height))
        primary_height = max(1.0, float(primary_face.bbox.height))

        from app.core.head_pose_3d import HeadPose3DEstimator
        pose_info = HeadPose3DEstimator.calculate_euler_angles(
            primary_face.landmarks,
            primary_face.bbox,
            image_shape=image_bgr.shape[:2],
            thresholds={
                "yaw_safe_deg": cfg.get("yawSafeDeg"),
                "yaw_suspicious_deg": cfg.get("yawSuspiciousDeg"),
                "pitch_look_down_deg": cfg.get("pitchLookDownDeg"),
                "pitch_phone_down_deg": cfg.get("pitchPhoneDownDeg"),
            },
        )
        eye_info = LivenessChecker.analyze_eye_state(image_bgr, primary_face.landmarks, primary_face.bbox)
        occlusion = LivenessChecker.analyze_occlusion(
            image_bgr,
            primary_face.landmarks,
            primary_face.bbox,
            asymmetry_threshold=cfg.get("occlusionAsymmetryThreshold"),
        )
        effective_liveness_mode = "OFF" if not enable_liveness else (liveness_mode or getattr(settings, "LIVENESS_MODE", "OPENCV_MULTICUE"))
        liveness = LivenessChecker.check_liveness(
            image_bgr,
            primary_face.bbox,
            landmarks=primary_face.landmarks,
            mode=effective_liveness_mode,
            threshold=cfg.get("livenessThreshold"),
        )
        eye_gaze = (
            LivenessChecker.analyze_eye_gaze(
                image_bgr,
                primary_face.landmarks,
                primary_face.bbox,
                pose_info=pose_info,
                occlusion_info=occlusion,
                eye_info=eye_info,
                gaze_h_thresh=cfg.get("gazeHorizontalThreshold"),
                gaze_v_thresh=cfg.get("gazeVerticalDownThreshold"),
            )
            if enable_eye_gaze
            else {"gaze_away": False, "direction": "CENTER", "gaze_x": 0.0, "gaze_y": 0.0, "confidence": 0.0, "skipped_reason": "disabled"}
        )

        combined_pose = {
            "pose": pose_info["pose"],
            "yaw_deg": pose_info.get("yaw_deg", 0.0),
            "pitch_deg": pose_info.get("pitch_deg", 0.0),
            "roll_deg": pose_info.get("roll_deg", 0.0),
            "yaw_ratio": round(pose_info.get("yaw_deg", 0.0) / 45.0, 3),
            "pitch_ratio": round(pose_info.get("pitch_deg", 0.0) / 45.0, 3),
            "vert_ratio": pose_info.get("vert_ratio", 1.4),
            "severity": pose_info.get("severity", "NONE"),
            "confidence": pose_info.get("confidence", 1.0),
            "penalty_suggestion": pose_info.get("penalty_suggestion", 0),
            "blink_detected": eye_info["blink_detected"],
            "eye_open_score": eye_info["eye_open_score"],
            "eye_gaze": eye_gaze,
            "method": pose_info.get("method", "solvepnp_3d"),
        }

        # Stage 1 & Stage 2 Multiple-Face Filtering
        mode_upper = str(deployment_mode or "LAB_PC").upper()
        home_ratio_default = float(cfg.get("minSecondaryFaceRatioHome") or getattr(settings, "MIN_SECONDARY_FACE_RATIO_HOME", 0.15))
        room_ratio_default = float(cfg.get("minSecondaryFaceRatioRoom") or getattr(settings, "MIN_SECONDARY_FACE_RATIO_ROOM", 0.25))
        min_area_ratio = home_ratio_default if mode_upper == "ONLINE_EXAM" else room_ratio_default
        min_height_ratio = float(getattr(settings, "MIN_SECONDARY_HEIGHT_RATIO", 0.45))
        staff_id_list = [str(s).strip() for s in (staff_ids or []) if s]

        staff_vectors = []
        if len(faces) > 1 and staff_id_list and self.storage is not None:
            for sid in staff_id_list:
                try:
                    vecs = self.storage.get_face_vectors(sid)
                    for _, svec in vecs:
                        staff_vectors.append((sid, svec))
                except Exception:
                    pass

        all_poses = [combined_pose]
        ignored_background_faces = 0
        matched_staff_faces = 0
        matched_staff_ids = []
        valid_foreground_strangers = 0

        for extra_face in faces[1:]:
            sec_area = float(extra_face.bbox.width * extra_face.bbox.height)
            area_ratio = sec_area / primary_area
            height_ratio = float(extra_face.bbox.height) / primary_height

            # Stage 1: Spatial scale filter ignores distant seated classmates or far passersby
            if area_ratio < min_area_ratio or height_ratio < min_height_ratio:
                ignored_background_faces += 1
                continue

            # Stage 2: Crop & align this secondary face individually against Staff Whitelist
            is_authorized_staff = False
            if staff_vectors:
                try:
                    sec_aligned = self.embedder.align_face(image_bgr, extra_face)
                    sec_vec = None
                    best_staff_sim = 0.0
                    best_sid = None
                    staff_thresh = max(0.60, float(settings.SIMILARITY_THRESHOLD) - 0.05)
                    for sid, svec in staff_vectors:
                        qvec = self.embedder.extract_for_db_vector(sec_aligned, svec)
                        sim = float(self.embedder.compute_similarity(qvec, svec))
                        if sim > best_staff_sim:
                            best_staff_sim = sim
                            best_sid = sid
                    if best_staff_sim >= staff_thresh:
                        is_authorized_staff = True
                        matched_staff_faces += 1
                        if best_sid:
                            matched_staff_ids.append(best_sid)
                except Exception:
                    pass

            if is_authorized_staff:
                continue

            valid_foreground_strangers += 1
            if len(all_poses) < 4:
                extra_pose = HeadPose3DEstimator.calculate_euler_angles(
                    extra_face.landmarks,
                    extra_face.bbox,
                    image_shape=image_bgr.shape[:2],
                )
                all_poses.append({
                    "pose": extra_pose.get("pose", "UNKNOWN"),
                    "yaw_deg": extra_pose.get("yaw_deg", 0.0),
                    "pitch_deg": extra_pose.get("pitch_deg", 0.0),
                    "severity": extra_pose.get("severity", "NONE"),
                })

        filtered_num_faces = 1 + valid_foreground_strangers
        violations = []
        severity = "NONE"
        suggested_penalty = 0

        if valid_foreground_strangers > 0:
            violations.append("MULTIPLE_FACES")
            severity = "HIGH"
            suggested_penalty += 15

        if enable_pose:
            pose_type = pose_info.get("pose", "STRAIGHT")
            pose_penalty = pose_info.get("penalty_suggestion", 0)
            if pose_type == "PHONE_LOOK_DOWN":
                violations.append("HEAD_POSE_PHONE")
                if severity not in ("HIGH", "CRITICAL"):
                    severity = "MEDIUM"
                suggested_penalty += max(10, pose_penalty)
            elif pose_type in ("SUSPICIOUS_SIDE_LEFT", "SUSPICIOUS_SIDE_RIGHT"):
                violations.append("SUSPICIOUS_SIDE")
                if severity not in ("HIGH", "CRITICAL"):
                    severity = "MEDIUM"
                suggested_penalty += max(10, pose_penalty)
            elif pose_type in ("TURN_LEFT", "TURN_RIGHT", "LOOK_UP", "LOOK_DOWN"):
                violations.append("LOOK_AWAY")
                if severity == "NONE":
                    severity = "LOW"
                suggested_penalty += max(5, pose_penalty)

        if enable_eye_gaze and eye_gaze.get("gaze_away"):
            violations.append("EYE_GAZE_AWAY")
            if severity == "NONE":
                severity = "LOW"
            suggested_penalty += 5

        face_occluded = bool(occlusion.get("face_occluded") or occlusion.get("mouth_occluded") or occlusion.get("eye_occluded"))
        ear_accessory = LivenessChecker.detect_ear_accessory(image_bgr, primary_face.landmarks, primary_face.bbox)
        if enable_occlusion and face_occluded:
            violations.append("FACE_OCCLUDED")
        if ear_accessory.get("detected"):
            violations.append("EARPHONE_DETECTED")
            if severity not in ("HIGH", "CRITICAL"):
                severity = "MEDIUM"
            suggested_penalty += 5

        # Continuous anti-spoof check (only trigger when liveness enabled & not caused by glare/mask occlusion)
        if (
            enable_liveness
            and str(effective_liveness_mode).upper() != "OFF"
            and not liveness.is_live
            and not occlusion.get("glasses_glare_detected")
            and not face_occluded
        ):
            violations.append("SPOOF_DETECTED")
            severity = "CRITICAL"
            suggested_penalty = max(suggested_penalty, 30)

        # Direct 1:1 Identity Verification (prevents shared cache bleed & mask false impersonation)
        cont_verify_thresh = float(cfg.get("continuousVerifyThreshold") or getattr(settings, "CONTINUOUS_VERIFY_THRESHOLD", 0.56))
        imp_alert_thresh = float(cfg.get("impersonationAlertThreshold") or getattr(settings, "IMPERSONATION_ALERT_THRESHOLD", 0.50))
        identity = {
            "matched": False,
            "employee_id": None,
            "full_name": None,
            "similarity": 0.0,
            "status": "SKIPPED",
            "occluded": face_occluded,
        }

        has_anchor = bool(anchor_embedding and len(anchor_embedding) > 0)
        lookup_ids = []
        if expected_student_id:
            lookup_ids.append(str(expected_student_id).strip())
        if candidate_ids:
            for cid in candidate_ids:
                s = str(cid).strip()
                if s and s not in lookup_ids:
                    lookup_ids.append(s)

        if enable_face_verify and (has_anchor or lookup_ids):
            if face_occluded:
                identity["status"] = "FACE_OCCLUDED"
            else:
                try:
                    primary_aligned = self.embedder.align_face(image_bgr, primary_face)
                    if has_anchor:
                        anchor_vec = np.asarray(anchor_embedding, dtype=np.float32)
                        q_vec = self.embedder.extract_for_db_vector(primary_aligned, anchor_vec)
                        sim = float(self.embedder.compute_similarity(q_vec, anchor_vec))
                        identity["employee_id"] = expected_student_id or "SESSION_ANCHOR"
                        identity["similarity"] = round(sim, 4)
                        if sim >= cont_verify_thresh:
                            identity["matched"] = True
                            identity["status"] = "ANCHOR_MATCHED"
                        elif sim < imp_alert_thresh:
                            identity["status"] = "IMPERSONATION_DETECTED"
                            violations.append("IMPERSONATION_DETECTED")
                            severity = "CRITICAL"
                            suggested_penalty = max(suggested_penalty, 50)
                        else:
                            identity["status"] = "LOW_CONFIDENCE"
                    else:
                        student_vectors = []
                        if self.storage is not None:
                            for cid in lookup_ids:
                                try:
                                    vecs = self.storage.get_face_vectors(cid)
                                    if vecs:
                                        student_vectors.extend(vecs)
                                except Exception:
                                    pass
                        if not student_vectors:
                            identity["status"] = "UNENROLLED_SKIPPED"
                        else:
                            best_sim = 0.0
                            for _, svec in student_vectors:
                                q_vec = self.embedder.extract_for_db_vector(primary_aligned, svec)
                                sim = float(self.embedder.compute_similarity(q_vec, svec))
                                if sim > best_sim:
                                    best_sim = sim
                            identity["employee_id"] = expected_student_id
                            identity["similarity"] = round(best_sim, 4)
                            if best_sim >= cont_verify_thresh:
                                identity["matched"] = True
                                identity["status"] = "MATCHED"
                            elif best_sim < imp_alert_thresh:
                                identity["status"] = "IMPERSONATION_DETECTED"
                                violations.append("IMPERSONATION_DETECTED")
                                severity = "CRITICAL"
                                suggested_penalty = max(suggested_penalty, 50)
                            else:
                                identity["status"] = "LOW_CONFIDENCE"
                except Exception:
                    identity["status"] = "VERIFY_ERROR"

        action_res = {
            "face_detected": True,
            "num_faces": filtered_num_faces,
            "bbox": primary_face.bbox.model_dump() if hasattr(primary_face.bbox, "model_dump") else primary_face.bbox.dict(),
            "landmarks": (
                (primary_face.landmarks.model_dump() if hasattr(primary_face.landmarks, "model_dump") else primary_face.landmarks.dict())
                if primary_face.landmarks else None
            ),
            "pose": combined_pose,
            "all_poses": all_poses,
            "quality": primary_face.quality.model_dump() if hasattr(primary_face.quality, "model_dump") else primary_face.quality.dict(),
            "liveness_score": liveness.score,
            "liveness_passed": liveness.is_live,
            "occlusion": occlusion,
            "eye_gaze": eye_gaze,
            "identity": identity,
        }

        return {
            "face_detected": True,
            "num_faces": filtered_num_faces,
            "raw_num_faces": len(faces),
            "multi_face_filter": {
                "raw_faces": len(faces),
                "ignored_background_faces": ignored_background_faces,
                "matched_staff_faces": matched_staff_faces,
                "matched_staff_ids": matched_staff_ids,
                "valid_foreground_strangers": valid_foreground_strangers,
            },
            "face_occluded": face_occluded,
            "occlusion": occlusion,
            "ear_accessory": ear_accessory,
            "eye_gaze": eye_gaze,
            "liveness_passed": liveness.is_live,
            "liveness_score": liveness.score,
            "violations": violations,
            "severity": severity,
            "suggested_penalty": suggested_penalty,
            "result": action_res,
            "message": "Bình thường" if not violations else f"Phát hiện vi phạm: {', '.join(violations)}"
        }


