# ExamGuard AI — Hệ Thống Quản Lý Thi Trực Tuyến & Giám Sát Thông Minh Tích Hợp Face AI

> **ĐỒ ÁN TỐT NGHIỆP ĐẠI HỌC**  
> **Đề tài:** Hệ thống Quản lý Thi Trực tuyến Tích hợp Xác thực Khuôn mặt & Giám sát Chống gian lận AI  
> **Giảng viên hướng dẫn:** ThS. Lê Trọng Nhất  
> **Sinh viên thực hiện:** Lục Văn Sơn — **Mã SV:** `2310900087` — **Lớp:** `K23CNT3`  
> **Nền tảng công nghệ đăng ký:** `ReactJS; Python Flask; MySQL; MongoDB; Tailwind Framework`

---

## 1. Giới thiệu Tổng quan

**ExamGuard AI** là nền tảng quản lý khảo thí và tổ chức thi trực tuyến nội bộ dành cho nhà trường, hỗ trợ cả **thi lý thuyết/trắc nghiệm trực tuyến** lẫn **thi thực hành trên phần mềm ngoài (VS Code, Visual Paradigm, Word, MySQL Workbench...)** với các năng lực cốt lõi:

- **Quản trị đào tạo & Phân quyền RBAC/CBAC:** Quản lý Cơ sở, Phòng thi 3D (kéo thả tùy biến bàn/cửa/bảng), Học phần, Lớp, Giảng viên, Sinh viên, Ngân hàng đề thi, Chấm thi rọc phách ẩn danh (`RULE-SEC-02`), Biên bản ký số 3 cấp (OOXML) & xác minh mã QR công khai.
- **Xác thực sinh trắc học 1:1 & Live Face-Tracking:** Đăng ký Face eKYC 5 góc, kiểm tra người thật (Liveness), xác thực khuôn mặt 1:1 tại cổng Check-in, theo dõi hướng nhìn 3D, phát hiện thi hộ/nhiều mặt/che mặt/tai nghe và đặc cách có kiểm soát (`force-checkin`).
- **Trải nghiệm làm bài đa định dạng & Anti-Cheat:**
  - Hỗ trợ 8 dạng câu hỏi (Trắc nghiệm, Điền khuyết, Ảnh minh họa, Nghe hiểu, Hình học 2D, Sửa lỗi mã nguồn, Viết mã chạy Testcase cô lập, Tự luận/Nộp tệp) + Trình soạn đề chia đôi màn hình + AI sinh đề RAG/OCR.
  - **Nộp tệp bài làm thực hành an toàn (tối đa 50 MB mặc định, cấu hình 1–200 MB):** Lưu nhị phân ngoài MongoDB, kiểm tra Magic Bytes chống giả mạo `.exe`/mã độc, chống nộp tệp rỗng và thư mục rác (`node_modules/`, `.git/`, `venv/`), kiểm tra quy tắc tên tệp, niêm phong `SHA-256` và tự ẩn tên tệp gốc theo mã phách khi chấm.
- **Kiểm soát thi Thực hành trên Phần mềm ngoài (5 lớp độc lập, cấu hình theo từng ca thi):**
  - **Lớp 1 — Bộ khóa phòng máy (`AppLocker + PAC`):** Tự động sinh gói `.zip` gồm chính sách AppLocker XML (`AuditOnly` / `Enabled`, có cả rule `Allow` ứng dụng được phép và `Deny` ứng dụng bị cấm cho nhóm `Users`), tệp PAC lọc tên miền và script PowerShell áp/gỡ cho quản trị viên phòng Lab.
  - **Lớp 2 — Safe Exam Browser (SEB):** Xác thực chữ ký `X-SafeExamBrowser-ConfigKeyHash` / `RequestHash` phía máy chủ (chống giả User-Agent), đồng thời xuất tệp `.seb` cấu hình sẵn `permittedProcesses`, `prohibitedProcesses` và `URLFilterRules`.
  - **Lớp 3 — ExamGuard Agent 1-click `.cmd` (Windows):** Thí sinh tải 1 tệp `Chay_ExamGuard_Agent.cmd` đã nhúng sẵn token — bấm đúp là chạy (không cần mở PowerShell). Agent chỉ ghi log ứng dụng đang mở (không tự trừ điểm oan), đẩy nhóm **Ứng dụng bị CẤM** lên đầu bảng Giám thị (`LiveProctor`) kèm 3 nút xử lý trực tiếp: **Bỏ qua** (theo thí sinh hoặc cả phòng), **Đánh dấu bài**, hoặc **Tạch ngay (Đình chỉ 0đ)**.
  - **Lớp 4 — Chia sẻ toàn màn hình nhẹ:** Yêu cầu chọn *Toàn bộ màn hình*, gửi ảnh nén `<= 960px` (~45 KB mỗi 10–60s) lưu trong RAM máy chủ (trần 96 MB, tự dọn sau 15 phút, không quay video), khóa bài ngay nếu dừng chia sẻ.
  - **Lớp 5 — Hậu kiểm độ giống bài nộp kiểu MOSS:** Trích văn bản từ mã nguồn, `.zip` (bỏ rác build) và `.docx/.xlsx/.pptx`, phát hiện tệp trùng `SHA-256` 100% và so khớp cấu trúc bằng **Winnowing (`k=5, w=4`)** để bắt chép bài đổi tên biến/bảng; tuân thủ rọc phách ẩn danh trước khi công bố điểm.
