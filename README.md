# ExamGuard AI — Hệ Thống Quản Lý Thi Trực Tuyến & Giám Sát Thông Minh Tích Hợp Face AI

> **ĐỒ ÁN TỐT NGHIỆP ĐẠI HỌC**  
> **Đề tài:** Hệ thống Quản lý Thi Trực tuyến Tích hợp Xác thực Khuôn mặt & Giám sát Chống gian lận AI  
> **Sinh viên thực hiện:** Lục Văn Sơn — **Mã SV:** `2310900087` — **Lớp:** `K23CNT3`  
> **Nền tảng công nghệ đăng ký:** `ReactJS; Python Flask; MySQL; MongoDB; Tailwind Framework`

---

## 1. Giới thiệu Tổng quan

**ExamGuard AI** là nền tảng quản lý khảo thí và tổ chức thi trực tuyến nội bộ dành cho nhà trường, kết hợp:

- **Quản trị đào tạo & Phân quyền RBAC/CBAC:** Quản lý Khoa, Khóa, Lớp, Học phần, Phòng thi 3D, Giảng viên, Sinh viên, Ngân hàng đề thi, Chấm thi & Báo cáo tổng hợp (hỗ trợ ký số OOXML và xác minh báo cáo).
- **Xác thực sinh trắc học 1:1 & Live Face-Tracking 60fps:** Đăng ký Face eKYC 5 góc, kiểm tra người thật (Liveness), khung bám mặt 3D realtime tại cổng Check-in, phát hiện thi hộ, song sinh (`TWIN_AMBIGUITY`) và chế độ đặc cách có kiểm soát (`force-checkin`).
- **Trải nghiệm làm bài tập trung & Anti-Cheat đa tầng:**
  - Chế độ **Toàn màn hình bắt buộc** kèm màn che đề thi và thời gian ân hạn tùy chỉnh.
  - **Camera AI dạng PiP nổi** kéo thả tự do, thay đổi kích cỡ (`S/M/L` hoặc kéo góc), hiển thị đúng chiều thực tế, tắt PiP gốc của trình duyệt.
  - Hỗ trợ đa định dạng câu hỏi (Trắc nghiệm, Hình ảnh, Nghe hiểu, Tự luận, Điền khuyết, Hình học 2D, Lập trình/Debug) + chế độ **Chia đôi màn hình** cho đề PDF/Word, chỉnh cỡ chữ (`A-/A/A+`), gạch loại trừ đáp án và tự động lưu đám mây.
  - **Phát hiện tai nghe / thiết bị đeo 2 lớp** (Camera AI vùng tai + thiết bị âm thanh trình duyệt, tự miễn trừ với đề Nghe) và hệ thống **Thông báo 3 cấp** giảm gây hoảng loạn cho thí sinh.
- **Giám sát phòng thi CCTV (YOLO11 ONNX CPU) & Sơ đồ 3D Realtime:** Giám thị theo dõi trực tiếp toàn phòng qua Socket.IO, nhận cảnh báo vi phạm kèm ảnh minh chứng và điểm uy tín.
- **Integration API v1 & Webhook Push:** Chuẩn hóa xuất dữ liệu bảng điểm, danh mục đào tạo, điểm danh, vi phạm và đẩy sự kiện realtime sang Hệ thống Quản lý Trường học Tổng.

---

## 2. Đối chiếu 5 Nền tảng Công nghệ Đăng ký

| STT | Công nghệ | Thành phần trong Repo | Vai trò Kỹ thuật & Nghiệp vụ | Cổng |
|:---:|:---|:---|:---|:---:|
| **1** | **ReactJS** | `examguard-core/src/` | Ứng dụng SPA (React 19 + TypeScript + Vite 6): cổng làm bài thi Focus/Split, Live Face-Tracking 60fps, Phòng thi 3D, Cổng Giảng viên/Sinh viên/Admin. | `3011` |
| **2** | **Python Flask** | `examguard-flask/` | Microservice Quản trị Sổ bộ (PyMySQL + PyMongo) & Giám sát CCTV phòng thi đa người bằng **YOLO11 ONNX CPU**. | `5000` |
| **3** | **MySQL** | `database/init_mysql.sql` | CSDL Quan hệ chuẩn ACID (`examguard_db`, 13 bảng): cơ cấu đào tạo, phòng thi, phân công coi thi, danh sách dự thi và điểm chính thức. | `3306` |
| **4** | **MongoDB** | `examguard_ai_db` | CSDL Tài liệu NoSQL: đề thi đa định dạng, bài làm auto-save, vector khuôn mặt ArcFace 512-D, nhật ký vi phạm, cấu hình AI và báo cáo tổng hợp. | `27017` |
| **5** | **Tailwind Framework** | `@tailwindcss/vite` | TailwindCSS v4 với hệ biến màu (Light/Dark mode), responsive từ phòng máy đến tablet/mobile. | — |

