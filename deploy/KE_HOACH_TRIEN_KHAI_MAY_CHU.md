# KẾ HOẠCH TRIỂN KHAI VÀ KIỂM THỬ MÁY CHỦ — EXAMGUARD AI

> **Phạm vi phục vụ:** Hệ thống khảo thí nội bộ dành riêng cho nhà trường (Giảng viên, Sinh viên và Quản trị viên có tài khoản do nhà trường cấp).  
> **Mục tiêu:** Đưa ExamGuard AI từ môi trường cục bộ lên máy chủ vận hành ổn định, bảo toàn tuyệt đối bài làm, giữ nguyên toàn bộ chức năng đang dùng ở bản cục bộ và xác định sức chứa thực tế bằng đo tải trước khi mở thi chính thức.

---

## 1. Phạm vi và nguyên tắc triển khai

1. **Đối tượng & Phân quyền:**
   - Chỉ phục vụ tài khoản trong phạm vi nhà trường. **Đăng ký công khai (`ALLOW_PUBLIC_REGISTER=false`) và dữ liệu demo (`ENABLE_DEMO_SEED=false`) luôn ở trạng thái tắt.** Tự đăng ký tài khoản nằm ngoài phạm vi triển khai.
   - Tận dụng hệ thống phân quyền theo vai trò hiện có trong màn hình Admin để kiểm soát quyền:
     - **Admin:** Quản trị cơ cấu đào tạo, tài khoản, phân quyền, cấu hình chính sách ca thi & AI.
     - **Giảng viên / Giám thị:** Tạo ngân hàng đề, tổ chức ca thi, giám sát trực tiếp, xử lý đặc cách (`force-checkin`), chấm và duyệt điểm.
     - **Sinh viên:** Truy cập đúng ca thi được phân công, xác thực khuôn mặt, làm bài, lưu bài và nộp bài theo quyền được cấp.
2. **Đường truy cập:**
   - Giảng viên và sinh viên có tài khoản của trường được truy cập qua **cả Internet và mạng nội bộ trường (LAN)**.
   - Mọi luồng cốt lõi (đăng nhập, cấp quyền webcam, xác thực khuôn mặt, nhận đề, giám sát trực tiếp, lưu bài, nộp bài) phải được kiểm chứng trên **cả hai đường truy cập**.
3. **Thứ tự ưu tiên kỹ thuật:**
   - **Ưu tiên 1:** Bảo toàn bài làm (không mất đáp án đã xác nhận lưu, không trùng bài nộp, không sai điểm).
   - **Ưu tiên 2:** Đối chiếu đầy đủ chức năng và phân quyền giữa máy chủ và bản cục bộ.
   - **Ưu tiên 3:** Đo tải thực tế để đề xuất giới hạn quy mô mỗi ca thi.

---

## 2. Lộ trình theo hai mốc nhận máy chủ

Do chưa có thông số phần cứng chính thức, công tác chuẩn bị được tách thành 2 mốc độc lập:

### Mốc A — Trước khi nhận máy chủ
- Chốt **bản đối chiếu chuẩn (Baseline)** trên máy cục bộ: phiên bản mã nguồn (commit hash), thư viện, tệp mô hình AI ONNX, múi giờ (`Asia/Ho_Chi_Minh`) và cấu hình chức năng.
- Rà soát và xử lý các điểm phụ thuộc môi trường đã phát hiện trong mã nguồn (xem Mục 3).
- Chuẩn bị bộ dữ liệu thi thử (1 ca chuẩn có đáp án và kết quả biết trước), kịch bản kiểm thử tự động/thủ công, quy trình tạo Admin đầu tiên, quy trình sao lưu, phục hồi và quay lui.

