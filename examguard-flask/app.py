# ==============================================================================
# EXAMGUARD AI - FLASK CORE GOVERNANCE & REGISTRY MICROSERVICE
# ĐỒ ÁN TỐT NGHIỆP: Sinh viên Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3
# Nền tảng: Python Flask + MySQL 8.0 + MongoDB 7.0 + RESTful API
# ==============================================================================

import os
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", "16777216")
import re
import secrets
import sys
import datetime
from decimal import Decimal

# Đảm bảo UTF-8 output trên Windows console
if sys.stdout.encoding != 'utf-8':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
from flask import Flask, jsonify, request
from flask_cors import CORS
from dotenv import load_dotenv
import pymysql
import pymysql.cursors
from pymongo import MongoClient
from bson import ObjectId

# Nạp cấu hình môi trường
load_dotenv()

# Nạp Blueprint Giám sát Tư thế & Camera Phòng Thi (Surveillance Microservice)
from surveillance import surveillance_bp
from surveillance.auth_helper import verify_flask_request

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024  # 10 MB cap

_cors_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()]
if _cors_origins:
    CORS(app, origins=_cors_origins, supports_credentials=False)

app.register_blueprint(surveillance_bp)

# Cấu hình kết nối
MYSQL_HOST = os.getenv("MYSQL_HOST", "localhost")
MYSQL_PORT = int(os.getenv("MYSQL_PORT", 3306))
MYSQL_USER = os.getenv("MYSQL_USER", "root")
MYSQL_PASSWORD = os.getenv("MYSQL_PASSWORD", "")
MYSQL_DATABASE = os.getenv("MYSQL_DATABASE", "examguard_db")
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017/examguard_ai_db")
FLASK_PORT = int(os.getenv("FLASK_PORT", 5000))
FLASK_HOST = os.getenv("FLASK_HOST", "127.0.0.1")

_MONGO_CLIENT = None


def _mask_rtsp_url(url):
    if not url or not isinstance(url, str):
        return url
    return re.sub(r"(?i)^((?:rtsps?|https?)://)([^:@/\s]+):([^@/\s]+)@", r"\1***:***@", url)


@app.before_request
def _global_internal_auth_guard():
    """Protect all Flask & Surveillance endpoints except sanitized /api/flask/health."""
    if request.path == "/api/flask/health":
        return None
    return verify_flask_request()

# Custom JSON Encoder để xử lý datetime, timedelta, Decimal và ObjectId
def serialize_data(data):
    if isinstance(data, list):
        return [serialize_data(item) for item in data]
    elif isinstance(data, dict):
        return {key: serialize_data(val) for key, val in data.items()}
    elif isinstance(data, (datetime.datetime, datetime.date, datetime.time)):
        return data.isoformat()
    elif isinstance(data, datetime.timedelta):
        total_seconds = int(data.total_seconds())
        sign = "-" if total_seconds < 0 else ""
        hours, remainder = divmod(abs(total_seconds), 3600)
        minutes, seconds = divmod(remainder, 60)
        return f"{sign}{hours:02d}:{minutes:02d}:{seconds:02d}"
    elif isinstance(data, Decimal):
        return float(data)
    elif isinstance(data, ObjectId):
        return str(data)
    return data

def get_mysql_connection():
    """Tạo kết nối tới cơ sở dữ liệu MySQL"""
    return pymysql.connect(
        host=MYSQL_HOST,
        port=MYSQL_PORT,
        user=MYSQL_USER,
        password=MYSQL_PASSWORD,
        database=MYSQL_DATABASE,
        cursorclass=pymysql.cursors.DictCursor,
        charset='utf8mb4',
        autocommit=True
    )

def get_mongo_db():
    """Tái sử dụng một kết nối MongoClient duy nhất toàn cục để tránh rò rỉ socket."""
    global _MONGO_CLIENT
    if _MONGO_CLIENT is None:
        _MONGO_CLIENT = MongoClient(MONGO_URI, serverSelectionTimeoutMS=2500)
    return _MONGO_CLIENT.get_database()