---

## 3. Kiến trúc Hệ thống

```text
                       Internet / LAN Nhà trường (HTTPS 443)
                                         │
                                         ▼
                     [ Nginx Reverse Proxy / Cloudflare Tunnel ]
                                         │ (proxy tới 127.0.0.1:3011)
                                         ▼
              ┌────────────────────────────────────────────────────┐
              │       EXAMGUARD CORE (Node.js 22 + React 19)       │
              │  • REST API, JWT + HttpOnly Refresh, RBAC/CBAC     │
              │  • Socket.IO Proctoring Hub & Session Scheduler    │
              │  • Integration API v1 & Master Webhook Push        │
              │  • Port: 3011                                      │
              └───┬────────────────────┬───────────────────────┬───┘
                  │ HMAC-SHA256        │ HMAC-SHA256           │
                  ▼                    ▼                       ▼
     ┌──────────────────────┐ ┌─────────────────────┐ ┌─────────────────────┐
     │ EXAMGUARD AI (:8000) │ │EXAMGUARD FLASK(:5000)│ │   POLYGLOT STORAGE  │
     │ FastAPI + ONNX CPU   │ │ Flask + YOLO11 ONNX │ │ • MySQL 8.0 (:3306) │
     │ • YuNet + ArcFace    │ │ • CCTV Pose/Object  │ │ • MongoDB 7 (:27017)│
     │ • Liveness & 3D Pose │ │ • MySQL/Mongo Sync  │ │ • Uploads & Faces   │
     │ • Ear Accessory ROI  │ │                     │ │                     │
     └──────────────────────┘ └─────────────────────┘ └─────────────────────┘
```

---

## 4. Hướng dẫn Khởi chạy

### A. Chạy Cục bộ trên Windows (1-Click)
Đảm bảo MySQL (`:3306`) và MongoDB (`:27017`) đang hoạt động, sau đó chạy:

```bat
run_system.bat
```
- Hệ thống tự dọn cổng cũ, khởi chạy đồng thời Face AI (`:8000`), Flask (`:5000`), Core (`:3011`) và mở `http://localhost:3011`.
- Để dừng sạch toàn bộ tiến trình: chạy `stop_system.bat`.
- Để chạy cục bộ kèm **Cloudflare Tunnel** (`https://examguard.shadyfyrix.id.vn`): chạy `deploy\run_with_tunnel.bat`.

### B. Triển khai Production trên Máy chủ Linux (Docker Compose + Nginx)

```bash
# 1. Tạo file .env từ mẫu và điền secret mạnh (openssl rand -hex 32)
cp .env.deploy.example .env
nano .env

# 2. Quét bảo mật tĩnh trước khi deploy (bắt buộc EXIT=0)
node deploy/security-guard.mjs

# 3. Triển khai toàn bộ 5 container theo đúng thứ tự phụ thuộc + retry + healthcheck
chmod +x deploy/deploy.sh
./deploy/deploy.sh all

# Hoặc cập nhật riêng từng dịch vụ:
# ./deploy/deploy.sh core | ai | flask | db
```

Cấu hình Nginx Reverse Proxy + SSL xem tại [`deploy/nginx-examguard.conf`](./deploy/nginx-examguard.conf).

---

## 5. Tài khoản Mẫu (Chỉ dùng ở môi trường Dev / Thi thử)

> Ở môi trường `NODE_ENV=production` với `ENABLE_DEMO_SEED=false` và `ALLOW_PUBLIC_REGISTER=false`, hệ thống **tự động tắt** tài khoản mẫu và đăng ký công khai.

