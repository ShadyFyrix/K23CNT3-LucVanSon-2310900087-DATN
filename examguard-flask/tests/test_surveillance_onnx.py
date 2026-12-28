# ==============================================================================
# EXAMGUARD AI - ONNX CPU MULTI-CAMERA & BEHAVIOR ANALYSIS TEST SUITE
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import os
import sys
import tempfile
import time
import unittest

import cv2
import numpy as np

FLASK_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_ROOT = os.path.dirname(FLASK_DIR)
if FLASK_DIR not in sys.path:
    sys.path.insert(0, FLASK_DIR)
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from app import app as flask_app
from surveillance.config import SurveillanceConfig
from surveillance.auth_helper import compute_flask_hmac
from surveillance.behavior_analyzer import RoomBehaviorAnalyzer
from surveillance.cctv_worker import validate_stream_url
from surveillance.multi_person_tracker import MultiPersonTracker
from surveillance.routes import cctv_manager, posture_classifier
from surveillance.yolo_onnx_engine import get_onnx_engine


def _auth_headers(method: str, path: str) -> dict:
    ts = str(int(time.time()))
    sig = compute_flask_hmac(SurveillanceConfig.INTERNAL_AI_SECRET, method, path, ts)
    return {
        "x-internal-timestamp": ts,
        "x-internal-signature": sig,
    }


def _make_keypoints(base_x: float, base_y: float, scale: float = 1.0, mode: str = "NORMAL"):
    """Build synthetic 17 COCO keypoints [x, y, conf] for deterministic unit testing."""
    kpts = [[0.0, 0.0, 0.0] for _ in range(17)]

    # Default seated pose
    nose = [base_x, base_y - 60 * scale, 0.95]
    l_ear = [base_x - 16 * scale, base_y - 60 * scale, 0.9]
    r_ear = [base_x + 16 * scale, base_y - 60 * scale, 0.9]
    l_sh = [base_x - 30 * scale, base_y - 30 * scale, 0.95]
    r_sh = [base_x + 30 * scale, base_y - 30 * scale, 0.95]
    l_elb = [base_x - 38 * scale, base_y + 10 * scale, 0.9]
    r_elb = [base_x + 38 * scale, base_y + 10 * scale, 0.9]
    l_wri = [base_x - 28 * scale, base_y + 35 * scale, 0.9]
    r_wri = [base_x + 28 * scale, base_y + 35 * scale, 0.9]
    l_hip = [base_x - 22 * scale, base_y + 45 * scale, 0.9]
    r_hip = [base_x + 22 * scale, base_y + 45 * scale, 0.9]
    l_knee = [base_x - 22 * scale, base_y + 90 * scale, 0.9]
    r_knee = [base_x + 22 * scale, base_y + 90 * scale, 0.9]
    l_ank = [base_x - 70 * scale, base_y + 92 * scale, 0.9]  # ~90 deg bent knee (sitting)
    r_ank = [base_x + 70 * scale, base_y + 92 * scale, 0.9]

    if mode == "STANDING":
        l_ank = [base_x - 22 * scale, base_y + 150 * scale, 0.92]  # ~180 deg straight leg
        r_ank = [base_x + 22 * scale, base_y + 150 * scale, 0.92]
    elif mode == "COLLAPSE":
        # Severe torso bend + nose dropped below shoulders
        l_sh = [base_x + 48 * scale, base_y + 42 * scale, 0.95]
        r_sh = [base_x + 72 * scale, base_y + 42 * scale, 0.95]
        nose = [base_x + 60 * scale, base_y + 68 * scale, 0.95]
    elif mode == "HAND_RAISE":
        r_elb = [base_x + 42 * scale, base_y - 50 * scale, 0.95]
        r_wri = [base_x + 40 * scale, base_y - 95 * scale, 0.95]
    elif mode == "TURN_SIDE":
        nose = [base_x + 34 * scale, base_y - 60 * scale, 0.95]
        r_ear = [base_x + 38 * scale, base_y - 60 * scale, 0.9]
        l_ear = [base_x - 10 * scale, base_y - 60 * scale, 0.1]  # Occluded left ear

    kpts[0] = nose
    kpts[3], kpts[4] = l_ear, r_ear
    kpts[5], kpts[6] = l_sh, r_sh
    kpts[7], kpts[8] = l_elb, r_elb
    kpts[9], kpts[10] = l_wri, r_wri
    kpts[11], kpts[12] = l_hip, r_hip
    kpts[13], kpts[14] = l_knee, r_knee
    kpts[15], kpts[16] = l_ank, r_ank
    return kpts