# ------------------------------------------------------------------------------
# 1. ROOT & HEALTHCHECK ENDPOINTS
# ------------------------------------------------------------------------------
@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "success": True,
        "service": "ExamGuard AI - Flask Core Service",
        "author": "Lục Văn Sơn - MSV: 2310900087 - Lớp: K23CNT3",
        "stack": {
            "backend": "Python Flask",
            "relational_db": "MySQL 8.0 (examguard_db)",
            "document_db": "MongoDB 7.0 (examguard_ai_db)",
            "frontend": "ReactJS (React 19) + TailwindCSS v4"
        },
        "endpoints": [
            "/api/flask/health",
            "/api/flask/departments",
            "/api/flask/classes",
            "/api/flask/students",
            "/api/flask/teachers",
            "/api/flask/exam-sessions",
            "/api/flask/rooms",
            "/api/flask/stats",
            "/api/flask/sync-from-mongo",
            "/api/surveillance/candidate/inspect-frame",
            "/api/surveillance/cctv/register",
            "/api/surveillance/cctv/stop",
            "/api/surveillance/cctv/streams",
            "/api/surveillance/metrics"
        ]
    })

@app.route("/api/flask/health", methods=["GET"])
def healthcheck():
    mysql_status = "DISCONNECTED"
    mysql_version = None
    mongo_status = "DISCONNECTED"

    # Kiểm tra MySQL
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("SELECT VERSION() AS ver, DATABASE() AS db;")
            res = cursor.fetchone()
            mysql_status = "CONNECTED"
            mysql_version = f"MySQL {res['ver']} (DB: {res['db']})"
        conn.close()
    except Exception:
        mysql_status = "ERROR"

    # Kiểm tra MongoDB
    try:
        db = get_mongo_db()
        db.command("ping")
        mongo_status = "CONNECTED"
    except Exception:
        mongo_status = "ERROR"

    return jsonify({
        "success": True,
        "service": "ExamGuard AI - Flask Backend Service",
        "port": FLASK_PORT,
        "status": "HEALTHY" if (mysql_status == "CONNECTED" and mongo_status == "CONNECTED") else "DEGRADED",
        "mysql": {
            "status": mysql_status,
            "version": mysql_version,
        },
        "mongodb": {
            "status": mongo_status,
        },
        "server_time": datetime.datetime.now().isoformat()
    })

