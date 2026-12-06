# Hướng dẫn Deploy ExamGuard AI lên `examguard.shadyfyrix.id.vn` (Cloudflare + iNET)

> **Lưu ý:** Tên miền gốc `shadyfyrix.id.vn` hiện đang chạy website cá nhân (`MY WEBSITE`) trên Cloudflare Workers.  
> Để **không xung đột**, ExamGuard AI chạy trên subdomain **`examguard.shadyfyrix.id.vn`**.

---

## Bước 1: Kiểm tra Nameserver tại iNET -> Cloudflare
1. Trên **iNET**, đảm bảo tên miền `shadyfyrix.id.vn` đang trỏ Nameserver về 2 NS của Cloudflare (nếu website gốc đang chạy Cloudflare Workers thì bước này đã xong).
2. Vào **Cloudflare Dashboard** -> chọn zone **`shadyfyrix.id.vn`**.

---

## Cách A: Deploy lên VPS Linux bằng Docker Compose (Khuyên dùng cho Production)

### 1. Trỏ DNS trên Cloudflare
- Vào **DNS -> Records -> Add record**:
  - **Type:** `A`
  - **Name:** `examguard` (tạo thành `examguard.shadyfyrix.id.vn`)
  - **IPv4 address:** `<IP_VPS_CỦA_BẠN>`
  - **Proxy status:** Bật **Proxied** (đám mây cam)
- Vào **SSL/TLS -> Overview**: chọn **Full** (hoặc **Full (strict)** nếu cài Cloudflare Origin Certificate trên Nginx).
- Vào **Network**: đảm bảo **WebSockets** đang **ON** (cần cho Socket.IO giám sát thi realtime).

### 2. Chạy trên VPS
```bash
git clone <URL_REPO_CỦA_BẠN> examguard-ai
cd examguard-ai

# Tạo file .env từ mẫu và thay các mật khẩu/secret thật
cp .env.deploy.example .env
nano .env

# Build & khởi chạy toàn bộ 5 container (MySQL, MongoDB, Face AI, Flask CCTV, Core Node+React)
docker compose up -d --build

# Kiểm tra trạng thái
docker compose ps
curl http://127.0.0.1:3011/api/hello
```

### 3. Cấu hình Nginx Reverse Proxy (trên VPS)
```bash
sudo cp deploy/nginx-examguard.conf /etc/nginx/sites-available/examguard.shadyfyrix.id.vn
sudo ln -s /etc/nginx/sites-available/examguard.shadyfyrix.id.vn /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

---

## Cách B: Public trực tiếp từ máy hiện tại / Server nội bộ qua Cloudflare Tunnel (Không cần VPS)

1. Chạy hệ thống ở chế độ production (build frontend trước):
   ```powershell
   cd examguard-core
   npm run build
   ```
   Đặt `NODE_ENV=production`, `SERVE_STATIC=true`, `APP_DOMAIN=examguard.shadyfyrix.id.vn` trong `examguard-core/.env`, rồi khởi động 3 service (`run_system.bat` hoặc `docker compose up -d`).
2. Vào **Cloudflare Zero Trust -> Networks -> Tunnels -> Create a tunnel**:
   - Đặt tên tunnel: `examguard-tunnel`
   - Cài `cloudflared` theo lệnh Cloudflare cấp.
   - Thêm **Public Hostname**:
     - **Subdomain:** `examguard` | **Domain:** `shadyfyrix.id.vn`
     - **Service Type:** `HTTP` | **URL:** `127.0.0.1:3011`
3. Cloudflare tự tạo bản ghi CNAME + HTTPS SSL hợp lệ cho `https://examguard.shadyfyrix.id.vn` (hỗ trợ đầy đủ Webcam/MediaDevices HTTPS và WebSocket Socket.IO).

---

## Kiểm tra sau khi lên server
- Truy cập `https://examguard.shadyfyrix.id.vn` -> giao diện React tải bình thường.
- Kiểm tra API: `https://examguard.shadyfyrix.id.vn/api/hello` -> `{"message":"API running 🚀"}`.
- Kiểm tra MySQL: `https://examguard.shadyfyrix.id.vn/api/mysql/status`.
- Mở DevTools -> Network -> kiểm tra WebSocket (`socket.io`) kết nối `101 Switching Protocols` không bị lỗi CORS/CSP.