class TestSurveillanceOnnx(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp_dir = tempfile.TemporaryDirectory()
        cls.video_path = os.path.join(cls.tmp_dir.name, "test_room.mp4")

        # Generate short synthetic video file via OpenCV
        writer = cv2.VideoWriter(cls.video_path, cv2.VideoWriter_fourcc(*"mp4v"), 15, (640, 360))
        for i in range(45):
            frm = np.full((360, 640, 3), (35, 42, 52), dtype=np.uint8)
            cv2.putText(frm, f"TEST ROOM FRAME {i}", (30, 50), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (200, 230, 255), 2)
            writer.write(frm)
        writer.release()

    @classmethod
    def tearDownClass(cls):
        cctv_manager.stop_all()
        cls.tmp_dir.cleanup()

    def test_01_onnx_cpu_engine_inference(self):
        engine = get_onnx_engine()
        self.assertTrue(engine.pose_ready, "yolo11n-pose.onnx must be loaded")
        self.assertTrue(engine.detect_ready, "yolo11n.onnx must be loaded")
        self.assertEqual(engine.engine_name, "YOLO11_ONNX_CPU")

        blank = np.zeros((360, 640, 3), dtype=np.uint8)
        out = engine.infer_frame(blank, run_objects=True)
        self.assertEqual(out["engine"], "YOLO11_ONNX_CPU")
        self.assertIsInstance(out["poses"], list)
        self.assertIsInstance(out["objects"], list)
        self.assertGreater(out["inference_ms"], 0.0)

    def test_02_multi_person_tracker_persistence(self):
        tracker = MultiPersonTracker(iou_threshold=0.25, max_missed_frames=5)
        frame1_dets = [
            {"bbox": [50, 50, 150, 220], "conf": 0.9, "keypoints": []},
            {"bbox": [250, 60, 350, 230], "conf": 0.88, "keypoints": []},
            {"bbox": [450, 55, 550, 225], "conf": 0.92, "keypoints": []},
        ]
        t1 = tracker.update(frame1_dets)
        self.assertEqual(len(t1), 3)
        ids_1 = [p["track_id"] for p in t1]
        self.assertEqual(ids_1, [1, 2, 3])

        # Slight movement on frame 2 -> IDs must persist
        frame2_dets = [
            {"bbox": [55, 52, 155, 222], "conf": 0.91, "keypoints": []},
            {"bbox": [254, 61, 353, 231], "conf": 0.87, "keypoints": []},
            {"bbox": [448, 56, 548, 226], "conf": 0.93, "keypoints": []},
        ]
        t2 = tracker.update(frame2_dets)
        self.assertEqual([p["track_id"] for p in t2], [1, 2, 3])

    def test_03_behavior_classification_roi_objects_and_crowding(self):
        analyzer = RoomBehaviorAnalyzer()
        frame = np.zeros((360, 640, 3), dtype=np.uint8)
        rois = [
            {"seatKey": "1-1", "label": "Ban 1-1", "points": [[0.05, 0.1], [0.35, 0.1], [0.35, 0.9], [0.05, 0.9]]},
            {"seatKey": "1-2", "label": "Ban 1-2", "points": [[0.40, 0.1], [0.70, 0.1], [0.70, 0.9], [0.40, 0.9]]},
        ]

        # Test individual pose classes
        self.assertEqual(
            analyzer.classify_person_behavior(_make_keypoints(130, 150, mode="NORMAL"), [80, 70, 180, 270])["posture_state"],
            "NORMAL_SITTING",
        )
        self.assertEqual(
            analyzer.classify_person_behavior(_make_keypoints(130, 150, mode="STANDING"), [80, 70, 175, 320])["posture_state"],
            "STANDING",
        )
        self.assertEqual(
            analyzer.classify_person_behavior(_make_keypoints(130, 150, mode="COLLAPSE"), [80, 130, 220, 270])["posture_state"],
            "COLLAPSE",
        )
        self.assertEqual(
            analyzer.classify_person_behavior(_make_keypoints(130, 150, mode="HAND_RAISE"), [80, 40, 180, 270])["posture_state"],
            "HAND_RAISE",
        )
        self.assertEqual(
            analyzer.classify_person_behavior(_make_keypoints(130, 150, mode="TURN_SIDE"), [80, 70, 180, 270])["posture_state"],
            "TURN_SIDE",
        )

        # Full room analyze with ROI + cell phone + crowding
        tracked = [
            {"track_id": 1, "bbox": [90, 70, 170, 260], "conf": 0.9, "keypoints": _make_keypoints(130, 150, mode="NORMAL")},
            {"track_id": 2, "bbox": [310, 70, 400, 260], "conf": 0.9, "keypoints": _make_keypoints(355, 150, mode="TURN_SIDE")},
            {"track_id": 3, "bbox": [325, 75, 415, 265], "conf": 0.89, "keypoints": _make_keypoints(370, 155, mode="NORMAL")},
        ]
        objects = [
            {"bbox": [110, 155, 145, 185], "conf": 0.85, "class_id": 67, "label": "cell_phone"},
            {"bbox": [335, 180, 385, 215], "conf": 0.80, "class_id": 73, "label": "book"},
        ]

        res = analyzer.analyze(frame, tracked, objects, seat_rois=rois, camera_id="TEST_CAM")
        self.assertEqual(res["people_count"], 3)
        self.assertTrue(res["phone_detected"])
        self.assertTrue(res["book_detected"])
        self.assertTrue(res["crowding_detected"])
        self.assertEqual(res["persons"][0]["seat_key"], "1-1")
        self.assertIn("cell_phone", res["persons"][0]["nearby_objects"])
        self.assertEqual(res["persons"][1]["seat_key"], "1-2")
        self.assertIn("book", res["persons"][1]["nearby_objects"])

    def test_04_multi_camera_concurrent_and_flask_endpoints(self):
        client = flask_app.test_client()
        prev_allow_local = SurveillanceConfig.ALLOW_LOCAL_CCTV_SOURCES
        SurveillanceConfig.ALLOW_LOCAL_CCTV_SOURCES = True

        try:
            # 1. Test connection endpoint
            r_test = client.post(
                "/api/surveillance/cctv/test-connection",
                json={"streamUrl": self.video_path},
                headers=_auth_headers("POST", "/api/surveillance/cctv/test-connection"),
            )
            self.assertEqual(r_test.status_code, 200)
            d_test = r_test.get_json()
            self.assertTrue(d_test["success"])
            self.assertEqual(d_test["resolution"], "640x360")
            self.assertTrue(d_test["preview_base64"].startswith("data:image/jpeg;base64,"))

            # 2. Register 2 concurrent cameras on the same room P302
            r1 = client.post(
                "/api/surveillance/cctv/register",
                json={"roomId": "P302", "cameraId": "P302_CAM1", "cameraName": "Goc Truoc", "streamUrl": self.video_path, "targetFps": 4.0},
                headers=_auth_headers("POST", "/api/surveillance/cctv/register"),
            )
            r2 = client.post(
                "/api/surveillance/cctv/register",
                json={"roomId": "P302", "cameraId": "P302_CAM2", "cameraName": "Goc Sau", "streamUrl": self.video_path, "targetFps": 4.0},
                headers=_auth_headers("POST", "/api/surveillance/cctv/register"),
            )
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(r2.status_code, 200)

            # Wait up to 4 seconds for both workers to read & encode annotated frames
            ready = False
            for _ in range(40):
                s1 = cctv_manager.get_camera("P302_CAM1")
                s2 = cctv_manager.get_camera("P302_CAM2")
                if s1 and s2 and s1.frames_analyzed >= 1 and s2.frames_analyzed >= 1 and s1.get_latest_jpeg(True) and s2.get_latest_jpeg(True):
                    ready = True
                    break
                time.sleep(0.1)

            self.assertTrue(ready, "Both concurrent cameras must analyze frames and generate JPEG overlays")

            # 3. Verify streams list reports 2 independent cameras for P302
            r_list = client.get(
                "/api/surveillance/cctv/streams?roomId=P302",
                headers=_auth_headers("GET", "/api/surveillance/cctv/streams"),
            )
            self.assertEqual(r_list.status_code, 200)
            d_list = r_list.get_json()
            self.assertEqual(d_list["total_active_cameras"], 2)

            # 4. Verify snapshot endpoint returns valid JPEG header
            r_snap1 = client.get(
                "/api/surveillance/cctv/snapshot/P302_CAM1?overlay=1",
                headers=_auth_headers("GET", "/api/surveillance/cctv/snapshot/P302_CAM1"),
            )
            r_snap2 = client.get(
                "/api/surveillance/cctv/snapshot/P302_CAM2?overlay=1",
                headers=_auth_headers("GET", "/api/surveillance/cctv/snapshot/P302_CAM2"),
            )
            self.assertEqual(r_snap1.status_code, 200)
            self.assertEqual(r_snap2.status_code, 200)
            self.assertTrue(r_snap1.data.startswith(b"\xff\xd8"))
            self.assertTrue(r_snap2.data.startswith(b"\xff\xd8"))

            # 5. Verify metrics endpoint
            r_metrics = client.get(
                "/api/surveillance/metrics",
                headers=_auth_headers("GET", "/api/surveillance/metrics"),
            )
            self.assertEqual(r_metrics.status_code, 200)
            d_metrics = r_metrics.get_json()
            self.assertEqual(d_metrics["engine"], "YOLO11_ONNX_CPU")
            self.assertTrue(d_metrics["pose_ready"])
            self.assertTrue(d_metrics["detect_ready"])
            self.assertEqual(d_metrics["active_cctv_streams"], 2)

            # 6. Verify candidate webcam inspect-frame endpoint
            frm = np.zeros((240, 320, 3), dtype=np.uint8)
            ok, jpg_buf = cv2.imencode(".jpg", frm)
            self.assertTrue(ok)
            import io
            r_cand = client.post(
                "/api/surveillance/candidate/inspect-frame",
                data={"sessionStudentId": "test_sv_01", "frame": (io.BytesIO(jpg_buf.tobytes()), "frame.jpg")},
                content_type="multipart/form-data",
                headers=_auth_headers("POST", "/api/surveillance/candidate/inspect-frame"),
            )
            self.assertEqual(r_cand.status_code, 200)
            self.assertEqual(r_cand.get_json()["engine"], "YOLO11_ONNX_CPU")

            # 7. Stop all cameras in room P302
            r_stop = client.post(
                "/api/surveillance/cctv/stop-room",
                json={"roomId": "P302"},
                headers=_auth_headers("POST", "/api/surveillance/cctv/stop-room"),
            )
            self.assertEqual(r_stop.status_code, 200)
            self.assertEqual(r_stop.get_json()["stopped_count"], 2)
            self.assertEqual(len(cctv_manager.get_all_status("P302")), 0)
        finally:
            SurveillanceConfig.ALLOW_LOCAL_CCTV_SOURCES = prev_allow_local

    def test_05_internal_auth_and_ssrf_protection(self):
        client = flask_app.test_client()

        # 1. Unauthenticated access to /api/flask/* and /api/surveillance/* must be blocked (403)
        self.assertEqual(client.get("/api/flask/rooms").status_code, 403)
        self.assertEqual(client.post("/api/flask/sync-from-mongo").status_code, 403)
        self.assertEqual(client.get("/api/surveillance/metrics").status_code, 403)

        # 2. /api/flask/health stays accessible but must NOT leak MONGO_URI
        r_health = client.get("/api/flask/health")
        self.assertEqual(r_health.status_code, 200)
        body = r_health.get_json()
        self.assertNotIn("mongo_uri", body)
        self.assertNotIn("MONGO_URI", str(body))

        # 3. SSRF & Local file stream validation when ALLOW_LOCAL_CCTV_SOURCES=False
        prev_allow = SurveillanceConfig.ALLOW_LOCAL_CCTV_SOURCES
        SurveillanceConfig.ALLOW_LOCAL_CCTV_SOURCES = False
        try:
            for bad_url in [
                "file:///etc/passwd",
                self.video_path,
                "usb://0",
                "rtsp://127.0.0.1:8554/stream",
                "http://169.254.169.254/latest/meta-data/",
                "http://mongo:27017/",
                "http://2130706433/",
                "http://0x7f000001/",
                "http://0177.0.0.1/",
                "http://127.1/",
                "http://[::1]:5000/",
                "http://[::ffff:127.0.0.1]/",
                "http://nonexistent-ssrf-probe.invalid/stream",
            ]:
                with self.assertRaises(ValueError, msg=f"Expected {bad_url} to be blocked"):
                    validate_stream_url(bad_url)

            # Deterministic fail-closed check when DNS resolution fails (socket.gaierror)
            import socket as _sock
            from unittest.mock import patch
            with patch.object(_sock, "getaddrinfo", side_effect=_sock.gaierror("DNS failed")):
                with self.assertRaises(ValueError, msg="Expected unresolvable hostname to fail closed"):
                    validate_stream_url("rtsp://unresolvable-cam.example/stream")

            # Valid LAN IP camera RTSP URL should be allowed
            src, src_type = validate_stream_url("rtsp://192.168.1.50:554/stream1")
            self.assertEqual(src, "rtsp://192.168.1.50:554/stream1")
            self.assertEqual(src_type, "RTSP")
        finally:
            SurveillanceConfig.ALLOW_LOCAL_CCTV_SOURCES = prev_allow


if __name__ == "__main__":
    unittest.main(verbosity=2)
