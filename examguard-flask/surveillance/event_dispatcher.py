# ==============================================================================
# EXAMGUARD AI - ASYNCHRONOUS EVENT DISPATCHER & HYSTERESIS DEBOUNCER
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# ==============================================================================

import hashlib
import hmac
import json
import queue
import threading
import time
from typing import Any, Callable, Dict, Optional

import requests

from .config import SurveillanceConfig


SEVERITY_PENALTY_MAP = {
    "ABSENT": ("CRITICAL", 20),
    "COLLAPSE": ("HIGH", 0),       # Sự cố y tế - cảnh báo khẩn, không trừ điểm
    "STANDING": ("HIGH", 15),
    "TURN_SIDE": ("MEDIUM", 8),
    "HAND_RAISE": ("LOW", 0),      # Thí sinh giơ tay gọi giám thị - không trừ điểm
    "IRREGULAR_POSTURE": ("MEDIUM", 5),
    "PHONE_DETECTED": ("HIGH", 20),
    "BOOK_DETECTED": ("MEDIUM", 10),
    "CROWDING_DETECTED": ("HIGH", 15),
    "PROLONGED_IMMOBILITY": ("HIGH", 15),
}

def get_debounce_sec(event_state: str) -> float:
    mapping = {
        "ABSENT": SurveillanceConfig.DEBOUNCE_ABSENT_SEC,
        "STANDING": SurveillanceConfig.DEBOUNCE_STANDING_SEC,
        "COLLAPSE": SurveillanceConfig.DEBOUNCE_COLLAPSE_SEC,
        "TURN_SIDE": SurveillanceConfig.DEBOUNCE_TURN_SIDE_SEC,
        "HAND_RAISE": SurveillanceConfig.DEBOUNCE_HAND_RAISE_SEC,
        "CROWDING": SurveillanceConfig.DEBOUNCE_CROWDING_SEC,
    }
    return float(mapping.get(event_state, SurveillanceConfig.DEBOUNCE_ABSENT_SEC))


