import os
import sys
import unittest
from pathlib import Path

import cv2
import numpy as np

# Ensure examguard-ai package root is importable
SERVICE_ROOT = Path(__file__).resolve().parents[1]
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from app.config import settings
from app.core.head_pose_3d import HeadPose3DEstimator
from app.core.liveness_checker import LivenessChecker
from app.schemas.models import (
    BoundingBox,
    DetectedFace,
    FaceLandmarks,
    QualityCheck,
    Landmark,
)
from app.services.face_service import FaceService


def _project_synthetic_landmarks(rx_deg: float, ry_deg: float, rz_deg: float = 0.0) -> FaceLandmarks:
    model_5 = np.array([
        (0.0, 0.0, 0.0),
        (-33.0, -35.0, 35.0),
        (33.0, -35.0, 35.0),
        (-24.0, 28.0, 20.0),
        (24.0, 28.0, 20.0),
    ], dtype=np.float64)
    K = np.array([[640.0, 0.0, 320.0], [0.0, 640.0, 240.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    tvec = np.array([[0.0], [0.0], [600.0]], dtype=np.float64)
    rx, ry, rz = np.radians([rx_deg, ry_deg, rz_deg])
    Rx = np.array([[1, 0, 0], [0, np.cos(rx), -np.sin(rx)], [0, np.sin(rx), np.cos(rx)]])
    Ry = np.array([[np.cos(ry), 0, np.sin(ry)], [0, 1, 0], [-np.sin(ry), 0, np.cos(ry)]])
    Rz = np.array([[np.cos(rz), -np.sin(rz), 0], [np.sin(rz), np.cos(rz), 0], [0, 0, 1]])
    rvec, _ = cv2.Rodrigues(Rx @ Ry @ Rz)
    pts, _ = cv2.projectPoints(model_5, rvec, tvec, K, np.zeros((4, 1)))
    pts = pts.reshape(-1, 2)
    return FaceLandmarks(
        nose_tip=Landmark(x=float(pts[0, 0]), y=float(pts[0, 1])),
        right_eye=Landmark(x=float(pts[1, 0]), y=float(pts[1, 1])),
        left_eye=Landmark(x=float(pts[2, 0]), y=float(pts[2, 1])),
        mouth_right=Landmark(x=float(pts[3, 0]), y=float(pts[3, 1])),
        mouth_left=Landmark(x=float(pts[4, 0]), y=float(pts[4, 1])),
    )


def _make_textured_skin_face(h: int = 200, w: int = 200) -> np.ndarray:
    """Generates a deterministic textured skin-toned image (BGR) passing Laplacian & YCrCb checks."""
    img = np.zeros((h, w, 3), dtype=np.uint8)
    # Skin tone in BGR (~B=120, G=150, R=205 -> Cr ~ 153, Cb ~ 105)
    img[:, :] = (120, 150, 205)
    rng = np.random.default_rng(42)
    noise = rng.integers(-28, 29, size=(h, w, 3), dtype=np.int16)
    textured = np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8)
    return textured


class BiometricHardeningTests(unittest.TestCase):
    def test_solvepnp_sqpnp_head_pose_accuracy_and_fallback(self):
        lm_straight = _project_synthetic_landmarks(0.0, 0.0, 0.0)
        res_straight = HeadPose3DEstimator.calculate_euler_angles(lm_straight, image_shape=(480, 640))
        self.assertEqual(res_straight["method"], "solvepnp_sqpnp_3d")
        self.assertEqual(res_straight["pose"], "STRAIGHT")
        self.assertLess(abs(res_straight["yaw_deg"]), 2.0)
        self.assertLess(abs(res_straight["pitch_deg"]), 2.0)

        lm_down = _project_synthetic_landmarks(35.0, 0.0, 0.0)
        res_down = HeadPose3DEstimator.calculate_euler_angles(lm_down, image_shape=(480, 640))
        self.assertEqual(res_down["method"], "solvepnp_sqpnp_3d")
        self.assertLess(res_down["pitch_deg"], -30.0)
        self.assertEqual(res_down["pose"], "PHONE_LOOK_DOWN")

        lm_up = _project_synthetic_landmarks(-25.0, 0.0, 0.0)
        res_up = HeadPose3DEstimator.calculate_euler_angles(lm_up, image_shape=(480, 640))
        self.assertGreater(res_up["pitch_deg"], 20.0)
        self.assertEqual(res_up["pose"], "LOOK_UP")

        # Subject turns RIGHT (nose moves toward viewer's left -> negative yaw -> *_RIGHT)
        lm_subj_right = _project_synthetic_landmarks(0.0, 30.0, 0.0)
        res_right = HeadPose3DEstimator.calculate_euler_angles(lm_subj_right, image_shape=(480, 640))
        self.assertLess(res_right["yaw_deg"], -25.0)
        self.assertIn("RIGHT", res_right["pose"])

        # Subject turns LEFT (nose moves toward viewer's right -> positive yaw -> *_LEFT)
        lm_subj_left = _project_synthetic_landmarks(0.0, -30.0, 0.0)
        res_left = HeadPose3DEstimator.calculate_euler_angles(lm_subj_left, image_shape=(480, 640))
        self.assertGreater(res_left["yaw_deg"], 25.0)
        self.assertIn("LEFT", res_left["pose"])

        # Toggle fallback to 2D geometric calculation cleanly
        prev_flag = settings.ENABLE_HEAD_POSE_PNP
        try:
            settings.ENABLE_HEAD_POSE_PNP = False
            res_2d = HeadPose3DEstimator.calculate_euler_angles(lm_down, image_shape=(480, 640))
            self.assertEqual(res_2d["method"], "2d_fallback")
        finally:
            settings.ENABLE_HEAD_POSE_PNP = prev_flag

    def test_liveness_modes_and_glasses_or_occlusion_handling(self):
        img = _make_textured_skin_face(200, 200)
        bbox = BoundingBox(x=0, y=0, width=200, height=200)
        lm = FaceLandmarks(
            right_eye=Landmark(x=65.0, y=70.0),
            left_eye=Landmark(x=135.0, y=70.0),
            nose_tip=Landmark(x=100.0, y=105.0),
            mouth_right=Landmark(x=75.0, y=150.0),
            mouth_left=Landmark(x=125.0, y=150.0),
        )

        # OFF bypass mode
        off_res = LivenessChecker.check_liveness(img, bbox, landmarks=lm, mode="OFF")
        self.assertTrue(off_res.is_live)
        self.assertEqual(off_res.score, 1.0)

        # Clear glasses specular glare inside eye bands ONLY -> should remain is_live=True
        glasses_img = img.copy()
        glasses_img[55:85, 45:85] = (255, 255, 255)
        glasses_img[55:85, 115:155] = (255, 255, 255)
        occ_glasses = LivenessChecker.analyze_occlusion(glasses_img, landmarks=lm, bbox=bbox)
        self.assertTrue(occ_glasses["glasses_glare_detected"])
        self.assertFalse(occ_glasses["eye_occluded"])
        self.assertFalse(occ_glasses["mouth_occluded"])
        live_glasses = LivenessChecker.check_liveness(glasses_img, bbox, landmarks=lm, mode="OPENCV_MULTICUE")
        self.assertTrue(live_glasses.is_live)

        # Dark sunglasses -> eye_occluded=True
        sunglasses_img = img.copy()
        sunglasses_img[50:90, 40:160] = (12, 12, 12)
        occ_sunglasses = LivenessChecker.analyze_occlusion(sunglasses_img, landmarks=lm, bbox=bbox)
        self.assertTrue(occ_sunglasses["eye_occluded"])

        # Medical surgical mask over lower half -> mouth_occluded=True
        mask_img = img.copy()
        mask_img[105:195, 20:180] = (220, 140, 35)  # Blue medical mask in BGR
        occ_mask = LivenessChecker.analyze_occlusion(mask_img, landmarks=lm, bbox=bbox)
        self.assertTrue(occ_mask["mouth_occluded"])

    def test_proctor_frame_multi_face_filter_and_session_anchor(self):
        # Construct lightweight FaceService bypassing heavy model loading
        svc = FaceService.__new__(FaceService)

        student_vec = np.zeros(512, dtype=np.float32)
        student_vec[0] = 1.0
        staff_vec = np.zeros(512, dtype=np.float32)
        staff_vec[1] = 1.0
        stranger_vec = np.zeros(512, dtype=np.float32)
        stranger_vec[2] = 1.0

        def _make_face(x, y, w, h):
            cx, cy = x + w / 2.0, y + h / 2.0
            lm = FaceLandmarks(
                right_eye=Landmark(x=cx - w * 0.16, y=cy - h * 0.17),
                left_eye=Landmark(x=cx + w * 0.16, y=cy - h * 0.17),
                nose_tip=Landmark(x=cx, y=cy),
                mouth_right=Landmark(x=cx - w * 0.12, y=cy + h * 0.16),
                mouth_left=Landmark(x=cx + w * 0.12, y=cy + h * 0.16),
            )
            return DetectedFace(
                bbox=BoundingBox(x=x, y=y, width=w, height=h),
                landmarks=lm,
                confidence=0.98,
                quality=QualityCheck(valid=True, brightness=0.8, blur_score=150.0, face_ratio=0.1, reasons=[]),
            )

        class _DummyStorage:
            def __init__(self):
                self.profiles = {}

            def get_face_vectors(self, emp_id):
                if emp_id == "SV001":
                    return [("straight", student_vec)]
                if emp_id == "TEACHER_1":
                    return [("straight", staff_vec)]
                return []

        class _DummyEmbedder:
            def align_face(self, image_bgr, face):
                return face.bbox.x  # encode x coordinate to distinguish primary vs secondary

            def extract_for_db_vector(self, aligned_tag, db_vec):
                # aligned_tag == 100 -> primary face; aligned_tag == 350 -> secondary face
                if aligned_tag == 350:
                    return staff_vec if getattr(self, "sec_is_staff", True) else stranger_vec
                return student_vec if getattr(self, "pri_is_student", True) else stranger_vec

            def compute_similarity(self, a, b):
                return float(np.dot(a, b))

        class _DummyDetector:
            def __init__(self, faces_list):
                self._faces = faces_list

            def detect_faces(self, _img):
                return list(self._faces)

        frame = np.zeros((480, 640, 3), dtype=np.uint8)
        frame[40:260, 80:300] = _make_textured_skin_face(220, 220)
        primary = _make_face(100, 50, 200, 200)

        svc.storage = _DummyStorage()
        svc.embedder = _DummyEmbedder()

        # Case 1: Distant background classmate (70x80 => area_ratio=0.14) ignored in BOTH LAB_PC and ONLINE_EXAM
        distant_peer = _make_face(450, 80, 70, 80)
        svc.detector = _DummyDetector([primary, distant_peer])
        res_lab = svc.analyze_proctor_frame(frame, expected_student_id="SV001", deployment_mode="LAB_PC")
        res_home = svc.analyze_proctor_frame(frame, expected_student_id="SV001", deployment_mode="ONLINE_EXAM")
        self.assertEqual(res_lab["num_faces"], 1)
        self.assertNotIn("MULTIPLE_FACES", res_lab["violations"])
        self.assertEqual(res_lab["multi_face_filter"]["ignored_background_faces"], 1)
        self.assertNotIn("MULTIPLE_FACES", res_home["violations"])

        # Case 2: Mid-distance face (90x95 => area_ratio=0.214, height_ratio=0.475)
        # Ignored in LAB_PC (>= 0.25) but flagged in ONLINE_EXAM (>= 0.15)
        mid_face = _make_face(350, 80, 90, 95)
        svc.detector = _DummyDetector([primary, mid_face])
        svc.embedder.sec_is_staff = False
        res_lab_mid = svc.analyze_proctor_frame(frame, expected_student_id="SV001", deployment_mode="LAB_PC")
        res_home_mid = svc.analyze_proctor_frame(frame, expected_student_id="SV001", deployment_mode="ONLINE_EXAM")
        self.assertNotIn("MULTIPLE_FACES", res_lab_mid["violations"])
        self.assertIn("MULTIPLE_FACES", res_home_mid["violations"])

        # Case 3: Foreground proctor matching staff whitelist -> filtered cleanly as staff
        proctor_face = _make_face(350, 50, 140, 160)
        svc.detector = _DummyDetector([primary, proctor_face])
        svc.embedder.sec_is_staff = True
        res_staff = svc.analyze_proctor_frame(
            frame,
            expected_student_id="SV001",
            staff_ids=["TEACHER_1"],
            deployment_mode="LAB_PC",
        )
        self.assertEqual(res_staff["num_faces"], 1)
        self.assertNotIn("MULTIPLE_FACES", res_staff["violations"])
        self.assertEqual(res_staff["multi_face_filter"]["matched_staff_faces"], 1)

        # Case 4: Masked student triggers FACE_OCCLUDED instead of false IMPERSONATION_DETECTED
        masked_frame = frame.copy()
        masked_frame[150:250, 100:300] = (220, 140, 35)
        svc.detector = _DummyDetector([primary])
        svc.embedder.pri_is_student = False
        res_mask = svc.analyze_proctor_frame(masked_frame, expected_student_id="SV001")
        self.assertIn("FACE_OCCLUDED", res_mask["violations"])
        self.assertNotIn("IMPERSONATION_DETECTED", res_mask["violations"])

        # Case 5: Session Anchor 1:1 matching & mismatch
        svc.detector = _DummyDetector([primary])
        svc.embedder.pri_is_student = True
        res_anchor_ok = svc.analyze_proctor_frame(
            frame,
            expected_student_id="SV001",
            anchor_embedding=student_vec.tolist(),
        )
        self.assertTrue(res_anchor_ok["result"]["identity"]["matched"])
        self.assertEqual(res_anchor_ok["result"]["identity"]["status"], "ANCHOR_MATCHED")

        svc.embedder.pri_is_student = False
        res_anchor_bad = svc.analyze_proctor_frame(
            frame,
            expected_student_id="SV001",
            anchor_embedding=student_vec.tolist(),
        )
        self.assertIn("IMPERSONATION_DETECTED", res_anchor_bad["violations"])
        self.assertEqual(res_anchor_bad["severity"], "CRITICAL")

    def test_hmac_auth_replay_bypass_and_ip_validation(self):
        import asyncio
        import time
        from types import SimpleNamespace
        from starlette.responses import JSONResponse
        from app.core.hmac_auth import (
            HmacInternalAuthMiddleware,
            compute_hmac_signature,
            is_allowed_internal_ip,
            replay_nonce_cache,
        )

        # 1. Public 172.8.0.1 must NOT be treated as private RFC1918
        self.assertFalse(is_allowed_internal_ip("172.8.0.1"))
        self.assertFalse(is_allowed_internal_ip("172.32.0.1"))
        self.assertTrue(is_allowed_internal_ip("172.16.0.10"))
        self.assertTrue(is_allowed_internal_ip("127.0.0.1"))

        # 2. Replay nonce cache accepts first request_id and rejects duplicate
        nonce = f"test-nonce-{int(time.time() * 1000)}"
        self.assertTrue(replay_nonce_cache.check_and_record(nonce))
        self.assertFalse(replay_nonce_cache.check_and_record(nonce))

        # 3. Canonical HMAC dispatch accepts valid METHOD:PATH:QUERY:TS:REQ_ID, blocks replay & Sec-Fetch-Site bypass
        mw = HmacInternalAuthMiddleware(app=None)
        secret = settings.INTERNAL_AI_SECRET
        ts = str(int(time.time()))
        req_id = f"req-{ts}-valid"
        sig = compute_hmac_signature(secret, "POST", "/v1/proctor/analyze", ts, "mode=fast", req_id)

        async def _ok_next(_req):
            return JSONResponse({"ok": True}, status_code=200)

        valid_req = SimpleNamespace(
            method="POST",
            url=SimpleNamespace(path="/v1/proctor/analyze", query="mode=fast"),
            headers={
                "x-internal-timestamp": ts,
                "x-internal-request-id": req_id,
                "x-internal-signature": sig,
            },
            client=SimpleNamespace(host="127.0.0.1"),
        )
        prev_req_hmac = settings.REQUIRE_HMAC_AUTH
        settings.REQUIRE_HMAC_AUTH = True
        try:
            res_ok = asyncio.run(mw.dispatch(valid_req, _ok_next))
            self.assertEqual(res_ok.status_code, 200)

            # Replaying same request_id must fail (401/403)
            res_replay = asyncio.run(mw.dispatch(valid_req, _ok_next))
            self.assertIn(res_replay.status_code, (401, 403))

            # Spoofed Sec-Fetch-Site / Referer without signature must fail
            spoof_req = SimpleNamespace(
                method="POST",
                url=SimpleNamespace(path="/v1/proctor/analyze", query=""),
                headers={
                    "sec-fetch-site": "same-origin",
                    "referer": "http://localhost:8000/",
                },
                client=SimpleNamespace(host="127.0.0.1"),
            )
            res_spoof = asyncio.run(mw.dispatch(spoof_req, _ok_next))
            self.assertIn(res_spoof.status_code, (401, 403))
        finally:
            settings.REQUIRE_HMAC_AUTH = prev_req_hmac

    def test_runtime_config_rejects_nan_inf_and_invalid_bounds(self):
        from fastapi import HTTPException
        from app.api.routes import _sanitize_runtime_config

        with self.assertRaises(HTTPException):
            _sanitize_runtime_config({"checkInSimilarityThreshold": float("nan")})

        with self.assertRaises(HTTPException):
            _sanitize_runtime_config({"yawSafeDeg": float("inf")})

        with self.assertRaises(HTTPException):
            _sanitize_runtime_config({"checkInSimilarityThreshold": 5.0})

        clean = _sanitize_runtime_config({"checkInSimilarityThreshold": 0.65, "yawSafeDeg": 22})
        self.assertAlmostEqual(clean["SIMILARITY_THRESHOLD"], 0.65)
        self.assertAlmostEqual(clean["YAW_SAFE_DEG"], 22.0)


if __name__ == "__main__":
    unittest.main()