### Mốc B — Khi nhận máy chủ
- Xác nhận cấu hình thực tế: hệ điều hành Linux, quyền triển khai Docker/Nginx, số nhân CPU, dung lượng RAM, GPU (nếu có), dung lượng & tốc độ ổ đĩa, băng thông mạng nội bộ và Internet.
- Cấu hình DNS (nội bộ và Internet), chứng chỉ HTTPS/SSL, Reverse Proxy (Nginx), WebSocket và địa chỉ nguồn thực của client.
- Chạy thử trọn ca trên cả hai mạng, kiểm tra 3 phương án dữ liệu, diễn tập khôi phục/quay lui, đo tải theo từng mốc và lập báo cáo nghiệm thu trình nhà trường quyết định.

---

## 3. Hiện trạng mã nguồn và các hạng mục cần xử lý trước khi lên máy chủ

Các phát hiện dưới đây được đối chiếu trực tiếp từ mã nguồn và cấu hình Docker hiện tại (chưa chạy thử trên máy chủ thực tế):

| STT | Hạng mục | Thực trạng trong mã nguồn | Rủi ro khi lên máy chủ | Hành động xử lý |
|---|---|---|---|---|
| 1 | **Rate Limit chung IP phòng máy** | `auth.route.js` giới hạn `25 req / 15 phút`; `server.js` giới hạn `300 req / phút` theo IP | Cả lớp 30–50 SV dùng chung 1 IP NAT phòng máy sẽ bị lỗi `429` khi đăng nhập / quét mặt đầu ca | Đo thực tế lỗi `429` theo từng luồng cùng IP; điều chỉnh ngưỡng hợp lý mà vẫn giữ chống lạm dụng |
| 2 | **`trust proxy` qua 1 hop (LAN) và 2 hop (Internet)** | `server.js` đặt `app.set('trust proxy', 1)` | Nếu Internet đi qua `Cloudflare → Nginx → Core` (2 hop) trong khi LAN đi `Nginx → Core` (1 hop), IP thật của SV qua Internet có thể bị nhận sai | Chuẩn hóa truyền `CF-Connecting-IP` / `X-Real-IP` trong `deploy/nginx-examguard.conf` và kiểm chứng `req.ip` trên cả hai mạng |
| 3 | **Lệch `LIVENESS_MODE` giữa Docker và local** | Đã chuẩn hóa `LIVENESS_MODE: ${LIVENESS_MODE:-OPENCV_MULTICUE}` trong `docker-compose.yml` | Tránh lệch hành vi liveness giữa server và local khi chưa có file MiniFASNet | Xác nhận đầy đủ tệp ONNX trước khi build image |
| 4 | **Phạm vi `COPY` & `.dockerignore` theo context** | Đã bổ sung `.dockerignore` riêng cho `examguard-core/`, `examguard-ai/`, `examguard-flask/` và loại `pytest` khỏi image production | Chặn lọt `.env`, `__pycache__`, `tests/` vào Docker image | Kiểm tra lại danh sách tệp trong image sau lần build đầu tiên trên máy chủ |
| 5 | **Cấp Admin đầu tiên khi khởi tạo mới** | `server/configs/db.js` nhánh `production` chỉ tạo vai trò, bỏ qua tài khoản mẫu | Khi triển khai theo phương án *Khởi tạo mới*, trường không có sẵn tài khoản Admin để đăng nhập | Chuẩn hóa quy trình/script cấp tài khoản Admin đầu tiên, đổi mật khẩu ngay và thử đăng nhập trước bàn giao |
| 6 | **Healthcheck còn nông** | Core `/api/hello` trả phản hồi cố định; AI trả `healthy` kể cả thiếu model; Flask có thể trả HTTP `200` kèm `DEGRADED` | Container báo `healthy` nhưng thực tế không phục vụ được ca thi | Tách kiểm tra tiến trình còn sống (*liveness*) khỏi kiểm tra sẵn sàng phục vụ ca thi (*readiness*: DB + mô hình ONNX) |
| 7 | **Kiến trúc 1 Core & 1 AI worker** | `socket.service.js` giữ trạng thái phòng trong RAM; `sessionScheduler` chạy nội tiến trình; `examguard-ai` chạy `--workers 1` trên CPU (`mem_limit: 2048m`) | Chạy nhiều Core sẽ lệch phòng/thu bài lặp; 1 AI worker trên CPU có thể thành nút cổ chai khi nhiều SV quét mặt đầu ca | Cố định đo trên 1 Core trước; theo dõi hàng đợi & CPU/RAM của `examguard-ai` ở các mốc tải để quyết định số worker/thread ONNX |
| 8 | **Tích hợp hệ thống tổng (nếu dùng)** | `docker-compose.yml` mặc định `INTEGRATION_REQUIRE_HMAC: true` | Hệ thống quản lý trường học tổng gọi thiếu header HMAC sẽ nhận `401` | Xác nhận chế độ xác thực (API Key / HMAC) và kiểm thử trước khi kết nối chính thức |