- **Giám sát CCTV phòng thi (YOLO11 ONNX CPU) & Sơ đồ 3D Realtime:** Giám thị theo dõi trực tiếp qua Socket.IO.

---

## 2. Đối chiếu 5 Nền tảng Công nghệ Đăng ký

| STT | Công nghệ | Thành phần trong Repo | Vai trò Kỹ thuật & Nghiệp vụ | Cổng |
|:---:|:---|:---|:---|:---:|
| **1** | **ReactJS** | `examguard-core/src/` | SPA (React 19 + TypeScript + Vite 6): làm bài thi, cổng khóa 5 lớp, Face Check-in, phòng thi 3D, `LiveProctor`, `GradingReview`. | `3011` |
| **2** | **Python Flask** | `examguard-flask/` | Microservice giám sát CCTV phòng thi bằng **YOLO11 ONNX CPU** & đồng bộ MySQL/MongoDB. | `5000` |
| **3** | **MySQL** | `database/init_mysql.sql` | CSDL quan hệ chuẩn ACID (`examguard_db`, 13 bảng): cơ cấu đào tạo, phòng thi, phân công coi thi, bảng điểm chính thức. | `3306` |
| **4** | **MongoDB** | `examguard_ai_db` | CSDL NoSQL: đề thi đa định dạng, bài làm auto-save, vector khuôn mặt ArcFace 512-D, vi phạm, cấu hình AI & biên bản ký số. | `27017` |
| **5** | **Tailwind Framework** | `@tailwindcss/vite` | TailwindCSS v4 hỗ trợ Light/Dark mode và giao diện đáp ứng đa kích thước màn hình. | — |

*(Dịch vụ bổ trợ: `examguard-ai/` — Python FastAPI + OpenCV/ONNX Runtime chạy YuNet + ArcFace + 3D Head Pose tại cổng `8000`.)*

---

## 3. Yêu cầu Môi trường

| Thành phần | Tối thiểu (Cục bộ / Chấm ĐATN) | Khuyến nghị (Máy chủ phòng thi) |
|---|---|---|
| Hệ điều hành | Windows 10/11 64-bit | Ubuntu 22.04 / 24.04 LTS (Docker) |
| CPU / RAM | 4 nhân, RAM 8 GB | 8+ nhân, RAM 16–32 GB |
| Node.js | v20.x hoặc v22.x LTS (`npm >= 10`) | Node.js v22.x LTS (trong Docker) |
| Python | 3.10 – 3.12 (đã thêm vào `PATH`) | Python 3.11 (trong Docker) |
| Cơ sở dữ liệu | MySQL 8.0 (`:3306`) & MongoDB 7.0+ (`:27017`) | MySQL 8.0 & MongoDB 7.0 có mật khẩu + sao lưu |
| Trình duyệt | Chrome / Edge mới nhất | Chrome / Edge (+ SEB cho ca thi khóa cứng) |

---

## 4. Hướng dẫn Cài đặt & Chạy Cục bộ trên Windows