| Vai trò | Email | Mật khẩu (Dev) | Quyền hạn chính |
|---|---|---|---|
| **Admin** | `admin@examguard.edu.vn` | `123456` | Quản trị cơ cấu đào tạo, phân quyền, cấu hình AI/Anti-Cheat, báo cáo tổng hợp. |
| **Giảng viên** | `anguyen@examguard.edu.vn` | `123456` | Tạo đề thi, mở ca thi, giám sát trực tiếp, `force-checkin`, chấm & duyệt điểm. |
| **Sinh viên** | `son.luc@sinhvien.edu.vn` | `123456` | Đăng ký Face KYC 5 góc, điểm danh 1:1 vào thi, làm bài & nộp bài. |

---

## 6. Kiểm tra Trạng thái & Bảo mật

| Hạng mục | Lệnh / Endpoint |
|---|---|
| Core API Health | `GET http://127.0.0.1:3011/api/hello` |
| MySQL Status | `GET http://127.0.0.1:3011/api/mysql/status` |
| Face AI Health | `GET http://127.0.0.1:8000/health` |
| Flask CCTV Health | `GET http://127.0.0.1:5000/api/flask/health` |
| Integration API v1 | `GET /api/integration/v1/health` *(header `x-api-key`)* |
| Quét bảo mật tĩnh | `node deploy/security-guard.mjs` |

---

## 7. Cấu trúc Thư mục

```text
DATN/
├── docker-compose.yml                # Khởi chạy 5 container production (hardened non-root & no-new-privileges)
├── .env.deploy.example               # Mẫu biến môi trường production cho Docker Compose
├── run_system.bat / stop_system.bat  # Script khởi chạy / dừng nhanh trên Windows local
├── database/
│   ├── init_mysql.sql                # Schema MySQL 13 bảng chuẩn hóa ACID
│   └── seed_demo.sql                 # Dữ liệu mẫu phục vụ môi trường thử nghiệm
├── deploy/
│   ├── KE_HOACH_TRIEN_KHAI_MAY_CHU.md # Kế hoạch triển khai, đo tải & Go-Live Checklist chuẩn bàn giao
│   ├── DEPLOY_SHADYFYRIX.md          # Hướng dẫn deploy Cloudflare / VPS / Tunnel
│   ├── INTEGRATION_API.md            # Tài liệu Integration API v1 & Webhook Push cho hệ thống tổng
│   ├── deploy.sh                     # Script deploy chuẩn VPS (dependency order, retry, healthcheck)
│   ├── nginx-examguard.conf          # Cấu hình Nginx Reverse Proxy, WebSocket & Security Headers
│   ├── security-guard.mjs            # Bộ quét hồi quy bảo mật tĩnh (Backend, Frontend, Docker)
│   └── run_with_tunnel.bat           # Khởi chạy local kèm Cloudflare Tunnel
├── examguard-core/                   # React 19 + Tailwind v4 Frontend & Node.js Express 5 Backend (:3011)
│   ├── Dockerfile
│   ├── src/                          # SPA giao diện (TakeExam, FaceCheckInGate, LiveProctor, Settings...)
│   └── server/                       # Controllers, Services, Models, Socket.IO, Integration API
├── examguard-ai/                     # Python FastAPI Face AI Microservice (:8000)
│   ├── Dockerfile
│   ├── main.py
│   └── app/                          # YuNet, ArcFace, Liveness, 3D Head Pose, Ear Accessory ROI
├── examguard-flask/                  # Python Flask Governance & CCTV Surveillance (:5000)
│   ├── Dockerfile
│   ├── app.py
│   └── surveillance/                 # YOLO11 ONNX CPU Engine, Multi-person tracker, Behavior analyzer
└── tools/                            # Công cụ mô phỏng camera thử nghiệm
```

---

## 8. Tài liệu Triển khai & Tích hợp

- **Kế hoạch triển khai máy chủ, đo tải & Go-Live Checklist:** [`deploy/KE_HOACH_TRIEN_KHAI_MAY_CHU.md`](./deploy/KE_HOACH_TRIEN_KHAI_MAY_CHU.md)
- **Tài liệu kết nối Hệ thống Quản lý Trường học Tổng (Integration API v1):** [`deploy/INTEGRATION_API.md`](./deploy/INTEGRATION_API.md)
- **Hướng dẫn cấu hình tên miền Cloudflare / Tunnel:** [`deploy/DEPLOY_SHADYFYRIX.md`](./deploy/DEPLOY_SHADYFYRIX.md)
