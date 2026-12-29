# Hướng dẫn Kết nối Camera Thật & Mô phỏng nhiều Camera RTSP (Không cần phần cứng CCTV)

Tài liệu này hướng dẫn cách test đầy đủ tính năng **Multi-Camera CCTV + Phân tích hành vi đa người (YOLO11 ONNX CPU)** trong ExamGuard AI khi bạn chưa có camera IP thật hoặc chưa biết hãng camera nhà trường đang sử dụng.

> **Lưu ý cấu hình bảo mật SSRF cho demo cục bộ**:
> - Để sử dụng nguồn cục bộ (**Cách A `usb://0`**, **MediaMTX `rtsp://127.0.0.1:8554/...`** hoặc **tệp `.mp4` local**), hãy đảm bảo `examguard-flask/.env` có dòng `ALLOW_LOCAL_CCTV_SOURCES=true` (mặc định đã bật sẵn trong `examguard-flask/.env.example` cho môi trường dev/demo Windows).
> - Khi triển khai máy chủ Production công khai, đặt `ALLOW_LOCAL_CCTV_SOURCES=false` để chặn SSRF; khi đó **Cách B (IP Webcam LAN `http://192.168.x.x:8080/video`)** và camera RTSP LAN vẫn hoạt động bình thường.

---

## 1. Cách test nhanh không cần cài thêm phần mềm

### Cách A: Dùng Webcam Laptop / USB Camera (`usb://0`)
1. Vào **Giám sát phòng thi (`LiveProctor`)** → chọn tab **Camera CCTV** → bấm **Thêm Nhanh Camera Test**.
2. Chọn preset **`Webcam USB (usb://0)`** → bấm **Chạy Ngay**.
3. Đứng dậy, quay đầu, giơ tay hoặc giơ điện thoại trước camera để kiểm tra khung xương **YOLO11n-Pose** và cảnh báo hành vi real-time.

### Cách B: Dùng Điện thoại làm Camera IP không dây (Khuyến nghị khi demo bảo vệ ĐATN)
1. Trên điện thoại Android, cài ứng dụng miễn phí **IP Webcam** (hoặc **DroidCam**).
2. Kết nối điện thoại và máy tính vào **cùng mạng Wi-Fi / Hotspot**.
3. Mở **IP Webcam** → kéo xuống chọn **Start server** → màn hình hiện địa chỉ dạng `http://192.168.1.50:8080`.
4. Trong ExamGuard AI, nhập URL:
   ```text
   http://192.168.1.50:8080/video
   ```
5. Nếu dùng 2 điện thoại (1 cái đặt góc trước phòng, 1 cái đặt góc sau phòng), bạn test được ngay kịch bản **2 Camera trong 1 phòng** trên cùng màn hình `Camera CCTV`!

---

## 2. Giả lập nhiều luồng RTSP chuẩn công nghiệp bằng MediaMTX + FFmpeg

Nếu muốn giả lập **2–6 camera RTSP phòng thi đồng thời** từ các file video `.mp4` có sẵn (hoặc video tạo bằng script `generate_demo_video.py`):

### Bước 1: Tải MediaMTX & FFmpeg (Windows)
- Tải `mediamtx` tại GitHub Releases (`mediamtx_v*_windows_amd64.zip`), giải nén vào `tools/camera-sim/`.
- Chạy MediaMTX:
  ```powershell
  .\mediamtx.exe
  ```
  (MediaMTX mặc định mở server RTSP tại port `8554`).

### Bước 2: Phát nhiều video `.mp4` thành nhiều luồng RTSP thật
Mở PowerShell mới, chạy lệnh phát lặp vô tận cho từng góc camera:

```powershell
# Camera 1: Góc trước phòng P302
ffmpeg -re -stream_loop -1 -i room_front.mp4 -c:v libx264 -preset ultrafast -f rtsp rtsp://127.0.0.1:8554/p302_front

# Camera 2: Góc sau phòng P302
ffmpeg -re -stream_loop -1 -i room_back.mp4 -c:v libx264 -preset ultrafast -f rtsp rtsp://127.0.0.1:8554/p302_back
```

### Bước 3: Gắn vào ExamGuard AI
Vào **Cấu hình phòng thi → Tab "Ảnh Chụp Phòng Thi & CCTV"**:
- Thêm Camera 1 (`FRONT_LEFT`): `rtsp://127.0.0.1:8554/p302_front`
- Thêm Camera 2 (`BACK_RIGHT`): `rtsp://127.0.0.1:8554/p302_back`
- Bấm **Kiểm Tra Kết Nối** và **vẽ 4 điểm ROI cho từng bàn (`1-1`, `1-2`...)** ngay trên ảnh chụp camera!

---

## 3. Bảng tham chiếu URL RTSP các hãng Camera phổ biến tại trường học

Khi triển khai với camera thật của trường, chỉ cần hỏi Phòng IT **IP camera, tài khoản/mật khẩu (hoặc tài khoản view-only)** và dùng **Bộ tạo URL theo hãng** tích hợp sẵn trong Modal Cấu hình Phòng thi:

| Hãng Camera / Đầu ghi NVR | Mẫu URL Sub-stream (Khuyên dùng cho AI CPU mượt) |
|---|---|
| **Hikvision** | `rtsp://user:pass@IP:554/Streaming/Channels/102` *(Kênh 1, luồng phụ 02; NVR kênh K là `K02`)* |
| **Dahua / KBVision** | `rtsp://user:pass@IP:554/cam/realmonitor?channel=1&subtype=1` |
| **Uniview (UNV)** | `rtsp://user:pass@IP:554/unicast/c1/s1/live` |
| **Imou / EZVIZ** | `rtsp://admin:VerificationCode@IP:554/cam/realmonitor?channel=1&subtype=1` |
| **TP-Link Tapo** | `rtsp://user:pass@IP:554/stream2` |
| **ONVIF Tự động** | Dùng nút **"Quét ONVIF LAN"** trong Cấu hình Phòng thi để tự tìm IP camera trong mạng nội bộ |