class EventDispatcher:
    """
    Bộ quản lý phát tán sự kiện bất đồng bộ và bộ lọc trễ trạng thái (Hysteresis Filter).
    Đảm bảo:
    1. Chỉ phát sự kiện khi trạng thái duy trì đủ lâu (Debounce 1.5s - 45s).
    2. Chỉ phát khi có sự chuyển giao trạng thái hoặc hết thời gian cooldown.
    3. Hàng đợi worker chạy ngầm, không làm chậm luồng Flask hay luồng Camera CCTV.
    """

    def __init__(self, webhook_url: str = SurveillanceConfig.NODE_CORE_WEBHOOK_URL):
        self.webhook_url = webhook_url
        self._event_queue: queue.Queue = queue.Queue(maxsize=1000)
        self._states: Dict[str, Dict[str, Any]] = {}
        self._direct_cooldowns: Dict[str, float] = {}
        self._lock = threading.Lock()
        self._op_counter = 0

        self._worker_thread = threading.Thread(target=self._process_queue, daemon=True)
        self._worker_thread.start()

    def filter_and_enqueue(
        self,
        entity_id: str,
        current_state: str,
        is_immobile: bool,
        metadata: Dict[str, Any],
        is_cctv: bool = False,
        snapshot_provider: Optional[Callable[[], str]] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Lọc trạng thái tư thế qua bộ đệm trễ Hysteresis.
        Nếu đủ điều kiện vi phạm mới gọi snapshot_provider() và đưa vào hàng đợi webhook.
        """
        now = time.time()
        with self._lock:
            self._op_counter += 1
            if self._op_counter % 200 == 0 or len(self._states) > 1000:
                cutoff = now - 600.0
                self._states = {
                    k: v for k, v in self._states.items()
                    if max(v.get("state_first_seen_time", 0.0), v.get("last_event_time", 0.0)) > cutoff
                }
                self._direct_cooldowns = {
                    k: ts for k, ts in self._direct_cooldowns.items() if ts > cutoff
                }
            if entity_id not in self._states:
                self._states[entity_id] = {
                    "confirmed_state": current_state,
                    "candidate_state": current_state,
                    "state_first_seen_time": now,
                    "last_event_time": 0.0,
                    "immobile_alert_sent": False,
                }
                return None

            st = self._states[entity_id]

            # 1. Xử lý sự kiện Bất động kéo dài (Immobility Alert)
            if is_immobile and not st["immobile_alert_sent"]:
                st["immobile_alert_sent"] = True
                meta = dict(metadata)
                if snapshot_provider and not meta.get("snapshot_base64"):
                    snap = snapshot_provider()
                    if snap:
                        meta["snapshot_base64"] = snap
                event = {
                    "entity_id": entity_id,
                    "event_type": "PROLONGED_IMMOBILITY",
                    "severity": "HIGH",
                    "penalty": 15,
                    "source": "CCTV_SURVEILLANCE" if is_cctv else "CANDIDATE_WEBCAM",
                    "metadata": meta,
                    "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now)),
                }
                self._safe_enqueue(event)
                return event
            elif not is_immobile:
                st["immobile_alert_sent"] = False

            # 2. Xử lý biến đổi tư thế / hành vi
            if current_state != st["confirmed_state"]:
                if current_state != st["candidate_state"]:
                    st["candidate_state"] = current_state
                    st["state_first_seen_time"] = now
                    return None

                dwell_time = now - st["state_first_seen_time"]
                required_debounce = get_debounce_sec(current_state)

                if dwell_time >= required_debounce:
                    prev_confirmed = st["confirmed_state"]
                    st["confirmed_state"] = current_state
                    st["last_event_time"] = now

                    if current_state in ("ABSENT", "STANDING", "COLLAPSE", "TURN_SIDE", "HAND_RAISE", "IRREGULAR_POSTURE"):
                        sev, pen = SEVERITY_PENALTY_MAP.get(current_state, ("LOW", 0))
                        meta = dict(metadata)
                        if snapshot_provider and not meta.get("snapshot_base64"):
                            snap = snapshot_provider()
                            if snap:
                                meta["snapshot_base64"] = snap

                        event = {
                            "entity_id": entity_id,
                            "event_type": f"POSTURE_{current_state}",
                            "previous_state": prev_confirmed,
                            "current_state": current_state,
                            "severity": sev,
                            "penalty": pen,
                            "source": "CCTV_SURVEILLANCE" if is_cctv else "CANDIDATE_WEBCAM",
                            "metadata": meta,
                            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now)),
                        }
                        self._safe_enqueue(event)
                        return event
            else:
                st["candidate_state"] = current_state
                st["state_first_seen_time"] = now

        return None

    def dispatch_direct_event(
        self,
        entity_id: str,
        event_type: str,
        metadata: Dict[str, Any],
        is_cctv: bool = True,
        cooldown_sec: float = 15.0,
        snapshot_provider: Optional[Callable[[], str]] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Gửi sự kiện trực tiếp (PHONE_DETECTED, BOOK_DETECTED, CROWDING_DETECTED) kèm cooldown chống spam.
        """
        now = time.time()
        cd_key = f"{entity_id}::{event_type}"
        with self._lock:
            last_sent = self._direct_cooldowns.get(cd_key, 0.0)
            if now - last_sent < cooldown_sec:
                return None
            self._direct_cooldowns[cd_key] = now

        sev, pen = SEVERITY_PENALTY_MAP.get(event_type, ("MEDIUM", 10))
        meta = dict(metadata)
        if snapshot_provider and not meta.get("snapshot_base64"):
            snap = snapshot_provider()
            if snap:
                meta["snapshot_base64"] = snap

        event = {
            "entity_id": entity_id,
            "event_type": event_type,
            "severity": sev,
            "penalty": pen,
            "source": "CCTV_SURVEILLANCE" if is_cctv else "CANDIDATE_WEBCAM",
            "metadata": meta,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now)),
        }
        self._safe_enqueue(event)
        return event

    def _safe_enqueue(self, event: Dict[str, Any]):
        try:
            self._event_queue.put_nowait(event)
        except queue.Full:
            print("[SURVEILLANCE WARNING] Event Queue đầy, bỏ qua sự kiện mới nhất để bảo vệ RAM.")

    def _process_queue(self):
        """Worker chạy ngầm lấy sự kiện và bắn Webhook sang Node.js Backend."""
        while True:
            try:
                event = self._event_queue.get(timeout=2.0)
                try:
                    raw_body = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
                    ts_str = str(int(time.time()))
                    sig = hmac.new(
                        SurveillanceConfig.INTERNAL_AI_SECRET.encode("utf-8"),
                        f"{ts_str}.{raw_body}".encode("utf-8"),
                        hashlib.sha256,
                    ).hexdigest()
                    headers = {
                        "Content-Type": "application/json",
                        "x-internal-timestamp": ts_str,
                        "x-internal-signature": sig,
                    }
                    resp = requests.post(self.webhook_url, data=raw_body.encode("utf-8"), headers=headers, timeout=4.0)
                    if resp.status_code >= 400:
                        print(f"[SURVEILLANCE WEBHOOK WARN] HTTP {resp.status_code}: {resp.text[:200]}")
                except Exception as req_err:
                    print(f"[SURVEILLANCE WEBHOOK ERR] Không gửi được webhook tới {self.webhook_url}: {req_err}")
                finally:
                    self._event_queue.task_done()
            except queue.Empty:
                continue
            except Exception:
                pass
