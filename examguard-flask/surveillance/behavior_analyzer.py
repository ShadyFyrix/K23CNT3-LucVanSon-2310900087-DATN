# ==============================================================================
# EXAMGUARD AI - MULTI-PERSON BEHAVIOR ANALYZER & OVERLAY RENDERER
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import math
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

# COCO 17-keypoint skeleton connections
COCO_SKELETON = [
    (0, 1), (0, 2), (1, 3), (2, 4),          # Head
    (5, 6), (5, 7), (7, 9), (6, 8), (8, 10), # Arms
    (5, 11), (6, 12), (11, 12),              # Torso
    (11, 13), (13, 15), (12, 14), (14, 16),  # Legs
]

KP_MIN_CONF = 0.30

STATE_COLORS_BGR: Dict[str, Tuple[int, int, int]] = {
    "NORMAL_SITTING": (80, 220, 100),     # Emerald Green
    "HAND_RAISE": (255, 195, 50),         # Cyan/Sky Blue
    "TURN_SIDE": (0, 185, 255),           # Amber/Orange
    "STANDING": (60, 75, 255),            # Red
    "COLLAPSE": (40, 40, 240),            # Deep Red
    "IRREGULAR_POSTURE": (0, 165, 255),   # Orange
    "ABSENT": (160, 160, 160),            # Gray
}


def _angle_3pts(a: Tuple[float, float], b: Tuple[float, float], c: Tuple[float, float]) -> float:
    ba = (a[0] - b[0], a[1] - b[1])
    bc = (c[0] - b[0], c[1] - b[1])
    mag_ba = math.hypot(ba[0], ba[1])
    mag_bc = math.hypot(bc[0], bc[1])
    if mag_ba * mag_bc == 0:
        return 0.0
    cos_val = max(-1.0, min(1.0, (ba[0] * bc[0] + ba[1] * bc[1]) / (mag_ba * mag_bc)))
    return round(math.degrees(math.acos(cos_val)), 1)


def _kp_valid(kpts: List[List[float]], idx: int, min_conf: float = KP_MIN_CONF) -> bool:
    return idx < len(kpts) and kpts[idx][2] >= min_conf


def _bbox_iou(a: List[float], b: List[float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    area_a = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])
    area_b = max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])
    return inter / (area_a + area_b - inter + 1e-6)