---

## 4. Ba phương án dữ liệu khi triển khai

Nhà trường lựa chọn **một phương án duy nhất** cho mỗi lần triển khai. Mọi lần chuyển dữ liệu đều phải **sao lưu dữ liệu đích trước khi thực hiện** và chạy thử trên môi trường riêng trước.

| Phương án | Phạm vi dữ liệu đưa lên | Đối tượng cần loại trừ | Tiêu chí đối chiếu bắt buộc |
|---|---|---|---|
| **1. Chỉ chuyển dữ liệu nền** | Cấu hình hệ thống, phân quyền (Roles), Khoa/Khóa/Lớp, Môn học, Phòng thi và các danh mục được chọn | Toàn bộ dữ liệu thi thử (ca thi, bài làm, điểm, vi phạm, ảnh minh chứng thử) | Khớp danh mục trên cả MongoDB & MySQL; xác nhận `0` bản ghi thi thử tồn tại |
| **2. Chuyển toàn bộ** | Tài khoản, hồ sơ khuôn mặt (`ai_face_data`), đề thi, ca thi, bài làm, điểm, lịch sử vi phạm và tệp đính kèm (`core_uploads`) | Dữ liệu rác/tạm cục bộ | Đối chiếu chéo MongoDB, MySQL và 2 kho tệp; kiểm tra toàn vẹn liên kết: `Tài khoản → Hồ sơ SV/GV → Ca thi → Bài làm → Điểm → Ảnh minh chứng` |
| **3. Khởi tạo mới** | Chỉ tài khoản quản trị (Admin) đầu tiên, vai trò chuẩn và cấu hình mặc định | Không mang dữ liệu thử từ máy cục bộ | Đăng nhập thành công bằng Admin; xác nhận đăng ký công khai tắt; danh mục sạch để trường nhập dữ liệu thật |

> **Lưu ý đồng bộ 4 vùng lưu trữ:** Các container sử dụng 4 volume độc lập gồm `mysql_data`, `mongo_data`, `ai_face_data` và `core_uploads`. Mọi thao tác sao lưu, chuyển đổi hoặc khôi phục đều phải thực hiện đồng bộ cả 4 vùng để tránh lệch dữ liệu giữa MongoDB, MySQL và kho tệp. Nếu đối chiếu thất bại, kích hoạt ngay kịch bản khôi phục bản sao lưu trước đó.

---

## 5. Kế hoạch kỹ thuật chi tiết (8 hạng mục)

### 5.1. Chốt bản đối chiếu trên máy cục bộ
- Ghi nhận phiên bản mã nguồn, danh sách thư viện, tên & checksum các tệp mô hình ONNX, múi giờ và toàn bộ thông số cấu hình đang chạy ổn định.
- Sử dụng tài khoản thử (Admin, Giảng viên, Sinh viên) chạy trọn vẹn 1 ca thi chuẩn có đáp án và điểm biết trước; lưu lại kết quả về phân quyền, lịch thi, trạng thái phòng, cảnh báo AI và điểm cuối cùng để làm chuẩn so sánh với máy chủ.

