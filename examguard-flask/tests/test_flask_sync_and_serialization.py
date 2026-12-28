# ==============================================================================
# EXAMGUARD AI - FLASK REGRESSION TESTS (BUG-03 & BUG-04)
# ==============================================================================

import datetime
import os
import sys
import time
import unittest
from unittest.mock import patch

FLASK_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_ROOT = os.path.dirname(FLASK_DIR)
if FLASK_DIR not in sys.path:
    sys.path.insert(0, FLASK_DIR)
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

import app as flask_module
from app import app as flask_app, serialize_data
from surveillance.auth_helper import compute_flask_hmac
from surveillance.config import SurveillanceConfig


def _auth_headers(method: str, path: str) -> dict:
    ts = str(int(time.time()))
    sig = compute_flask_hmac(SurveillanceConfig.INTERNAL_AI_SECRET, method, path, ts)
    return {
        "x-internal-timestamp": ts,
        "x-internal-signature": sig,
    }


class _FakeCollection:
    def __init__(self, docs):
        self._docs = list(docs)

    def find(self, query=None):
        return list(self._docs)


class _FakeMongoDB:
    def __init__(self, *, departments=None, classes=None, teachers=None, students=None, examsessions=None, examstudents=None):
        self.departments = _FakeCollection(departments or [])
        self.classes = _FakeCollection(classes or [])
        self.teachers = _FakeCollection(teachers or [])
        self.students = _FakeCollection(students or [])
        self.examsessions = _FakeCollection(examsessions or [])
        self.examstudents = _FakeCollection(examstudents or [])


class _FakeCursor:
    def __init__(self, *, session_rows=None, captured_queries=None):
        self._session_rows = session_rows or []
        self._captured = captured_queries if captured_queries is not None else []
        self._last_result = []
        self.lastrowid = 100

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, sql, params=None):
        normalized = " ".join(str(sql).split())
        self._captured.append((normalized, params))
        upper = normalized.upper()

        if "FROM CA_THI" in upper and upper.startswith("SELECT"):
            self._last_result = list(self._session_rows)
            return

        if "INFORMATION_SCHEMA.COLUMNS" in upper:
            if "COUNT(*)" in upper:
                self._last_result = [{"cnt": 1}]
                return
            col_name = None
            if params and len(params) >= 1:
                col_name = str(params[-1]).lower()
            if "hinh_thuc_thi" in upper or col_name == "hinh_thuc_thi":
                self._last_result = [{"COLUMN_TYPE": "enum('LAB_PC','BYOD_LAPTOP','ONLINE_QUIZ')"}]
                return
            if "trang_thai_ca" in upper or col_name == "trang_thai_ca":
                self._last_result = [{"COLUMN_TYPE": "enum('UPCOMING','ACTIVE','FINISHED')"}]
                return
            if "face_status" in upper or col_name == "face_status":
                self._last_result = [{"COLUMN_TYPE": "enum('NOT_ENROLLED','PENDING_APPROVAL','APPROVED','REJECTED')"}]
                return
            self._last_result = [
                {"COLUMN_NAME": "hinh_thuc_thi", "COLUMN_TYPE": "enum('LAB_PC','BYOD_LAPTOP','ONLINE_QUIZ')"},
                {"COLUMN_NAME": "trang_thai_ca", "COLUMN_TYPE": "enum('UPCOMING','ACTIVE','FINISHED')"},
                {"COLUMN_NAME": "face_status", "COLUMN_TYPE": "enum('NOT_ENROLLED','PENDING_APPROVAL','APPROVED','REJECTED')"},
            ]
            return

        if upper.startswith("SELECT ID, MA_KHOA FROM KHOA"):
            self._last_result = [{"id": 1, "ma_khoa": "CNTT"}]
        elif upper.startswith("SELECT ID FROM KHOA"):
            self._last_result = [{"id": 1}]
        elif upper.startswith("SELECT ID, MA_LOP FROM LOP"):
            self._last_result = [{"id": 1, "ma_lop": "K23CNT3"}]
        elif upper.startswith("SELECT ID FROM LOP"):
            self._last_result = [{"id": 1}]
        elif upper.startswith("SELECT ID FROM USERS"):
            self._last_result = []
        elif upper.startswith("SELECT ID FROM SINH_VIEN"):
            self._last_result = [{"id": 50}]
        elif upper.startswith("SELECT ID FROM CA_THI"):
            self._last_result = [{"id": 77}]
        elif upper.startswith("SELECT ID FROM MON_HOC"):
            self._last_result = [{"id": 1}]
        elif upper.startswith("SELECT ID FROM PHONG_THI"):
            self._last_result = [{"id": 1}]
        elif upper.startswith("SELECT ID FROM HOC_KY"):
            self._last_result = [{"id": 1}]
        elif upper.startswith("INSERT INTO USERS"):
            self.lastrowid += 1
            self._last_result = []
        else:
            self._last_result = []

    def fetchall(self):
        return list(self._last_result)

    def fetchone(self):
        return self._last_result[0] if self._last_result else None