class RoomBehaviorAnalyzer:
    """
    Phân tích hành vi đa người trong phòng thi / webcam dựa trên 17 keypoints COCO,
    vật thể cấm (điện thoại, tài liệu), khoảng cách tụ tập và vùng ROI từng bàn thi.
    """

    @staticmethod
    def classify_person_behavior(
        kpts: List[List[float]],
        bbox: List[float],
    ) -> Dict[str, Any]:
        bw = max(1.0, bbox[2] - bbox[0])
        bh = max(1.0, bbox[3] - bbox[1])
        aspect_ratio = bh / bw

        # Keypoint indices: 0 nose, 3 l_ear, 4 r_ear, 5 l_sh, 6 r_sh,
        # 7 l_elb, 8 r_elb, 9 l_wri, 10 r_wri, 11 l_hip, 12 r_hip, 13 l_knee, 14 r_knee, 15 l_ank, 16 r_ank
        has_l_sh = _kp_valid(kpts, 5)
        has_r_sh = _kp_valid(kpts, 6)
        has_l_hip = _kp_valid(kpts, 11)
        has_r_hip = _kp_valid(kpts, 12)
        has_nose = _kp_valid(kpts, 0)

        mid_sh = None
        shoulder_width = bw * 0.45
        if has_l_sh and has_r_sh:
            mid_sh = ((kpts[5][0] + kpts[6][0]) / 2.0, (kpts[5][1] + kpts[6][1]) / 2.0)
            shoulder_width = max(12.0, math.hypot(kpts[5][0] - kpts[6][0], kpts[5][1] - kpts[6][1]))
        elif has_l_sh:
            mid_sh = (kpts[5][0], kpts[5][1])
        elif has_r_sh:
            mid_sh = (kpts[6][0], kpts[6][1])

        mid_hip = None
        if has_l_hip and has_r_hip:
            mid_hip = ((kpts[11][0] + kpts[12][0]) / 2.0, (kpts[11][1] + kpts[12][1]) / 2.0)
        elif has_l_hip:
            mid_hip = (kpts[11][0], kpts[11][1])
        elif has_r_hip:
            mid_hip = (kpts[12][0], kpts[12][1])

        torso_tilt = 0.0
        if mid_sh is not None and mid_hip is not None:
            dx = abs(mid_sh[0] - mid_hip[0])
            dy = abs(mid_sh[1] - mid_hip[1]) + 1e-6
            torso_tilt = round(math.degrees(math.atan2(dx, dy)), 1)

        # Knee & hip angles if lower body is visible
        knee_angle = 90.0
        hip_angle = 95.0
        lower_body_visible = False
        leg_extension = 0.0
        for h_idx, k_idx, a_idx in ((11, 13, 15), (12, 14, 16)):
            if _kp_valid(kpts, h_idx) and _kp_valid(kpts, k_idx) and _kp_valid(kpts, a_idx):
                knee_angle = _angle_3pts(
                    (kpts[h_idx][0], kpts[h_idx][1]),
                    (kpts[k_idx][0], kpts[k_idx][1]),
                    (kpts[a_idx][0], kpts[a_idx][1]),
                )
                if mid_sh is not None:
                    hip_angle = _angle_3pts(
                        mid_sh,
                        (kpts[h_idx][0], kpts[h_idx][1]),
                        (kpts[k_idx][0], kpts[k_idx][1]),
                    )
                    torso_h = max(10.0, abs(kpts[h_idx][1] - mid_sh[1]))
                    leg_extension = abs(kpts[a_idx][1] - kpts[h_idx][1]) / torso_h
                lower_body_visible = True
                break

        # 1. Check COLLAPSE (gục đầu/ngã xuống bàn)
        collapsed = False
        if mid_sh is not None and mid_hip is not None:
            if torso_tilt > 48.0 or mid_sh[1] > mid_hip[1] - 0.06 * bh:
                collapsed = True
        if has_nose and mid_sh is not None:
            # Nose dropped noticeably below shoulder line
            if kpts[0][1] > mid_sh[1] + 0.12 * bh:
                collapsed = True

        # 2. Check STANDING (đứng dậy khỏi chỗ)
        standing = False
        if lower_body_visible and knee_angle > 152.0 and leg_extension > 1.15 and torso_tilt < 25.0:
            standing = True

        # 3. Check HAND_RAISE (giơ tay gọi giám thị)
        hand_raise = False
        ref_head_y = kpts[0][1] if has_nose else (mid_sh[1] - 0.18 * bh if mid_sh else bbox[1] + 0.15 * bh)
        for w_idx, e_idx in ((9, 7), (10, 8)):
            if _kp_valid(kpts, w_idx):
                wrist_y = kpts[w_idx][1]
                elbow_ok = True
                if _kp_valid(kpts, e_idx):
                    elbow_ok = kpts[e_idx][1] <= (mid_sh[1] + 0.12 * bh if mid_sh else bbox[1] + 0.55 * bh)
                if wrist_y < ref_head_y - 0.08 * shoulder_width and elbow_ok:
                    hand_raise = True
                    break

        # 4. Check TURN_SIDE (quay đầu / ngoái sang bàn bên cạnh)
        turn_side = False
        turn_direction = ""
        if has_nose and mid_sh is not None:
            nose_offset = kpts[0][0] - mid_sh[0]
            l_ear_ok = _kp_valid(kpts, 3, 0.25)
            r_ear_ok = _kp_valid(kpts, 4, 0.25)
            if abs(nose_offset) > 0.35 * shoulder_width or (l_ear_ok ^ r_ear_ok and abs(nose_offset) > 0.22 * shoulder_width):
                turn_side = True
                turn_direction = "RIGHT" if nose_offset > 0 else "LEFT"

        # 5. Check HAND_NEAR_FACE (đưa tay lên miệng/tai/mặt để che mặt hoặc thì thầm)
        hand_near_face = False
        if has_nose:
            nose_xy = (kpts[0][0], kpts[0][1])
            head_refs = [nose_xy]
            for ear_idx in (3, 4):
                if _kp_valid(kpts, ear_idx, 0.25):
                    head_refs.append((kpts[ear_idx][0], kpts[ear_idx][1]))
            sh_y_limit = mid_sh[1] + 0.08 * shoulder_width if mid_sh else nose_xy[1] + 0.35 * bh
            for w_idx in (9, 10):
                if _kp_valid(kpts, w_idx, 0.35):
                    wx, wy = kpts[w_idx][0], kpts[w_idx][1]
                    if wy <= sh_y_limit:
                        min_d = min(math.hypot(wx - rx, wy - ry) for rx, ry in head_refs)
                        if min_d <= 0.70 * shoulder_width:
                            hand_near_face = True
                            break

        # Priority order
        if collapsed:
            posture_state = "COLLAPSE"
        elif standing:
            posture_state = "STANDING"
        elif hand_raise:
            posture_state = "HAND_RAISE"
        elif turn_side:
            posture_state = "TURN_SIDE"
        else:
            posture_state = "NORMAL_SITTING"

        visible_kps = sum(1 for kp in kpts if kp[2] >= KP_MIN_CONF)
        confidence = round(min(0.99, 0.4 + (visible_kps / 17.0) * 0.58), 2)

        return {
            "posture_state": posture_state,
            "turn_direction": turn_direction,
            "hand_near_face": hand_near_face,
            "confidence": confidence,
            "visible_keypoints": visible_kps,
            "anchor_point": [
                round(mid_hip[0] if mid_hip else (mid_sh[0] if mid_sh else (bbox[0] + bbox[2]) / 2.0), 1),
                round(mid_hip[1] if mid_hip else (mid_sh[1] if mid_sh else (bbox[1] + bbox[3]) / 2.0), 1),
            ],
            "angles": {
                "torso_tilt": torso_tilt,
                "hip_angle": hip_angle,
                "knee_angle": knee_angle,
            },
        }

    @staticmethod
    def map_point_to_seat(
        point_xy: List[float],
        frame_wh: Tuple[int, int],
        seat_rois: Optional[List[Dict[str, Any]]],
    ) -> Optional[str]:
        if not seat_rois:
            return None
        w, h = frame_wh
        px, py = float(point_xy[0]), float(point_xy[1])
        for roi in seat_rois:
            pts = roi.get("points") or []
            if len(pts) < 3:
                continue
            poly = np.array([[int(p[0] * w), int(p[1] * h)] for p in pts], dtype=np.int32)
            if cv2.pointPolygonTest(poly, (px, py), False) >= 0:
                return roi.get("seatKey") or roi.get("label")
        return None

    def analyze(
        self,
        frame_bgr: np.ndarray,
        tracked_persons: List[Dict[str, Any]],
        detected_objects: List[Dict[str, Any]],
        seat_rois: Optional[List[Dict[str, Any]]] = None,
        immobility_analyzer=None,
        camera_id: str = "cam_default",
    ) -> Dict[str, Any]:
        h, w = frame_bgr.shape[:2]
        persons_out: List[Dict[str, Any]] = []

        for person in tracked_persons:
            tid = person["track_id"]
            bbox = person["bbox"]
            kpts = person.get("keypoints", [])
            beh = self.classify_person_behavior(kpts, bbox)

            seat_key = self.map_point_to_seat(beh["anchor_point"], (w, h), seat_rois)

            # Match objects (cell_phone / book / laptop) near this person
            x1, y1, x2, y2 = bbox
            margin_x = (x2 - x1) * 0.22
            margin_y = (y2 - y1) * 0.22
            expanded = [
                max(0.0, x1 - margin_x),
                max(0.0, y1 - margin_y),
                min(float(w), x2 + margin_x),
                min(float(h), y2 + margin_y),
            ]
            person_objects: List[str] = []
            for obj in detected_objects:
                ob = obj["bbox"]
                ocx, ocy = (ob[0] + ob[2]) / 2.0, (ob[1] + ob[3]) / 2.0
                if expanded[0] <= ocx <= expanded[2] and expanded[1] <= ocy <= expanded[3]:
                    person_objects.append(obj["label"])

            # Per-person immobility check
            immobility_res = {"is_immobile": False, "immobile_duration_sec": 0.0, "motion_energy": 1.0}
            if immobility_analyzer is not None:
                ix1, iy1 = max(0, int(x1)), max(0, int(y1))
                ix2, iy2 = min(w, int(x2)), min(h, int(y2))
                if ix2 - ix1 >= 8 and iy2 - iy1 >= 8:
                    crop = frame_bgr[iy1:iy2, ix1:ix2]
                    immobility_res = immobility_analyzer.update_and_check(f"{camera_id}_p{tid}", crop)

            persons_out.append(
                {
                    "track_id": tid,
                    "bbox": bbox,
                    "keypoints": kpts,
                    "conf": person.get("conf", 0.0),
                    "seat_key": seat_key,
                    "posture_state": beh["posture_state"],
                    "turn_direction": beh["turn_direction"],
                    "hand_near_face": beh.get("hand_near_face", False),
                    "confidence": beh["confidence"],
                    "angles": beh["angles"],
                    "nearby_objects": sorted(set(person_objects)),
                    "is_immobile": immobility_res.get("is_immobile", False),
                    "immobile_duration_sec": immobility_res.get("immobile_duration_sec", 0.0),
                    "motion_energy": immobility_res.get("motion_energy", 0.0),
                }
            )

        # Detect crowding / close proximity collaboration between pairs
        crowding_pairs: List[Tuple[int, int]] = []
        for i in range(len(persons_out)):
            for j in range(i + 1, len(persons_out)):
                pa = persons_out[i]
                pb = persons_out[j]
                iou = _bbox_iou(pa["bbox"], pb["bbox"])
                wa = pa["bbox"][2] - pa["bbox"][0]
                wb = pb["bbox"][2] - pb["bbox"][0]
                avg_w = max(10.0, (wa + wb) / 2.0)
                ca_x = (pa["bbox"][0] + pa["bbox"][2]) / 2.0
                cb_x = (pb["bbox"][0] + pb["bbox"][2]) / 2.0
                ca_y = (pa["bbox"][1] + pa["bbox"][3]) / 2.0
                cb_y = (pb["bbox"][1] + pb["bbox"][3]) / 2.0
                dist_x = abs(ca_x - cb_x)
                dist_y = abs(ca_y - cb_y)

                if iou > 0.25 or (dist_x < 0.55 * avg_w and dist_y < 0.55 * avg_w):
                    crowding_pairs.append((pa["track_id"], pb["track_id"]))

        phone_detected = any(o["label"] == "cell_phone" for o in detected_objects)
        book_detected = any(o["label"] == "book" for o in detected_objects)

        # Dominant room posture summary (prioritize severe states)
        priority = {
            "COLLAPSE": 5,
            "STANDING": 4,
            "TURN_SIDE": 3,
            "HAND_RAISE": 2,
            "NORMAL_SITTING": 1,
        }
        dominant_state = "ABSENT" if not persons_out else max(
            (p["posture_state"] for p in persons_out),
            key=lambda s: priority.get(s, 0),
        )

        return {
            "people_count": len(persons_out),
            "dominant_state": dominant_state,
            "is_absent": len(persons_out) == 0,
            "persons": persons_out,
            "detected_objects": detected_objects,
            "phone_detected": phone_detected,
            "book_detected": book_detected,
            "crowding_detected": len(crowding_pairs) > 0,
            "crowding_pairs": crowding_pairs,
        }

    @staticmethod
    def draw_overlay(
        frame_bgr: np.ndarray,
        analysis: Optional[Dict[str, Any]],
        seat_rois: Optional[List[Dict[str, Any]]] = None,
        fps: float = 0.0,
        camera_label: str = "",
        engine_name: str = "YOLO11-ONNX-CPU",
    ) -> np.ndarray:
        canvas = frame_bgr.copy()
        h, w = canvas.shape[:2]

        # 1. Draw Seat ROI polygons
        if seat_rois:
            overlay = canvas.copy()
            for roi in seat_rois:
                pts = roi.get("points") or []
                if len(pts) < 3:
                    continue
                poly = np.array([[int(p[0] * w), int(p[1] * h)] for p in pts], dtype=np.int32)
                cv2.fillPoly(overlay, [poly], (255, 180, 40))
                cv2.polylines(canvas, [poly], True, (255, 200, 60), 1, cv2.LINE_AA)
                label = roi.get("label") or roi.get("seatKey") or ""
                if label:
                    cv2.putText(
                        canvas,
                        str(label),
                        (int(poly[0][0]) + 4, max(16, int(poly[0][1]) + 14)),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.42,
                        (255, 230, 120),
                        1,
                        cv2.LINE_AA,
                    )
            cv2.addWeighted(overlay, 0.14, canvas, 0.86, 0, canvas)

        people_count = 0
        if analysis:
            persons = analysis.get("persons", [])
            people_count = len(persons)

            # 2. Draw each tracked person + skeleton
            for p in persons:
                x1, y1, x2, y2 = [int(v) for v in p["bbox"]]
                state = p.get("posture_state", "NORMAL_SITTING")
                color = STATE_COLORS_BGR.get(state, (80, 220, 100))
                if "cell_phone" in p.get("nearby_objects", []):
                    color = (0, 0, 255)

                cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 2, cv2.LINE_AA)

                # Skeleton keypoints & limbs
                kpts = p.get("keypoints", [])
                for i1, i2 in COCO_SKELETON:
                    if _kp_valid(kpts, i1) and _kp_valid(kpts, i2):
                        pt1 = (int(kpts[i1][0]), int(kpts[i1][1]))
                        pt2 = (int(kpts[i2][0]), int(kpts[i2][1]))
                        cv2.line(canvas, pt1, pt2, color, 2, cv2.LINE_AA)
                for kp in kpts:
                    if kp[2] >= KP_MIN_CONF:
                        cv2.circle(canvas, (int(kp[0]), int(kp[1])), 3, (255, 255, 255), -1)

                seat_tag = f" | {p['seat_key']}" if p.get("seat_key") else ""
                obj_tag = f" | +{','.join(p['nearby_objects'])}" if p.get("nearby_objects") else ""
                tag = f"ID#{p['track_id']}{seat_tag} | {state}{obj_tag}"
                (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.42, 1)
                label_y = max(th + 6, y1)
                cv2.rectangle(canvas, (x1, label_y - th - 6), (x1 + tw + 8, label_y), color, -1)
                cv2.putText(
                    canvas,
                    tag,
                    (x1 + 4, label_y - 4),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.42,
                    (15, 15, 15),
                    1,
                    cv2.LINE_AA,
                )

            # 3. Draw detected prohibited objects
            for obj in analysis.get("detected_objects", []):
                ox1, oy1, ox2, oy2 = [int(v) for v in obj["bbox"]]
                lbl = f"{obj['label']} {int(obj['conf'] * 100)}%"
                ocolor = (0, 40, 255) if obj["label"] == "cell_phone" else (0, 210, 255)
                cv2.rectangle(canvas, (ox1, oy1), (ox2, oy2), ocolor, 2, cv2.LINE_AA)
                cv2.putText(
                    canvas,
                    lbl,
                    (ox1, max(14, oy1 - 4)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.44,
                    ocolor,
                    1,
                    cv2.LINE_AA,
                )

        # 4. Top-left HUD banner
        hud = f"{camera_label or 'CCTV'} | {engine_name} | People: {people_count} | {fps:.1f} FPS"
        (hw, hh), _ = cv2.getTextSize(hud, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
        cv2.rectangle(canvas, (8, 8), (18 + hw, 18 + hh), (15, 20, 35), -1)
        cv2.putText(canvas, hud, (13, 13 + hh), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (110, 240, 255), 1, cv2.LINE_AA)
        return canvas