### 5.2. Đóng gói Docker và quy trình cập nhật
- Đối chiếu bản build production React bằng Node 22 (`examguard-core/Dockerfile`) và 2 dịch vụ Python 3.11 (`examguard-ai/Dockerfile`, `examguard-flask/Dockerfile`) với môi trường local.
- Kiểm tra tính tương thích phụ thuộc trên Linux, phân biệt chữ hoa/thường trong đường dẫn và quyền ghi cho `appuser` tại các thư mục volume.
- Gắn thẻ phiên bản (image tag / commit hash) rõ ràng cho từng bản build để có thể quay lui ngay lập tức.
- Kiểm thử 3 tình huống: **cài sạch**, **khởi động lại container**, và **cập nhật bản mới khi đã có bài làm** (đảm bảo tab cũ tải đủ mô-đun web mới và không tự reload làm mất bài chưa xác nhận lưu).

### 5.3. Cơ sở dữ liệu và tài khoản
- Kiểm tra kết nối ổn định từ Core/AI/Flask tới MongoDB 7.0 và MySQL 8.0, kiểm tra cấu trúc bảng/collection và các migration cần thiết.
- Kiểm tra dữ liệu, liên kết hồ sơ và quyền truy cập vẫn toàn vẹn sau khi xóa và tạo lại container (`docker compose down && docker compose up -d` giữ volume).
- Xác nhận quy trình cấp Admin đầu tiên và đảm bảo đăng ký công khai + seed demo luôn tắt.

### 5.4. Mạng, đăng nhập và phân quyền
- Đối chiếu tên miền thực với `deploy/nginx-examguard.conf`, DNS nội bộ & Internet, chứng chỉ HTTPS, chuyển tiếp WebSocket (`Upgrade`/`Connection` cho Socket.IO), CORS và cookie gia hạn phiên (`httpOnly`, `Secure`, `SameSite`).
- Kiểm thử phiên làm việc: tải lại trang (F5), hết hạn access token & tự refresh, đăng xuất, đổi tài khoản và truy cập trái quyền qua cả giao diện lẫn gọi API trực tiếp.
- Xác nhận không rò rỉ dữ liệu lớp khác, ảnh minh chứng của thí sinh khác hoặc thông tin đăng nhập/token trong nhật ký hệ thống.
- Kiểm thử cả phòng máy dùng chung 1 IP NAT cho đăng nhập và quét mặt để hiệu chỉnh Rate Limit.

### 5.5. Phát đề, lưu bài và giám sát trực tiếp
- Kiểm tra đồng bộ đồng hồ hệ thống máy chủ (NTP) theo giờ Việt Nam (`Asia/Ho_Chi_Minh`) cho các mốc: vào sớm, mở ca, khóa muộn 15 phút, gia hạn thời gian, tự động thu bài (`sessionScheduler`) và duyệt/công bố điểm.
- Kiểm thử luồng lưu bài trong `TakeExam.tsx` (lưu định kỳ + lưu sau khi đổi đáp án) dưới điều kiện mạng chậm, mất kết nối tạm thời, tải lại trang, gửi lặp request và lỗi phản hồi máy chủ. Phân biệt rõ trạng thái **đang lưu / đã xác nhận lưu / chưa lưu**.
- Kiểm thử Socket.IO realtime với 1 instance Core: sinh viên mất mạng kết nối lại đúng phòng thi, giám thị thấy đúng sĩ số trực tuyến và nhận cảnh báo kịp thời. Chỉ cân nhắc chạy nhiều Core sau khi kiểm chứng cơ chế đồng bộ phòng (Redis adapter) và khóa chống thu bài lặp.