class _FakeConn:
    def __init__(self, *, session_rows=None, captured_queries=None):
        self.session_rows = session_rows
        self.captured_queries = captured_queries if captured_queries is not None else []
        self.closed = False

    def cursor(self):
        return _FakeCursor(session_rows=self.session_rows, captured_queries=self.captured_queries)

    def close(self):
        self.closed = True


class TestFlaskSyncAndSerialization(unittest.TestCase):
    # =========================================================================
    # BUG-03: serialize_data & GET /api/flask/exam-sessions with timedelta
    # =========================================================================
    def test_01_serialize_data_handles_timedelta_variants(self):
        self.assertEqual(serialize_data(datetime.timedelta(hours=8, minutes=30, seconds=5)), "08:30:05")
        self.assertEqual(serialize_data(datetime.timedelta(0)), "00:00:00")
        self.assertEqual(serialize_data(datetime.timedelta(hours=25, minutes=2, seconds=3)), "25:02:03")
        self.assertEqual(serialize_data(datetime.timedelta(hours=-1, minutes=-5, seconds=-9)), "-01:05:09")

        nested = {
            "sessions": [
                {"gio_bat_dau": datetime.timedelta(hours=8), "gio_ket_thuc": datetime.timedelta(hours=9, minutes=30)},
            ]
        }
        out = serialize_data(nested)
        self.assertEqual(out["sessions"][0]["gio_bat_dau"], "08:00:00")
        self.assertEqual(out["sessions"][0]["gio_ket_thuc"], "09:30:00")

    def test_02_get_exam_sessions_returns_200_on_timedelta_rows(self):
        fake_rows = [
            {
                "id": 1,
                "ma_ca_thi": "CA-TD-01",
                "ten_ca_thi": "Ca Timedelta Test",
                "hinh_thuc_thi": "ONLINE_QUIZ",
                "de_thi_mongo_id": "660000000000000000000001",
                "ngay_thi": datetime.date(2026, 12, 27),
                "gio_bat_dau": datetime.timedelta(hours=8, minutes=0, seconds=0),
                "gio_ket_thuc": datetime.timedelta(hours=9, minutes=30, seconds=0),
                "trang_thai_ca": "ACTIVE",
                "ma_mon": "KTLT",
                "ten_mon": "Ky thuat lap trinh",
                "ma_phong": "P302",
                "ten_phong": "Phong 302",
            }
        ]
        client = flask_app.test_client()
        with patch.object(flask_module, "get_mysql_connection", return_value=_FakeConn(session_rows=fake_rows)):
            res = client.get(
                "/api/flask/exam-sessions",
                headers=_auth_headers("GET", "/api/flask/exam-sessions"),
            )

        self.assertEqual(res.status_code, 200)
        payload = res.get_json()
        self.assertTrue(payload["success"])
        self.assertEqual(payload["count"], 1)
        self.assertEqual(payload["data"][0]["gio_bat_dau"], "08:00:00")
        self.assertEqual(payload["data"][0]["gio_ket_thuc"], "09:30:00")
        self.assertEqual(payload["data"][0]["ngay_thi"], "2026-12-27")

    # =========================================================================
    # BUG-04: POST /api/flask/sync-from-mongo maps enums matching init_mysql.sql
    # =========================================================================
    def test_03_sync_from_mongo_maps_face_status_and_session_enums_to_mysql_schema(self):
        valid_face_statuses = {"NOT_ENROLLED", "PENDING_APPROVAL", "APPROVED", "REJECTED"}
        valid_exam_types = {"LAB_PC", "BYOD_LAPTOP", "ONLINE_QUIZ"}
        valid_session_statuses = {"UPCOMING", "ACTIVE", "FINISHED"}

        fake_mongo = _FakeMongoDB(
            departments=[{"_id": "d1", "code": "CNTT", "name": "Cong nghe thong tin"}],
            classes=[{"_id": "c1", "classCode": "K23CNT3", "name": "K23CNT3", "department": "d1"}],
            teachers=[
                {
                    "_id": "t1",
                    "teacherCode": "GV001",
                    "fullName": "Giang Vien Chua KYC",
                    "email": "gv.unreg@examguard.edu.vn",
                    "isFaceRegistered": False,
                },
                {
                    "_id": "t2",
                    "teacherCode": "GV002",
                    "fullName": "Giang Vien Da KYC",
                    "email": "gv.reg@examguard.edu.vn",
                    "isFaceRegistered": True,
                },
            ],
            students=[
                {
                    "_id": "s1",
                    "studentCode": "2310900991",
                    "fullName": "Sinh Vien Chua KYC",
                    "email": "sv.unreg@sinhvien.edu.vn",
                    "class": "c1",
                    "isFaceRegistered": False,
                    "isFaceKyc": False,
                },
                {
                    "_id": "s2",
                    "studentCode": "2310900992",
                    "fullName": "Sinh Vien Da KYC",
                    "email": "sv.reg@sinhvien.edu.vn",
                    "class": "c1",
                    "isFaceKyc": True,
                },
            ],
            examsessions=[
                {
                    "_id": "esess1",
                    "code": "CA-SYNC-01",
                    "title": "Ca Online Exam In Progress",
                    "examType": "ONLINE_EXAM",
                    "status": "IN_PROGRESS",
                    "examPaper": "paper1",
                    "startTime": datetime.datetime(2026, 12, 27, 8, 0),
                    "endTime": datetime.datetime(2026, 12, 27, 9, 30),
                },
                {
                    "_id": "esess2",
                    "code": "CA-SYNC-02",
                    "title": "Ca Quiz Scheduled",
                    "examType": "ONLINE_QUIZ",
                    "status": "SCHEDULED",
                    "examPaper": "paper2",
                    "startTime": datetime.datetime(2026, 12, 28, 10, 0),
                    "endTime": datetime.datetime(2026, 12, 28, 11, 0),
                },
                {
                    "_id": "esess3",
                    "code": "CA-SYNC-03",
                    "title": "Ca Lab Completed",
                    "examType": "LAB_PC",
                    "status": "COMPLETED",
                    "examPaper": "paper3",
                    "startTime": datetime.datetime(2026, 12, 26, 14, 0),
                    "endTime": datetime.datetime(2026, 12, 26, 15, 30),
                },
                {
                    "_id": "esess4",
                    "code": "CA-SYNC-04",
                    "title": "Ca BYOD Cancelled",
                    "examType": "BYOD_LAPTOP",
                    "status": "CANCELLED",
                    "examPaper": "paper4",
                    "startTime": datetime.datetime(2026, 12, 25, 14, 0),
                    "endTime": datetime.datetime(2026, 12, 25, 15, 30),
                },
            ],
        )

        captured_queries = []
        client = flask_app.test_client()
        with patch.object(flask_module, "get_mongo_db", return_value=fake_mongo), patch.object(
            flask_module, "get_mysql_connection", return_value=_FakeConn(captured_queries=captured_queries)
        ):
            res = client.post(
                "/api/flask/sync-from-mongo",
                headers=_auth_headers("POST", "/api/flask/sync-from-mongo"),
            )

        self.assertEqual(res.status_code, 200)
        body = res.get_json()
        self.assertTrue(body["success"])

        teacher_inserts = [p for sql, p in captured_queries if sql.upper().startswith("INSERT INTO GIANG_VIEN")]
        student_inserts = [p for sql, p in captured_queries if sql.upper().startswith("INSERT INTO SINH_VIEN (")]
        session_inserts = [p for sql, p in captured_queries if sql.upper().startswith("INSERT INTO CA_THI")]

        self.assertEqual(len(teacher_inserts), 2)
        self.assertEqual(len(student_inserts), 2)
        self.assertEqual(len(session_inserts), 4)

        for params in teacher_inserts:
            face_status = params[5]
            self.assertNotEqual(face_status, "PENDING", "giang_vien.face_status must never be 'PENDING'")
            self.assertIn(face_status, valid_face_statuses)

        for params in student_inserts:
            face_status = params[5]
            self.assertNotEqual(face_status, "PENDING", "sinh_vien.face_status must never be 'PENDING'")
            self.assertIn(face_status, valid_face_statuses)

        # Verify unregistered teacher/student map to NOT_ENROLLED and registered map to APPROVED
        self.assertEqual(teacher_inserts[0][5], "NOT_ENROLLED")
        self.assertEqual(teacher_inserts[1][5], "APPROVED")
        self.assertEqual(student_inserts[0][5], "NOT_ENROLLED")
        self.assertEqual(student_inserts[1][5], "APPROVED")

        for params in session_inserts:
            hinh_thuc_thi = params[2]
            trang_thai_ca = params[10]
            self.assertIn(hinh_thuc_thi, valid_exam_types, f"Invalid hinh_thuc_thi: {hinh_thuc_thi}")
            self.assertIn(trang_thai_ca, valid_session_statuses, f"Invalid trang_thai_ca: {trang_thai_ca}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