# ------------------------------------------------------------------------------
# 2. QUẢN LÝ KHOA (DEPARTMENTS) - MYSQL
# ------------------------------------------------------------------------------
@app.route("/api/flask/departments", methods=["GET"])
def get_departments():
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("SELECT * FROM khoa ORDER BY id ASC;")
            rows = cursor.fetchall()
        conn.close()
        return jsonify({
            "success": True,
            "count": len(rows),
            "data": serialize_data(rows)
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500

# ------------------------------------------------------------------------------
# 3. QUẢN LÝ LỚP HỌC (CLASSES) - MYSQL
# ------------------------------------------------------------------------------
@app.route("/api/flask/classes", methods=["GET"])
def get_classes():
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("""
                SELECT l.*, k.ten_khoa, k.ma_khoa 
                FROM lop l 
                LEFT JOIN khoa k ON l.khoa_id = k.id 
                ORDER BY l.id ASC;
            """)
            rows = cursor.fetchall()
        conn.close()
        return jsonify({
            "success": True,
            "count": len(rows),
            "data": serialize_data(rows)
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500

# ------------------------------------------------------------------------------
# 4. QUẢN LÝ SINH VIÊN (STUDENTS) - MYSQL
# ------------------------------------------------------------------------------
@app.route("/api/flask/students", methods=["GET"])
def get_students():
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("""
                SELECT s.id, s.ma_sv, s.ho_ten, s.ngay_sinh, s.gioi_tinh, s.email, 
                       s.face_status, s.face_quality_score, s.face_enrolled_at,
                       l.ma_lop, l.ten_lop, k.ten_khoa
                FROM sinh_vien s
                LEFT JOIN lop l ON s.lop_id = l.id
                LEFT JOIN khoa k ON l.khoa_id = k.id
                ORDER BY s.id ASC;
            """)
            rows = cursor.fetchall()
        conn.close()
        return jsonify({
            "success": True,
            "count": len(rows),
            "data": serialize_data(rows)
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500

# ------------------------------------------------------------------------------
# 5. QUẢN LÝ GIẢNG VIÊN (TEACHERS) - MYSQL
# ------------------------------------------------------------------------------
@app.route("/api/flask/teachers", methods=["GET"])
def get_teachers():
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("""
                SELECT g.id, g.ma_gv, g.ho_ten, g.email, g.face_status, k.ten_khoa
                FROM giang_vien g
                LEFT JOIN khoa k ON g.khoa_id = k.id
                ORDER BY g.id ASC;
            """)
            rows = cursor.fetchall()
        conn.close()
        return jsonify({
            "success": True,
            "count": len(rows),
            "data": serialize_data(rows)
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500

# ------------------------------------------------------------------------------
# 6. QUẢN LÝ CA THI & LỊCH THI (EXAM SESSIONS) - MYSQL
# ------------------------------------------------------------------------------
@app.route("/api/flask/exam-sessions", methods=["GET"])
def get_exam_sessions():
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("""
                SELECT ct.id, ct.ma_ca_thi, ct.ten_ca_thi, ct.hinh_thuc_thi, ct.de_thi_mongo_id,
                       ct.ngay_thi, ct.gio_bat_dau, ct.gio_ket_thuc, ct.trang_thai_ca,
                       mh.ma_mon, mh.ten_mon, pt.ma_phong, pt.ten_phong
                FROM ca_thi ct
                LEFT JOIN mon_hoc mh ON ct.mon_hoc_id = mh.id
                LEFT JOIN phong_thi pt ON ct.phong_thi_id = pt.id
                ORDER BY ct.id ASC;
            """)
            rows = cursor.fetchall()
        conn.close()
        return jsonify({
            "success": True,
            "count": len(rows),
            "data": serialize_data(rows)
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500

# ------------------------------------------------------------------------------
# 7. QUẢN LÝ PHÒNG THI & CAMERA (ROOMS) - MYSQL
# ------------------------------------------------------------------------------
@app.route("/api/flask/rooms", methods=["GET"])
def get_rooms():
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("SELECT * FROM phong_thi ORDER BY id ASC;")
            rooms = cursor.fetchall()
            for r in rooms:
                cursor.execute("SELECT * FROM camera_phong_thi WHERE phong_thi_id = %s;", (r["id"],))
                cams = cursor.fetchall()
                for c in cams:
                    if "rtsp_url" in c:
                        c["rtsp_url"] = _mask_rtsp_url(c["rtsp_url"])
                r["cameras"] = cams
        conn.close()
        return jsonify({
            "success": True,
            "count": len(rooms),
            "data": serialize_data(rooms)
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500

# ------------------------------------------------------------------------------
# 8. THỐNG KÊ TỔNG HỢP POLYGLOT (MYSQL + MONGODB)
# ------------------------------------------------------------------------------
@app.route("/api/flask/stats", methods=["GET"])
def get_stats():
    stats = {
        "mysql": {},
        "mongodb": {},
        "timestamp": datetime.datetime.now().isoformat()
    }

    # Thống kê từ MySQL
    try:
        conn = get_mysql_connection()
        with conn.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) AS total FROM khoa;")
            stats["mysql"]["departments"] = cursor.fetchone()["total"]
            cursor.execute("SELECT COUNT(*) AS total FROM lop;")
            stats["mysql"]["classes"] = cursor.fetchone()["total"]
            cursor.execute("SELECT COUNT(*) AS total FROM sinh_vien;")
            stats["mysql"]["students"] = cursor.fetchone()["total"]
            cursor.execute("SELECT COUNT(*) AS total FROM giang_vien;")
            stats["mysql"]["teachers"] = cursor.fetchone()["total"]
            cursor.execute("SELECT COUNT(*) AS total FROM ca_thi;")
            stats["mysql"]["exam_sessions"] = cursor.fetchone()["total"]
            cursor.execute("SELECT COUNT(*) AS total FROM phong_thi;")
            stats["mysql"]["rooms"] = cursor.fetchone()["total"]
        conn.close()
    except Exception as e:
        stats["mysql"]["error"] = str(e)

    # Thống kê từ MongoDB
    try:
        db = get_mongo_db()
        stats["mongodb"]["exam_papers"] = db.exampapers.count_documents({})
        stats["mongodb"]["face_kyc"] = db.facekycs.count_documents({})
        stats["mongodb"]["proctoring_logs"] = db.proctoringlogs.count_documents({})
        stats["mongodb"]["users"] = db.users.count_documents({})
    except Exception as e:
        stats["mongodb"]["error"] = str(e)

    return jsonify({
        "success": True,
        "data": stats
    })

# ------------------------------------------------------------------------------
# 9. ĐỒNG BỘ DỮ LIỆU TỪ MONGODB SANG MYSQL (POLYGLOT PERSISTENCE SYNC)
# ------------------------------------------------------------------------------
_DEFAULT_FACE_STATUS_ENUM = ("NOT_ENROLLED", "PENDING_APPROVAL", "APPROVED", "REJECTED")
_DEFAULT_EXAM_TYPE_ENUM = ("LAB_PC", "BYOD_LAPTOP", "ONLINE_QUIZ")
_DEFAULT_SESSION_STATUS_ENUM = ("UPCOMING", "ACTIVE", "FINISHED")


def _get_mysql_enum_values(cursor, table_name, column_name, default_values):
    """Inspect INFORMATION_SCHEMA.COLUMNS COLUMN_TYPE for ENUM values with safe fallback."""
    try:
        cursor.execute(
            """
            SELECT COLUMN_TYPE AS column_type FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = %s
              AND COLUMN_NAME = %s;
            """,
            (table_name, column_name),
        )
        row = cursor.fetchone()
        col_type = None
        if isinstance(row, dict):
            col_type = row.get("column_type") or row.get("COLUMN_TYPE")
        if isinstance(col_type, str) and col_type.lower().startswith("enum("):
            parsed = re.findall(r"'((?:[^'\\]|\\.|'')*)'", col_type)
            if parsed:
                return tuple(v.replace("''", "'") for v in parsed)
    except Exception:
        pass
    return tuple(default_values)


def _pick_enum_candidate(candidates, allowed_values):
    allowed_list = list(allowed_values)
    allowed_lower = {v.lower(): v for v in allowed_list}
    for cand in candidates:
        if cand in allowed_list:
            return cand
        matched = allowed_lower.get(str(cand).lower())
        if matched is not None:
            return matched
    return allowed_list[0]


def _resolve_face_status(doc, allowed_values):
    is_registered = bool(
        doc.get("isFaceRegistered") or doc.get("faceRegistered") or doc.get("isFaceKyc")
    )
    raw_status = str(doc.get("faceStatus") or doc.get("face_status") or "").strip().upper()

    if is_registered:
        candidates = ("APPROVED", "NOT_ENROLLED", "PENDING_APPROVAL", "REJECTED")
    elif raw_status in ("PENDING", "PENDING_APPROVAL"):
        candidates = ("PENDING_APPROVAL", "NOT_ENROLLED", "APPROVED", "REJECTED")
    elif raw_status == "REJECTED":
        candidates = ("REJECTED", "NOT_ENROLLED", "PENDING_APPROVAL", "APPROVED")
    elif raw_status == "APPROVED":
        candidates = ("APPROVED", "NOT_ENROLLED", "PENDING_APPROVAL", "REJECTED")
    else:
        candidates = ("NOT_ENROLLED", "PENDING_APPROVAL", "APPROVED", "REJECTED")

    return _pick_enum_candidate(candidates, allowed_values)


def _resolve_exam_type(raw_type, allowed_values):
    raw = str(raw_type or "").strip().upper()
    if raw in ("LAB_PC", "LAB"):
        candidates = ("LAB_PC", "ONLINE_QUIZ", "ONLINE_EXAM", "BYOD_LAPTOP")
    elif raw in ("BYOD_LAPTOP", "BYOD"):
        candidates = ("BYOD_LAPTOP", "ONLINE_QUIZ", "ONLINE_EXAM", "LAB_PC")
    elif raw in ("ONLINE_QUIZ", "ONLINE_EXAM", "ONLINE", ""):
        candidates = ("ONLINE_QUIZ", "ONLINE_EXAM", "LAB_PC", "BYOD_LAPTOP")
    else:
        candidates = (raw, "ONLINE_QUIZ", "ONLINE_EXAM", "LAB_PC", "BYOD_LAPTOP")
    return _pick_enum_candidate(candidates, allowed_values)


def _resolve_session_status(raw_status, allowed_values):
    raw = str(raw_status or "SCHEDULED").strip().upper()
    if raw in ("IN_PROGRESS", "ONGOING", "ACTIVE"):
        candidates = ("ACTIVE", "ongoing", "UPCOMING", "scheduled")
    elif raw in ("COMPLETED", "FINISHED"):
        candidates = ("FINISHED", "completed", "UPCOMING", "scheduled")
    elif raw == "CANCELLED":
        candidates = ("FINISHED", "cancelled", "completed", "UPCOMING", "scheduled")
    else:
        candidates = ("UPCOMING", "scheduled", "ACTIVE", "ongoing")
    return _pick_enum_candidate(candidates, allowed_values)


@app.route("/api/flask/sync-from-mongo", methods=["POST"])
def sync_from_mongo():
    synced_items = {
        "departments": 0,
        "classes": 0,
        "users": 0,
        "teachers": 0,
        "students": 0,
        "exam_sessions": 0,
        "session_students": 0,
    }
    try:
        db = get_mongo_db()
        conn = get_mysql_connection()

        with conn.cursor() as cursor:
            # Đảm bảo cột mở rộng hậu kiểm tồn tại (tương thích MySQL 8.0)
            for col_name, col_def in (
                ("ma_phach", "VARCHAR(30) DEFAULT NULL AFTER so_bao_danh"),
                ("muc_ky_luat", "ENUM('NONE','REPRIMAND_25','WARNING_50','SUSPENSION_0') DEFAULT 'NONE' AFTER diem_uy_tin"),
            ):
                cursor.execute(
                    """
                    SELECT COUNT(*) AS cnt FROM INFORMATION_SCHEMA.COLUMNS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'sinh_vien_ca_thi'
                      AND COLUMN_NAME = %s;
                    """,
                    (col_name,),
                )
                if (cursor.fetchone() or {}).get("cnt", 0) == 0:
                    cursor.execute(f"ALTER TABLE sinh_vien_ca_thi ADD COLUMN {col_name} {col_def};")

            gv_face_enum = _get_mysql_enum_values(
                cursor, "giang_vien", "face_status", _DEFAULT_FACE_STATUS_ENUM
            )
            sv_face_enum = _get_mysql_enum_values(
                cursor, "sinh_vien", "face_status", _DEFAULT_FACE_STATUS_ENUM
            )
            ca_type_enum = _get_mysql_enum_values(
                cursor, "ca_thi", "hinh_thuc_thi", _DEFAULT_EXAM_TYPE_ENUM
            )
            ca_status_enum = _get_mysql_enum_values(
                cursor, "ca_thi", "trang_thai_ca", _DEFAULT_SESSION_STATUS_ENUM
            )

            # 1. Đồng bộ Khoa (departments -> khoa)
            dept_map = {}
            cursor.execute("SELECT id, ma_khoa FROM khoa;")
            for row in cursor.fetchall():
                dept_map[str(row["ma_khoa"]).upper()] = row["id"]
            default_khoa_id = next(iter(dept_map.values()), 1)

            for d in db.departments.find({}):
                code = str(d.get("code") or d.get("ma_khoa") or "").strip().upper()
                name = str(d.get("name") or d.get("ten_khoa") or code).strip()
                if not code:
                    continue
                cursor.execute(
                    """
                    INSERT INTO khoa (ma_khoa, ten_khoa, mo_ta)
                    VALUES (%s, %s, %s)
                    ON DUPLICATE KEY UPDATE ten_khoa = VALUES(ten_khoa);
                    """,
                    (code[:20], name[:100], str(d.get("description") or "")),
                )
                cursor.execute("SELECT id FROM khoa WHERE ma_khoa = %s;", (code[:20],))
                krow = cursor.fetchone()
                if krow:
                    dept_map[str(d["_id"])] = krow["id"]
                    dept_map[code] = krow["id"]
                    synced_items["departments"] += 1

            # 2. Đồng bộ Lớp học (classes -> lop)
            class_map = {}
            cursor.execute("SELECT id, ma_lop FROM lop;")
            for row in cursor.fetchall():
                class_map[str(row["ma_lop"]).upper()] = row["id"]
            default_lop_id = next(iter(class_map.values()), 1)

            for c in db.classes.find({}):
                code = str(c.get("classCode") or c.get("code") or c.get("name") or "").strip()
                name = str(c.get("name") or code).strip()
                if not code:
                    continue
                khoa_id = dept_map.get(str(c.get("department") or ""), default_khoa_id)
                cursor.execute(
                    """
                    INSERT INTO lop (ma_lop, ten_lop, khoa_hoc, khoa_id)
                    VALUES (%s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE ten_lop = VALUES(ten_lop), khoa_id = VALUES(khoa_id);
                    """,
                    (code[:20], name[:100], str(c.get("academicYear") or "2023-2027")[:20], khoa_id),
                )
                cursor.execute("SELECT id FROM lop WHERE ma_lop = %s;", (code[:20],))
                lrow = cursor.fetchone()
                if lrow:
                    class_map[str(c["_id"])] = lrow["id"]
                    class_map[code.upper()] = lrow["id"]
                    synced_items["classes"] += 1

            # 3. Đồng bộ Giảng viên (teachers -> giang_vien)
            for t in db.teachers.find({}):
                mgv = str(t.get("teacherCode") or t.get("ma_gv") or "").strip()
                name = str(t.get("fullName") or t.get("ho_ten") or "Giảng viên").strip()
                email = str(t.get("email") or (f"{mgv}@examguard.edu.vn" if mgv else "")).strip()
                if not mgv or not email:
                    continue
                uname = email[:50]
                cursor.execute("SELECT id FROM users WHERE username = %s;", (uname,))
                u = cursor.fetchone()
                if not u:
                    unusable_hash = f"!disabled_{secrets.token_hex(24)}"
                    cursor.execute(
                        "INSERT INTO users (username, password_hash, role, ho_ten, email) VALUES (%s, %s, 'teacher', %s, %s);",
                        (uname, unusable_hash, name[:100], email[:100]),
                    )
                    user_id = cursor.lastrowid
                    synced_items["users"] += 1
                else:
                    user_id = u["id"]
                khoa_id = dept_map.get(str(t.get("department") or ""), default_khoa_id)
                f_status = _resolve_face_status(t, gv_face_enum)
                cursor.execute(
                    """
                    INSERT INTO giang_vien (user_id, ma_gv, ho_ten, email, khoa_id, face_status)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE ho_ten = VALUES(ho_ten), email = VALUES(email), face_status = VALUES(face_status);
                    """,
                    (user_id, mgv[:20], name[:100], email[:100], khoa_id, f_status),
                )
                synced_items["teachers"] += 1

            # 4. Đồng bộ Sinh viên (students -> sinh_vien) với lop_id thực tế
            student_id_map = {}
            for s in db.students.find({}):
                msv = str(s.get("studentCode") or s.get("msv") or "").strip()
                name = str(s.get("fullName") or s.get("ho_ten") or "Sinh viên").strip()
                email = str(s.get("email") or (f"{msv}@sinhvien.edu.vn" if msv else "")).strip()
                if not msv:
                    continue
                uname = email[:50]
                cursor.execute("SELECT id FROM users WHERE username = %s;", (uname,))
                u = cursor.fetchone()
                if not u:
                    unusable_hash = f"!disabled_{secrets.token_hex(24)}"
                    cursor.execute(
                        "INSERT INTO users (username, password_hash, role, ho_ten, email) VALUES (%s, %s, 'student', %s, %s);",
                        (uname, unusable_hash, name[:100], email[:100]),
                    )
                    user_id = cursor.lastrowid
                    synced_items["users"] += 1
                else:
                    user_id = u["id"]

                raw_class = s.get("class") or s.get("classId") or s.get("className") or ""
                resolved_lop_id = (
                    class_map.get(str(raw_class))
                    or class_map.get(str(raw_class).upper())
                    or default_lop_id
                )
                f_status = _resolve_face_status(s, sv_face_enum)
                cursor.execute(
                    """
                    INSERT INTO sinh_vien (user_id, ma_sv, ho_ten, email, lop_id, face_status)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE
                      ho_ten = VALUES(ho_ten),
                      email = VALUES(email),
                      lop_id = VALUES(lop_id),
                      face_status = VALUES(face_status);
                    """,
                    (user_id, msv[:20], name[:100], email[:100], resolved_lop_id, f_status),
                )
                cursor.execute("SELECT id FROM sinh_vien WHERE ma_sv = %s;", (msv[:20],))
                srow = cursor.fetchone()
                if srow:
                    student_id_map[str(s["_id"])] = srow["id"]
                synced_items["students"] += 1

            # 5. Đồng bộ Ca thi & Điểm chính thức + Mã phách + Kỷ luật (examsessions + examstudents)
            cursor.execute("SELECT id FROM mon_hoc ORDER BY id ASC LIMIT 1;")
            default_mon_id = (cursor.fetchone() or {}).get("id", 1)
            cursor.execute("SELECT id FROM phong_thi ORDER BY id ASC LIMIT 1;")
            default_phong_id = (cursor.fetchone() or {}).get("id", 1)
            cursor.execute("SELECT id FROM hoc_ky ORDER BY id ASC LIMIT 1;")
            default_hk_id = (cursor.fetchone() or {}).get("id", 1)

            status_map = {
                "ASSIGNED": "not_checkin",
                "ABSENT": "not_checkin",
                "CHECKED_IN": "checkin",
                "IN_EXAM": "checkin",
                "SUSPICIOUS": "suspicious",
                "SUSPENDED": "suspended",
                "SUBMITTED": "checkout",
                "COMPLETED": "checkout",
            }
            session_id_map = {}
            for sess in db.examsessions.find({}):
                code = str(sess.get("code") or "").strip()[:30]
                if not code:
                    continue
                st_dt = sess.get("startTime") if isinstance(sess.get("startTime"), datetime.datetime) else datetime.datetime.now()
                en_dt = sess.get("endTime") if isinstance(sess.get("endTime"), datetime.datetime) else st_dt + datetime.timedelta(minutes=60)
                ex_type = _resolve_exam_type(sess.get("examType"), ca_type_enum)
                st_ca = _resolve_session_status(sess.get("status"), ca_status_enum)
                cursor.execute(
                    """
                    INSERT INTO ca_thi (ma_ca_thi, ten_ca_thi, hinh_thuc_thi, de_thi_mongo_id, mon_hoc_id, hoc_ky_id, phong_thi_id, ngay_thi, gio_bat_dau, gio_ket_thuc, trang_thai_ca)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE
                      ten_ca_thi = VALUES(ten_ca_thi),
                      hinh_thuc_thi = VALUES(hinh_thuc_thi),
                      trang_thai_ca = VALUES(trang_thai_ca);
                    """,
                    (
                        code,
                        str(sess.get("title") or code)[:150],
                        ex_type,
                        str(sess.get("examPaper") or "")[:50],
                        default_mon_id,
                        default_hk_id,
                        default_phong_id,
                        st_dt.date(),
                        st_dt.time(),
                        en_dt.time(),
                        st_ca,
                    ),
                )
                cursor.execute("SELECT id FROM ca_thi WHERE ma_ca_thi = %s;", (code,))
                crow = cursor.fetchone()
                if crow:
                    session_id_map[str(sess["_id"])] = crow["id"]
                    synced_items["exam_sessions"] += 1

            for es in db.examstudents.find({}):
                ca_id = session_id_map.get(str(es.get("session") or ""))
                sv_id = student_id_map.get(str(es.get("student") or ""))
                if not ca_id or not sv_id:
                    continue
                sbd = str(es.get("candidateCode") or f"SBD-{sv_id}")[:20]
                ma_phach = str(es.get("blindCode") or "")[:30] or None
                seat_label = f"R{es.get('seatRow', 1)}-C{es.get('seatCol', 1)}"
                mysql_status = status_map.get(str(es.get("status") or "ASSIGNED").strip().upper(), "not_checkin")
                trust = int(es.get("trustScore") if es.get("trustScore") is not None else 100)
                disc = str(es.get("disciplinePenalty") or "NONE").strip().upper()
                if disc not in ("NONE", "REPRIMAND_25", "WARNING_50", "SUSPENSION_0"):
                    disc = "NONE"
                score_val = es.get("officialScore")
                if score_val is None:
                    score_val = es.get("adjustedScore")
                if score_val is None:
                    score_val = es.get("autoGradeScore")
                cursor.execute(
                    """
                    INSERT INTO sinh_vien_ca_thi
                      (ca_thi_id, sinh_vien_id, so_bao_danh, ma_phach, vi_tri_ngoi, seat_pin_code,
                       thoi_gian_checkin, similarity_score, trang_thai, diem_uy_tin, muc_ky_luat, diem_thi)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    ON DUPLICATE KEY UPDATE
                      ma_phach = VALUES(ma_phach),
                      trang_thai = VALUES(trang_thai),
                      diem_uy_tin = VALUES(diem_uy_tin),
                      muc_ky_luat = VALUES(muc_ky_luat),
                      diem_thi = VALUES(diem_thi);
                    """,
                    (
                        ca_id,
                        sv_id,
                        sbd,
                        ma_phach,
                        seat_label,
                        str(es.get("seatPin") or "")[:10] or None,
                        es.get("checkinAt") if isinstance(es.get("checkinAt"), datetime.datetime) else None,
                        es.get("checkinFaceSimilarity"),
                        mysql_status,
                        trust,
                        disc,
                        float(score_val) if score_val is not None else None,
                    ),
                )
                synced_items["session_students"] += 1

        conn.close()
        return jsonify({
            "success": True,
            "message": "Đồng bộ đầy đủ dữ liệu học vụ & bảng điểm từ MongoDB sang MySQL thành công!",
            "synced": synced_items
        })
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 500

if __name__ == "__main__":
    print("=" * 70)
    print("[INIT] EXAMGUARD AI - FLASK CORE REGISTRY SERVICE STARTING...")
    print(f"[*] Flask Service URL:   http://{FLASK_HOST}:{FLASK_PORT}")
    print("=" * 70)
    app.run(host=FLASK_HOST, port=FLASK_PORT, debug=False, threaded=True, use_reloader=False)