### 5.6. AI, camera và tình trạng dịch vụ
- Đối chiếu kết quả nhận diện khuôn mặt (5 góc eKYC, xác thực 1:1 khi vào thi), liveness và phát hiện vi phạm (tư thế đầu 3D, che mặt, tai nghe, nhiều người) giữa máy chủ Docker và máy cục bộ.
- Kiểm thử cấp quyền webcam qua HTTPS trên cả mạng nội bộ và Internet, truyền ảnh giám sát và lưu ảnh minh chứng vào `core_uploads`.
- Kiểm thử tình huống lỗi: thiếu tệp mô hình ONNX, mất kết nối MongoDB hoặc MySQL và khả năng tự phục hồi sau khi kết nối lại.
- Nếu nhà trường sử dụng CCTV phòng thi: kiểm tra đường truyền thực tế từ máy chủ đến luồng RTSP trong mạng trường. Ghi rõ trong báo cáo các tính năng chưa có thiết bị thực để kiểm thử.

### 5.7. Đánh giá sức chứa và đo tải
Thực hiện trên **môi trường thử riêng** trong lúc giảng viên mở giao diện giám sát trực tiếp. Tăng tải từng nấc: **Nhóm nhỏ (5–10 SV) → 30 → 50 → 100 → 200 sinh viên** (chỉ tăng sang nấc tiếp theo khi nấc trước đạt toàn bộ tiêu chí).

**Kịch bản mô phỏng cho mỗi mức tải:**
1. **Đầu ca (Spike load):** Đăng nhập đồng thời từ cùng IP phòng máy → Xác thực khuôn mặt vào thi → Tải đề thi.
2. **Giữa ca (Sustained load):** Làm bài, đổi đáp án, tự động lưu định kỳ, gửi ảnh giám sát AI và giữ kết nối Socket.IO đồng thời.
3. **Cuối ca (Submit spike):** Nộp bài đồng loạt trong 1–2 phút cuối và đối chiếu bài đã lưu + điểm số.

**Tiêu chí Đạt / Trượt (Pass/Fail) đề xuất cho mỗi mức tải:**

| Chỉ số đo | Ngưỡng Đạt (Pass) | Hành động nếu vượt ngưỡng |
|---|---|---|
| Mất câu trả lời đã xác nhận lưu / trùng bài nộp / sai điểm | **Bắt buộc = 0** | **Dừng tăng tải ngay**, khắc phục trước khi thử lại |
| Tỷ lệ lỗi máy chủ `5xx` | **0%** | Dừng tăng tải, kiểm tra log & tài nguyên |
| Lỗi `429` ngoài ý muốn (cùng IP phòng máy) | **0%** với luồng thi hợp lệ | Rà soát `trust proxy` và cấu hình rate-limit |
| Độ trễ p95 API lưu bài (`/save-progress`) | **< 1.0 giây** | Kiểm tra tải MongoDB và I/O đĩa |
| Độ trễ p95 API nộp bài (`/submit`) | **< 2.0 giây** | Kiểm tra hàng đợi chấm tự động & lock DB |
| Độ trễ p95 xác thực khuôn mặt (`/verify-checkin`) | **< 3.0 giây** | Đo hàng đợi `examguard-ai`; đề xuất giãn nhịp vào ca hoặc tăng worker/CPU |
| Tài nguyên máy chủ (CPU / RAM / Đĩa) | CPU đỉnh **< 85%**, RAM **< 80%** `mem_limit`, **0 lần OOM/restart** | Chốt mức tải an toàn ở bậc liền trước; đề xuất nâng cấp nếu cần quy mô lớn hơn |

### 5.8. Sao lưu, khôi phục, quay lui và bàn giao
- Thiết lập sao lưu đồng bộ ngoài máy chủ cho `mysql_data`, `mongo_data`, `ai_face_data` và `core_uploads`; giới hạn quyền truy cập bản sao lưu.
- Diễn tập khôi phục trọn gói trên môi trường thử, đo và ghi lại **thời gian khôi phục (RTO)** và **khoảng dữ liệu có thể mất (RPO)**.
- Diễn tập quay lui (rollback) về phiên bản image trước đó với dữ liệu tương thích.
- Quy định chỉ cập nhật ứng dụng **ngoài khung giờ thi**. Bàn giao tài liệu vận hành (khởi động, kiểm tra sức khỏe, xử lý sự cố thường gặp).

---

## 6. Quy trình dự phòng khi dịch vụ AI gián đoạn

