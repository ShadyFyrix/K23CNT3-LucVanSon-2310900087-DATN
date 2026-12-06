# ==============================================================================
# EXAMGUARD AI - YOLO11 ONNX CPU MULTI-PERSON POSE & OBJECT ENGINE
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import os
import sys
import time
import threading
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from .config import SurveillanceConfig

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

try:
    import onnxruntime as ort
except ImportError:
    ort = None


def _nms(boxes: np.ndarray, scores: np.ndarray, iou_threshold: float) -> List[int]:
    """Fast pure-NumPy Non-Maximum Suppression on [x1, y1, x2, y2] boxes."""
    if len(boxes) == 0:
        return []

    x1 = boxes[:, 0]
    y1 = boxes[:, 1]
    x2 = boxes[:, 2]
    y2 = boxes[:, 3]
    areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)
    order = scores.argsort()[::-1]

    keep: List[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break

        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])

        inter_w = np.maximum(0.0, xx2 - xx1)
        inter_h = np.maximum(0.0, yy2 - yy1)
        inter = inter_w * inter_h
        union = areas[i] + areas[order[1:]] - inter + 1e-6
        iou = inter / union

        inds = np.where(iou <= iou_threshold)[0]
        order = order[inds + 1]

    return keep


class YoloOnnxBehaviorEngine:
    """
    Shared thread-safe ONNX Runtime CPU inference engine for:
    - YOLO11n-Pose: multi-person detection + 17 COCO keypoints
    - YOLO11n: COCO prohibited/exam objects (cell phone, book, laptop)
    """

    PROHIBITED_COCO_CLASSES: Dict[int, str] = {
        67: "cell_phone",
        73: "book",
        63: "laptop",
    }

    def __init__(self):
        self.engine_name = "OPENCV_FALLBACK"
        self.pose_session = None
        self.det_session = None
        self.pose_input_name: Optional[str] = None
        self.det_input_name: Optional[str] = None
        self.pose_input_hw: Tuple[int, int] = (480, 640)
        self.det_input_hw: Tuple[int, int] = (480, 640)

        self._pose_lock = threading.Lock()
        self._det_lock = threading.Lock()
        self._load_error: str = ""

        self._init_sessions()

    @staticmethod
    def _extract_input_hw(session) -> Tuple[int, int]:
        shape = session.get_inputs()[0].shape
        h = shape[2] if len(shape) > 2 and isinstance(shape[2], int) and shape[2] > 0 else 480
        w = shape[3] if len(shape) > 3 and isinstance(shape[3], int) and shape[3] > 0 else 640
        return (int(h), int(w))

    def _init_sessions(self):
        if ort is None:
            self._load_error = "onnxruntime is not installed"
            print(f"[ONNX ENGINE] {self._load_error}")
            return

        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = max(1, int(SurveillanceConfig.ONNX_INTRA_OP_THREADS))
        sess_opts.inter_op_num_threads = max(1, int(SurveillanceConfig.ONNX_INTER_OP_THREADS))
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

        providers = ["CPUExecutionProvider"]

        pose_path = SurveillanceConfig.YOLO_POSE_MODEL_PATH
        det_path = SurveillanceConfig.YOLO_DETECT_MODEL_PATH

        try:
            if os.path.exists(pose_path) and os.path.getsize(pose_path) > 100_000:
                self.pose_session = ort.InferenceSession(pose_path, sess_options=sess_opts, providers=providers)
                self.pose_input_name = self.pose_session.get_inputs()[0].name
                self.pose_input_hw = self._extract_input_hw(self.pose_session)
                print(
                    f"[ONNX ENGINE] Loaded Pose model ({self.pose_input_hw[1]}x{self.pose_input_hw[0]}, "
                    f"CPU threads={sess_opts.intra_op_num_threads})"
                )
        except Exception as exc:
            self._load_error = f"Pose load failed: {exc}"
            print(f"[ONNX ENGINE] {self._load_error}")

        try:
            if os.path.exists(det_path) and os.path.getsize(det_path) > 100_000:
                self.det_session = ort.InferenceSession(det_path, sess_options=sess_opts, providers=providers)
                self.det_input_name = self.det_session.get_inputs()[0].name
                self.det_input_hw = self._extract_input_hw(self.det_session)
                print(
                    f"[ONNX ENGINE] Loaded Object Detect model ({self.det_input_hw[1]}x{self.det_input_hw[0]}, "
                    f"CPU threads={sess_opts.intra_op_num_threads})"
                )
        except Exception as exc:
            self._load_error = f"{self._load_error}; Detect load failed: {exc}".strip("; ")
            print(f"[ONNX ENGINE] Detect load error: {exc}")

        if self.pose_session is not None:
            self.engine_name = "YOLO11_ONNX_CPU"

    @property
    def pose_ready(self) -> bool:
        return self.pose_session is not None

    @property
    def detect_ready(self) -> bool:
        return self.det_session is not None

    @property
    def is_ready(self) -> bool:
        return self.pose_session is not None

    @staticmethod
    def _letterbox(
        frame_bgr: np.ndarray,
        target_hw: Tuple[int, int],
    ) -> Tuple[np.ndarray, float, Tuple[int, int], Tuple[int, int]]:
        orig_h, orig_w = frame_bgr.shape[:2]
        target_h, target_w = target_hw

        scale = min(target_w / float(orig_w), target_h / float(orig_h))
        new_w = max(1, int(round(orig_w * scale)))
        new_h = max(1, int(round(orig_h * scale)))

        dw = (target_w - new_w) / 2.0
        dh = (target_h - new_h) / 2.0

        if (orig_w, orig_h) != (new_w, new_h):
            resized = cv2.resize(frame_bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        else:
            resized = frame_bgr

        top = int(round(dh - 0.1))
        bottom = int(round(dh + 0.1))
        left = int(round(dw - 0.1))
        right = int(round(dw + 0.1))

        # Ensure exact target dimensions regardless of rounding
        padded = cv2.copyMakeBorder(
            resized,
            max(0, top),
            max(0, bottom),
            max(0, left),
            max(0, right),
            cv2.BORDER_CONSTANT,
            value=(114, 114, 114),
        )
        if padded.shape[0] != target_h or padded.shape[1] != target_w:
            padded = cv2.resize(padded, (target_w, target_h), interpolation=cv2.INTER_LINEAR)

        rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
        blob = rgb.transpose(2, 0, 1).astype(np.float32) / 255.0
        blob = np.ascontiguousarray(np.expand_dims(blob, axis=0))
        return blob, scale, (left, top), (orig_w, orig_h)

    def detect_poses(
        self,
        frame_bgr: np.ndarray,
        conf_threshold: Optional[float] = None,
        iou_threshold: Optional[float] = None,
    ) -> List[Dict[str, Any]]:
        """Detect all persons and 17 COCO keypoints in frame_bgr."""
        if not self.pose_ready or frame_bgr is None or frame_bgr.size == 0:
            return []

        conf_th = conf_threshold if conf_threshold is not None else SurveillanceConfig.POSE_CONF_THRESHOLD
        iou_th = iou_threshold if iou_threshold is not None else SurveillanceConfig.NMS_IOU_THRESHOLD

        blob, scale, (pad_x, pad_y), (orig_w, orig_h) = self._letterbox(frame_bgr, self.pose_input_hw)
        with self._pose_lock:
            outputs = self.pose_session.run(None, {self.pose_input_name: blob})

        raw = outputs[0]
        if raw.ndim == 3:
            raw = raw[0]

        # Standard Ultralytics ONNX pose output: [56, N] -> transpose to [N, 56]
        if raw.ndim == 2 and raw.shape[0] in (56, 57) and raw.shape[1] > raw.shape[0]:
            raw = raw.T

        if raw.ndim != 2 or raw.shape[0] == 0:
            return []

        cols = raw.shape[1]
        in_h, in_w = self.pose_input_hw

        # Case A: baked NMS [N, 57] = [x1, y1, x2, y2, conf, cls_or_score, 51 kpts] or [x1,y1,x2,y2,conf,51]
        if cols == 57 and raw.shape[0] <= 500:
            scores = raw[:, 4]
            mask = scores >= conf_th
            raw = raw[mask]
            if len(raw) == 0:
                return []
            boxes = raw[:, :4].copy()
            scores = raw[:, 4].copy()
            kpts = raw[:, 6:].reshape(-1, 17, 3).copy()
        else:
            # Standard [N, 56] = [cx, cy, w, h, conf, 17*3 kpts]
            scores = raw[:, 4]
            mask = scores >= conf_th
            filtered = raw[mask]
            if len(filtered) == 0:
                return []

            cx = filtered[:, 0]
            cy = filtered[:, 1]
            bw = filtered[:, 2]
            bh = filtered[:, 3]

            # Handle normalized coords if exported normalized
            if float(np.max(bw)) <= 2.0 and float(np.max(bh)) <= 2.0:
                cx = cx * in_w
                cy = cy * in_h
                bw = bw * in_w
                bh = bh * in_h

            x1 = cx - bw / 2.0
            y1 = cy - bh / 2.0
            x2 = cx + bw / 2.0
            y2 = cy + bh / 2.0
            boxes_all = np.stack([x1, y1, x2, y2], axis=1)
            scores_all = filtered[:, 4]

            keep = _nms(boxes_all, scores_all, iou_th)
            boxes = boxes_all[keep]
            scores = scores_all[keep]
            kpts = filtered[keep, 5:56].reshape(-1, 17, 3).copy()

            if kpts.size > 0 and float(np.max(kpts[:, :, :2])) <= 2.0:
                kpts[:, :, 0] *= in_w
                kpts[:, :, 1] *= in_h

        # Unpad & unscale back to original image pixels
        results: List[Dict[str, Any]] = []
        for idx in range(len(boxes)):
            bx1 = float(np.clip((boxes[idx, 0] - pad_x) / scale, 0.0, orig_w))
            by1 = float(np.clip((boxes[idx, 1] - pad_y) / scale, 0.0, orig_h))
            bx2 = float(np.clip((boxes[idx, 2] - pad_x) / scale, 0.0, orig_w))
            by2 = float(np.clip((boxes[idx, 3] - pad_y) / scale, 0.0, orig_h))

            if bx2 - bx1 < 8 or by2 - by1 < 8:
                continue

            person_kpts: List[List[float]] = []
            for k in range(17):
                kx = float(np.clip((kpts[idx, k, 0] - pad_x) / scale, 0.0, orig_w))
                ky = float(np.clip((kpts[idx, k, 1] - pad_y) / scale, 0.0, orig_h))
                kc = float(kpts[idx, k, 2])
                person_kpts.append([round(kx, 1), round(ky, 1), round(kc, 3)])

            results.append(
                {
                    "bbox": [round(bx1, 1), round(by1, 1), round(bx2, 1), round(by2, 1)],
                    "conf": round(float(scores[idx]), 3),
                    "keypoints": person_kpts,
                }
            )

        return results

    def detect_objects(
        self,
        frame_bgr: np.ndarray,
        conf_threshold: Optional[float] = None,
        iou_threshold: Optional[float] = None,
        target_classes: Optional[Dict[int, str]] = None,
    ) -> List[Dict[str, Any]]:
        """Detect prohibited / monitored COCO objects (cell_phone, book, laptop) in frame_bgr."""
        if not self.detect_ready or frame_bgr is None or frame_bgr.size == 0:
            return []

        conf_th = conf_threshold if conf_threshold is not None else SurveillanceConfig.OBJ_CONF_THRESHOLD
        iou_th = iou_threshold if iou_threshold is not None else SurveillanceConfig.NMS_IOU_THRESHOLD
        allowed = target_classes if target_classes is not None else self.PROHIBITED_COCO_CLASSES

        blob, scale, (pad_x, pad_y), (orig_w, orig_h) = self._letterbox(frame_bgr, self.det_input_hw)
        with self._det_lock:
            outputs = self.det_session.run(None, {self.det_input_name: blob})

        raw = outputs[0]
        if raw.ndim == 3:
            raw = raw[0]

        # Standard Ultralytics ONNX detect output: [84, N] -> transpose to [N, 84]
        if raw.ndim == 2 and raw.shape[0] == 84 and raw.shape[1] > raw.shape[0]:
            raw = raw.T

        if raw.ndim != 2 or raw.shape[0] == 0:
            return []

        in_h, in_w = self.det_input_hw
        detections: List[Dict[str, Any]] = []

        if raw.shape[1] == 6 and raw.shape[0] <= 500:
            # Baked NMS [x1, y1, x2, y2, conf, class_id]
            for row in raw:
                sc = float(row[4])
                cid = int(row[5])
                if sc >= conf_th and cid in allowed:
                    bx1 = float(np.clip((row[0] - pad_x) / scale, 0.0, orig_w))
                    by1 = float(np.clip((row[1] - pad_y) / scale, 0.0, orig_h))
                    bx2 = float(np.clip((row[2] - pad_x) / scale, 0.0, orig_w))
                    by2 = float(np.clip((row[3] - pad_y) / scale, 0.0, orig_h))
                    detections.append(
                        {
                            "bbox": [round(bx1, 1), round(by1, 1), round(bx2, 1), round(by2, 1)],
                            "conf": round(sc, 3),
                            "class_id": cid,
                            "label": allowed[cid],
                        }
                    )
            return detections

        # Standard [N, 84] = [cx, cy, w, h, 80 class scores]
        class_scores = raw[:, 4:]
        class_ids = np.argmax(class_scores, axis=1)
        scores = class_scores[np.arange(len(class_scores)), class_ids]

        allowed_mask = np.isin(class_ids, list(allowed.keys())) & (scores >= conf_th)
        if not np.any(allowed_mask):
            return []

        filtered_raw = raw[allowed_mask]
        filtered_cids = class_ids[allowed_mask]
        filtered_scores = scores[allowed_mask]

        cx = filtered_raw[:, 0]
        cy = filtered_raw[:, 1]
        bw = filtered_raw[:, 2]
        bh = filtered_raw[:, 3]

        if float(np.max(bw)) <= 2.0 and float(np.max(bh)) <= 2.0:
            cx = cx * in_w
            cy = cy * in_h
            bw = bw * in_w
            bh = bh * in_h

        boxes_all = np.stack([cx - bw / 2.0, cy - bh / 2.0, cx + bw / 2.0, cy + bh / 2.0], axis=1)

        # Class-wise NMS
        for cid in np.unique(filtered_cids):
            cls_idx = np.where(filtered_cids == cid)[0]
            cls_boxes = boxes_all[cls_idx]
            cls_scores = filtered_scores[cls_idx]
            keep = _nms(cls_boxes, cls_scores, iou_th)
            for k in keep:
                b = cls_boxes[k]
                bx1 = float(np.clip((b[0] - pad_x) / scale, 0.0, orig_w))
                by1 = float(np.clip((b[1] - pad_y) / scale, 0.0, orig_h))
                bx2 = float(np.clip((b[2] - pad_x) / scale, 0.0, orig_w))
                by2 = float(np.clip((b[3] - pad_y) / scale, 0.0, orig_h))
                if bx2 - bx1 < 4 or by2 - by1 < 4:
                    continue
                detections.append(
                    {
                        "bbox": [round(bx1, 1), round(by1, 1), round(bx2, 1), round(by2, 1)],
                        "conf": round(float(cls_scores[k]), 3),
                        "class_id": int(cid),
                        "label": allowed[int(cid)],
                    }
                )

        return detections

    def infer_frame(self, frame_bgr: np.ndarray, run_objects: bool = True) -> Dict[str, Any]:
        """Run multi-person pose + optional prohibited object detection with latency stats."""
        t0 = time.perf_counter()
        poses = self.detect_poses(frame_bgr)
        objects = self.detect_objects(frame_bgr) if (run_objects and self.detect_ready) else []
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        return {
            "engine": self.engine_name,
            "poses": poses,
            "objects": objects,
            "inference_ms": round(elapsed_ms, 2),
        }


_ENGINE_SINGLETON: Optional[YoloOnnxBehaviorEngine] = None
_ENGINE_LOCK = threading.Lock()


def get_onnx_engine() -> YoloOnnxBehaviorEngine:
    global _ENGINE_SINGLETON
    if _ENGINE_SINGLETON is None:
        with _ENGINE_LOCK:
            if _ENGINE_SINGLETON is None:
                _ENGINE_SINGLETON = YoloOnnxBehaviorEngine()
    return _ENGINE_SINGLETON