### Bước 1 — Giải nén & Cài đặt tự động (1 chạm)
Giải nén mã nguồn vào đường dẫn không dấu (VD: `D:\ExamGuard-AI\`), sau đó nhấp đúp **`install_windows.bat`** (hoặc chạy trong terminal):

```bat
install_windows.bat
```
Script sẽ tự động kiểm tra Node.js/Python, tạo 3 tệp `.env` mẫu từ `.env.example`, chạy `npm install` + `npm run build` cho `examguard-core` và `pip install` cho `examguard-ai` & `examguard-flask`.

### Bước 2 — Khởi tạo CSDL MySQL & cấu hình `.env`
1. Mở **Services (`services.msc`)**, đảm bảo **MySQL80** (`:3306`) và **MongoDB Server** (`:27017`) đang ở trạng thái **Running**.
2. Nạp lược đồ MySQL và dữ liệu mẫu (chạy 1 lần duy nhất):
   ```bat
   mysql -u root -p < database\init_mysql.sql
   mysql -u root -p < database\seed_demo.sql
   ```
3. Mở `examguard-core\.env` và `examguard-flask\.env`, điền đúng `MYSQL_PASSWORD` của máy bạn (và `GEMINI_API_KEY` nếu dùng tính năng AI sinh đề từ PDF/DOCX). Đảm bảo `INTERNAL_AI_SECRET` giống nhau ở cả 3 tệp `.env` và `SERVE_STATIC=true`, `PUBLIC_APP_URL=http://localhost:3011` trong `examguard-core\.env`.

### Bước 3 — Khởi chạy & Dừng hệ thống
- **Khởi chạy (1 chạm):** Nhấp đúp **`run_system.bat`** → tự giải phóng cổng cũ (`3011`, `5000`, `8000`), kiểm tra DB/build, mở đủ 3 dịch vụ và tự mở trình duyệt tại `http://localhost:3011`.
- **Dừng hệ thống:** Nhấn phím bất kỳ ở cửa sổ `run_system.bat` hoặc chạy **`stop_system.bat`**.
- **Chạy thử kịch bản Demo Hội đồng (3 ca thi mẫu + 4 tệp upload mẫu tại `Demo_HoiDong/`):**
  ```bat
  cd examguard-core
  npm run demo:setup   :: Tạo dữ liệu demo (CA-DEMO-LIVE, CA-DEMO-SEB, CA-DEMO-MOSS)
  npm run demo:reset   :: Reset lại về 100đ & REVIEWING giữa các lần tập dượt
  npm run demo:clean   :: Dọn sạch dữ liệu demo sau khi bảo vệ
  ```

---

## 5. Hướng dẫn Triển khai Máy chủ (Server Linux / LAN / Internet)

### A. Chạy bằng Docker Compose + Nginx Reverse Proxy (Khuyến nghị)

```bash
# 1. Tạo tệp .env tại thư mục gốc từ mẫu và điền secret mạnh (openssl rand -hex 32)
cp .env.deploy.example .env
nano .env

# 2. Quét bảo mật tĩnh trước khi deploy (bắt buộc EXIT=0)
node deploy/security-guard.mjs

# 3. Dựng và khởi chạy đủ 5 container (mysql, mongo, ai, flask, core) theo đúng thứ tự healthcheck
chmod +x deploy/deploy.sh
./deploy/deploy.sh all
```

### B. 5 Lưu ý BẮT BUỘC khi đưa lên Máy chủ thật (LAN / Internet)
1. **Bắt buộc bật HTTPS (SSL/TLS) qua Nginx hoặc Cloudflare Tunnel:** Trình duyệt Chrome/Edge **chặn Webcam (`getUserMedia`) và Chia sẻ toàn màn hình (`getDisplayMedia`, Lớp 4)** nếu truy cập từ máy khác qua IP LAN thuần `http://192.168.x.x:3011`. Chỉ hoạt động bình thường trên `http://localhost:3011` hoặc **`https://<ten-mien>`**. Cấu hình mẫu có sẵn tại [`deploy/nginx-examguard.conf`](./deploy/nginx-examguard.conf) và [`deploy/run_with_tunnel.bat`](./deploy/run_with_tunnel.bat).
2. **Đặt chính xác `PUBLIC_APP_URL`:** Ví dụ `PUBLIC_APP_URL=https://examguard.truong.edu.vn`. Biến này dùng để tính chữ ký **SEB `ConfigKeyHash`**, tạo địa chỉ trong tệp **ExamGuard Agent `.cmd`** và địa chỉ tải tệp **PAC**.
3. **Tắt dữ liệu mẫu ở Production:** Đặt `NODE_ENV=production`, `ENABLE_DEMO_SEED=false`, `ALLOW_PUBLIC_REGISTER=false` và đổi toàn bộ mật khẩu mặc định (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_AI_SECRET`, `MYSQL_ROOT_PASSWORD`, `MONGO_INITDB_ROOT_PASSWORD`).
4. **Sao lưu đồng bộ 4 vùng dữ liệu:** Khi backup/khôi phục trên Docker, luôn đồng bộ đủ 4 volume: `mysql_data`, `mongo_data`, `ai_face_data`, `core_uploads`.
5. **Giới hạn kỹ thuật cần nắm khi vận hành:**
   - **AppLocker (Lớp 1):** Chỉ thực thi chặn ứng dụng trên **Windows Enterprise / Education** (cần chạy bằng Administrator, luôn thử `-Mode AuditOnly` trên 1 máy mẫu trước).
   - **ExamGuard Agent (Lớp 3):** Chỉ hỗ trợ Windows; lần đầu bấm đúp tệp `.cmd` chưa ký số có thể hiện Windows SmartScreen (*More info → Run anyway*).
   - **Bộ nhớ tạm RAM (`lockdownRuntime.service.js`):** Ảnh snapshot màn hình mới nhất (trần 96 MB) và danh sách app đã bấm *Bỏ qua* lưu trong RAM tiến trình Node (chỉ dùng 1 instance `examguard-core`; nếu mở rộng nhiều node cần chuyển sang Redis). Toàn bộ cấu hình ca thi, bài làm, điểm uy tín, vi phạm đã *Đánh dấu* và *Đình chỉ 0đ* đều lưu bền vững trong MongoDB.

---

## 6. Tài khoản Mẫu & Kiểm tra Hệ thống

| Vai trò | Email | Mật khẩu (Dev) | Quyền hạn chính |
|---|---|---|---|
| **Admin** | `admin@examguard.edu.vn` | `123456` | Quản trị cơ cấu đào tạo, phòng 3D, phân quyền RBAC, cấu hình AI, ký số & báo cáo tổng hợp. |
| **Giảng viên / Giám thị** | `anguyen@examguard.edu.vn` | `123456` | Soạn đề thi, mở ca thi, giám sát 3D/2D/Agent, duyệt app (`Bỏ qua`/`Đánh dấu`/`Tạch 0đ`), chấm rọc phách & so độ giống MOSS. |
| **Sinh viên** | `son.luc@sinhvien.edu.vn` | `123456` | Face eKYC 5 góc, điểm danh 1:1, chia sẻ màn hình/Agent, làm bài & nộp tệp thực hành, xem kết quả sau công bố. |

| Kiểm tra nhanh | Lệnh / Đường dẫn |
|---|---|
| Core Web & API | `http://localhost:3011` và `GET http://127.0.0.1:3011/api/hello` |
| MySQL Status | `GET http://127.0.0.1:3011/api/mysql/status` |
| Face AI Health | `GET http://127.0.0.1:8000/health` |
| Flask CCTV Health | `GET http://127.0.0.1:5000/api/flask/health` |
| Bộ Unit Test Backend (33 test) | `cd examguard-core && node --test server/tests/*.test.js` |
| Quét bảo mật tĩnh | `node deploy/security-guard.mjs` |

---

## 7. Cấu trúc Thư mục Mã nguồn

```text
ExamGuard-AI/
├── README.md                         # Tài liệu tổng quan, cài đặt & vận hành server
├── install_windows.bat               # Script cài đặt tự động 1 chạm trên Windows
├── run_system.bat / stop_system.bat  # Script khởi chạy / dừng sạch 3 dịch vụ trên Windows
├── docker-compose.yml                # Triển khai 5 container Production (hardened non-root)
├── .env.deploy.example               # Mẫu biến môi trường Production cho Docker Compose
├── database/
│   ├── init_mysql.sql                # Lược đồ MySQL 13 bảng chuẩn hóa ACID
│   └── seed_demo.sql                 # Dữ liệu mẫu thử nghiệm
├── deploy/                           # deploy.sh, nginx-examguard.conf, security-guard.mjs, tài liệu triển khai
├── examguard-core/                   # React 19 + Tailwind v4 Frontend & Node.js Express 5 Backend (:3011)
│   ├── src/                          # SPA giao diện (TakeExam, LiveProctor, GradingReview, CreateSessionModal...)
│   ├── server/                       # Controllers, Services, Models, Utils (SEB, AppLocker, Winnowing MOSS, Agent)
│   ├── scripts/demo_hoidong.mjs      # Script tạo / reset / dọn bộ Demo Hội đồng
│   └── .env.example                  # Mẫu cấu hình chạy cục bộ (SERVE_STATIC=true, PUBLIC_APP_URL)
├── examguard-ai/                     # Python FastAPI Face AI Microservice (:8000) + mô hình YuNet/ArcFace ONNX
├── examguard-flask/                  # Python Flask CCTV YOLO11 ONNX & đồng bộ MySQL (:5000)
└── tools/                            # Công cụ mô phỏng camera & script đóng gói mã nguồn
```

---

## 8. Tài liệu Triển khai & Tích hợp Chuyên sâu
- **Kế hoạch triển khai máy chủ, đo tải & Go-Live Checklist:** [`deploy/KE_HOACH_TRIEN_KHAI_MAY_CHU.md`](./deploy/KE_HOACH_TRIEN_KHAI_MAY_CHU.md)
- **Tài liệu kết nối Hệ thống Quản lý Trường học Tổng (Integration API v1):** [`deploy/INTEGRATION_API.md`](./deploy/INTEGRATION_API.md)
- **Hướng dẫn cấu hình tên miền Cloudflare / Tunnel:** [`deploy/DEPLOY_SHADYFYRIX.md`](./deploy/DEPLOY_SHADYFYRIX.md)