**Nguyên tắc:** Sự cố của microservice AI **không được phép làm gián đoạn việc làm bài, lưu bài hoặc nộp bài** của sinh viên và không được quy lỗi kỹ thuật thành vi phạm của sinh viên.

1. **Sinh viên đang làm bài:** Tiếp tục làm bài, đồng hồ đếm ngược, tự động lưu và nộp bài hoạt động bình thường.
2. **Cảnh báo giám thị:** Hệ thống báo trạng thái gián đoạn AI để giám thị chuyển sang giám sát trực tiếp / thủ công.
3. **Sinh viên chưa xác thực vào thi:** Sử dụng chức năng **`force-checkin` (đặc cách vào thi)** do giám thị thực hiện theo đúng phân quyền ca thi và có lưu lý do đặc cách vào nhật ký.
4. **Kịch bản kiểm thử bắt buộc trên môi trường thử:**
   - Chủ động ngắt container `examguard-ai` trong lúc có sinh viên đang thi và sinh viên chuẩn bị vào thi.
   - Xác nhận đồng hồ, lưu bài và nộp bài vẫn hoạt động 100%, không sinh cảnh báo vi phạm giả.
   - Kiểm thử `force-checkin` đúng quyền theo ca và kiểm tra bản ghi lý do đặc cách.
   - Ghi nhận thời điểm gián đoạn, bật lại `examguard-ai` và kiểm chứng nhận diện hoạt động ổn định trước khi thông báo giám thị AI đã phục hồi.
   - *(Nếu dịch vụ lưu bài/Core bị lỗi, xử lý theo quy trình sự cố cấp độ 1 riêng biệt.)*

---

## 7. Tiêu chí nghiệm thu và Quyết định vận hành

### Tiêu chí nghiệm thu trước khi mở thi chính thức
- [ ] Chạy trọn vẹn tối thiểu 1 ca thi thử trên **cả mạng nội bộ trường và Internet**, kết quả quyền truy cập, nhận đề, camera, giám sát, lưu bài, nộp bài và điểm khớp 100% với bản cục bộ.
- [ ] Đã kiểm thử kịch bản mất kết nối / F5 giữa giờ: không mất đáp án đã xác nhận lưu, không trùng bài nộp, không sai điểm.
- [ ] Đã đo sức chứa thực tế qua các mốc tải; xác định rõ giới hạn số sinh viên tối đa mỗi ca trên cấu hình máy chủ được cấp.
- [ ] Đã diễn tập thành công quy trình AI gián đoạn (`force-checkin`), sao lưu/khôi phục dữ liệu và quay lui phiên bản.
- [ ] Khi chuyển sang dữ liệu thật, đã áp dụng đúng 1 trong 3 phương án dữ liệu và xác nhận không lẫn kết quả của đợt thi thử.

### Mẫu tóm tắt Báo cáo Nghiệm thu trình Nhà trường quyết định

> *Kế hoạch không ấn định số ca thi thử tối thiểu; nhà trường căn cứ vào báo cáo dưới đây để quyết định mở vận hành chính thức hay yêu cầu thử lại.*

- **Phiên bản ứng dụng (Git commit / Docker image tags):** `...`
- **Cấu hình máy chủ thực tế (OS, CPU, RAM, GPU, Đĩa, Mạng):** `...`
- **Phương án dữ liệu áp dụng khi vận hành chính thức:** `[ ] Chỉ dữ liệu nền` / `[ ] Chuyển toàn bộ` / `[ ] Khởi tạo mới`
- **Kết quả đối chiếu chức năng với bản cục bộ (LAN & Internet):** `Đạt / Không đạt (kèm chi tiết sai khác)`
- **Mức tải cao nhất đã kiểm chứng thành công:** `... sinh viên đồng thời` *(ghi rõ độ trễ p95, lỗi 429/5xx, mức CPU/RAM đỉnh)*
- **Kết quả diễn tập AI gián đoạn, Sao lưu/Phục hồi (RTO/RPO) và Quay lui:** `...`
- **Sự cố còn tồn tại & đánh giá mức độ ảnh hưởng tới kỳ thi:** `...`
- **Các hạng mục chưa kiểm chứng (nếu có, VD: camera CCTV RTSP thực tế):** `...`
- **Khuyến nghị vận hành:** Giới hạn tối đa `...` sinh viên/ca thi; thời điểm cần mở rộng tài nguyên.
- **Quyết định của Nhà trường:** `[ ] Phê duyệt mở vận hành chính thức` / `[ ] Yêu cầu khắc phục và thi thử lại`

