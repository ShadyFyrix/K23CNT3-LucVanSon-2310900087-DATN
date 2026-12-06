# ==============================================================================
# EXAMGUARD AI - LIGHTWEIGHT MULTI-PERSON IOU + CENTROID TRACKER
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import math
from typing import Any, Dict, List, Tuple


def _bbox_iou(a: List[float], b: List[float]) -> float:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b

    ix1 = max(ax1, bx1)
    iy1 = max(ay1, by1)
    ix2 = min(ax2, bx2)
    iy2 = min(ay2, by2)

    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0.0:
        return 0.0

    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    return inter / (area_a + area_b - inter + 1e-6)


def _bbox_center(b: List[float]) -> Tuple[float, float]:
    return ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0)


class MultiPersonTracker:
    """
    Bộ theo dõi đa người (Multi-Object Tracking) nhẹ cho mỗi Camera CCTV.
    Gán track_id ổn định qua từng frame để phân tích hành vi & bất động theo từng cá nhân.
    """

    def __init__(self, iou_threshold: float = 0.25, max_missed_frames: int = 10, ema_alpha: float = 0.65):
        self.iou_threshold = iou_threshold
        self.max_missed_frames = max_missed_frames
        self.ema_alpha = ema_alpha
        self._next_id = 1
        self._tracks: Dict[int, Dict[str, Any]] = {}

    def update(self, detections: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Cập nhật tập detection mới (từ YOLO11n-Pose) và trả về danh sách người kèm track_id.
        """
        if not self._tracks:
            results: List[Dict[str, Any]] = []
            for det in detections:
                tid = self._create_track(det)
                results.append(self._format_output(tid, det))
            return results

        track_ids = list(self._tracks.keys())
        pairs: List[Tuple[float, int, int]] = []

        for t_idx, tid in enumerate(track_ids):
            tb = self._tracks[tid]["bbox"]
            tcx, tcy = _bbox_center(tb)
            diag = max(20.0, math.hypot(tb[2] - tb[0], tb[3] - tb[1]))

            for d_idx, det in enumerate(detections):
                db = det["bbox"]
                dcx, dcy = _bbox_center(db)
                iou = _bbox_iou(tb, db)
                dist_norm = math.hypot(dcx - tcx, dcy - tcy) / diag

                # Match if sufficient IoU OR close centroid (< 0.65 box diagonal)
                if iou >= self.iou_threshold or dist_norm <= 0.65:
                    score = iou + max(0.0, 0.5 - dist_norm * 0.5)
                    pairs.append((score, tid, d_idx))

        pairs.sort(key=lambda item: item[0], reverse=True)
        matched_tracks = set()
        matched_dets = set()
        outputs: List[Dict[str, Any]] = []

        for _, tid, d_idx in pairs:
            if tid in matched_tracks or d_idx in matched_dets:
                continue
            matched_tracks.add(tid)
            matched_dets.add(d_idx)

            det = detections[d_idx]
            tr = self._tracks[tid]
            old_b = tr["bbox"]
            new_b = det["bbox"]
            a = self.ema_alpha
            smoothed_bbox = [
                round(a * new_b[i] + (1.0 - a) * old_b[i], 1) for i in range(4)
            ]
            tr["bbox"] = smoothed_bbox
            tr["keypoints"] = det.get("keypoints", [])
            tr["conf"] = det.get("conf", 0.0)
            tr["missed"] = 0
            tr["age"] += 1
            outputs.append(self._format_output(tid, det, override_bbox=smoothed_bbox))

        # Unmatched existing tracks -> increment missed count and prune stale
        for tid in track_ids:
            if tid not in matched_tracks:
                self._tracks[tid]["missed"] += 1
                if self._tracks[tid]["missed"] > self.max_missed_frames:
                    del self._tracks[tid]

        # Unmatched new detections -> create new tracks
        for d_idx, det in enumerate(detections):
            if d_idx not in matched_dets:
                tid = self._create_track(det)
                outputs.append(self._format_output(tid, det))

        outputs.sort(key=lambda item: item["track_id"])
        return outputs

    def _create_track(self, det: Dict[str, Any]) -> int:
        tid = self._next_id
        self._next_id += 1
        self._tracks[tid] = {
            "bbox": list(det["bbox"]),
            "keypoints": det.get("keypoints", []),
            "conf": det.get("conf", 0.0),
            "missed": 0,
            "age": 1,
        }
        return tid

    def _format_output(
        self,
        tid: int,
        det: Dict[str, Any],
        override_bbox: List[float] = None,
    ) -> Dict[str, Any]:
        bbox = override_bbox if override_bbox is not None else list(det["bbox"])
        cx, cy = _bbox_center(bbox)
        return {
            "track_id": tid,
            "bbox": bbox,
            "center": [round(cx, 1), round(cy, 1)],
            "conf": det.get("conf", 0.0),
            "keypoints": det.get("keypoints", []),
            "age": self._tracks[tid]["age"],
        }

    def reset(self):
        self._tracks.clear()
        self._next_id = 1