---

## 8. Pre-Production Go-Live Security & Deploy Checklist

Rà soát và đánh dấu hoàn tất toàn bộ danh mục dưới đây **trước khi mở truy cập Production** (triển khai bằng `deploy/deploy.sh` và kiểm tra bằng `node deploy/security-guard.mjs`):

### A. Bí mật & Cấu hình Môi trường (Secrets)
- [ ] Sinh mới độc lập tất cả secret bằng `openssl rand -hex 32` (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_AI_SECRET`, `INTEGRATION_API_KEY`, `MASTER_WEBHOOK_SECRET`).
- [ ] Đặt mật khẩu mạnh cho `MYSQL_ROOT_PASSWORD` và `MONGO_INITDB_ROOT_PASSWORD`; không tái sử dụng mật khẩu local/demo.
- [ ] Xác nhận `NODE_ENV=production`, `DEBUG=false`, `ALLOW_PUBLIC_REGISTER=false`, `ENABLE_DEMO_SEED=false`, không trả stack trace ở lỗi `5xx`.

### B. Cơ sở dữ liệu & Lưu trữ
- [ ] MongoDB bật xác thực (`MONGO_INITDB_ROOT_USERNAME/PASSWORD`), MySQL bật mật khẩu root mạnh.
- [ ] Database **không** publish cổng ra ngoài Internet (kiểm tra bằng `sudo ss -tulpn` — chỉ thấy `22`, `80`, `443`).
- [ ] Đã thiết lập lịch backup đồng bộ định kỳ ngoài máy chủ cho cả 4 volume (`mysql_data`, `mongo_data`, `ai_face_data`, `core_uploads`).

### C. Container, Mạng & Nginx VPS
- [ ] Tất cả `Dockerfile` chạy bằng user non-root (`node` / `appuser`), không chứa `devDependencies` hay công cụ test (`pytest`).
- [ ] Toàn bộ 5 container trong `docker-compose.yml` có `security_opt: ["no-new-privileges:true"]`, `restart: unless-stopped` và chỉ publish Core về `127.0.0.1:3011`.
- [ ] Triển khai bằng `./deploy/deploy.sh all` (build trước bằng `COMPOSE_PARALLEL_LIMIT=2` + retry 3 lần, thay container sau, kiểm tra health chủ động).
- [ ] Firewall máy chủ (UFW/Security Group) chỉ mở `80`, `443` (và `22` giới hạn SSH key / IP quản trị).
- [ ] Nginx đã cài SSL (`certbot --nginx`), bật tự động gia hạn (`certbot renew --dry-run`), bật `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, và cấu hình `X-Forwarded-For $remote_addr` khớp `app.set('trust proxy', 1)`.

### D. Kiểm thử Bảo mật & Smoke Test
- [ ] Chạy `node deploy/security-guard.mjs` đạt `EXIT=0` (0 lỗi chặn).
- [ ] Chạy `npm audit --omit=dev` (trong `examguard-core/`) để ghi nhận và xử lý lỗ hổng thư viện mức High/Critical.
- [ ] Smoke Test trên cả LAN trường và Internet: đăng nhập, refresh token qua HttpOnly cookie, đăng xuất (token cũ bị chặn cả HTTP và WebSocket), thử truy cập trái quyền (`403`), xác thực khuôn mặt, làm bài, lưu bài, nộp bài và kết nối `wss://` ổn định.

