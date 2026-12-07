# ExamGuard AI — Integration API v1 (Kết nối Hệ thống Quản lý Trường học Tổng)

Tài liệu này dành cho **Hệ thống Quản lý Trường học Tổng** (quản lý Khoa, Khóa, Lớp, Sinh viên, Môn học, Bảng điểm) để lấy dữ liệu đồng bộ từ phân hệ **ExamGuard AI** và nhận sự kiện đẩy tự động (Webhook Push).

---

## 1. Thông tin kết nối & Xác thực

- **Base URL (Production):** `https://examguard.shadyfyrix.id.vn/api/integration/v1`
- **Base URL (Local):** `http://127.0.0.1:3011/api/integration/v1`
- **Header bắt buộc:**
  ```http
  x-api-key: <INTEGRATION_API_KEY>
  x-client-system: school-erp
  ```
- **Tùy chọn bảo mật nâng cao (HMAC-SHA256):** Khi bật `INTEGRATION_REQUIRE_HMAC=true` trong `.env`, gửi thêm:
  - `x-integration-timestamp`: Unix ms hoặc ISO timestamp (hợp lệ trong ±5 phút)
  - `x-integration-signature`: `HMAC_SHA256(secret, "${timestamp}.${METHOD}.${originalUrl}")` dạng hex

---

## 2. Danh sách REST API Pull

| Method | Endpoint | Mục đích | Query phổ biến |
|---|---|---|---|
| `GET` | `/health` | Kiểm tra tình trạng phân hệ & số lượng bản ghi | — |
| `GET` | `/overview` | Thống kê KPI khảo thí cho Dashboard tổng | — |
| `GET` | `/academic/catalog` | Lấy danh mục Khoa, Khóa, Lớp, Môn, Cơ sở, Phòng, SV, GV | `entity=all\|departments\|batches\|classes\|courses\|students\|teachers\|campuses\|rooms`, `departmentCode`, `batchCode`, `classCode`, `updatedSince`, `page`, `limit` |
| `GET` | `/exam-sessions` | Danh sách ca thi & tổng hợp sĩ số dự thi | `status`, `gradingStatus`, `courseCode`, `updatedSince`, `page`, `limit` |
| `GET` | `/exam-sessions/:sessionRef/attendance` | Danh sách thí sinh, điểm danh Face KYC & trạng thái theo ca thi | `:sessionRef` nhận cả `ObjectId` lẫn `session.code` (VD: `CA-20261206-LAB01-735`) |
| `GET` | `/grades` | **Bảng điểm & kết quả thi chuẩn hóa** theo MSV, Mã môn, Lớp, Khoa | `studentCode`, `courseCode`, `classCode`, `batchCode`, `departmentCode`, `sessionCode`, `onlyApproved=true`, `onlyPublished=true`, `updatedSince`, `page`, `limit` |
| `GET` | `/students/:studentCode/exam-history` | Toàn bộ lịch sử thi, điểm số, Face KYC & vi phạm của 1 sinh viên theo MSV | — |
| `GET` | `/violations` | Nhật ký vi phạm & cảnh báo giám sát AI | `sessionCode`, `studentCode`, `severity`, `type`, `includeDismissed=false`, `updatedSince`, `page`, `limit` |
| `GET` | `/export/snapshot` | **Đồng bộ tăng dần (Delta Sync)** toàn bộ thay đổi từ mốc `updatedSince` | `updatedSince=2026-12-01T00:00:00Z`, `limit=200` |
| `GET` | `/webhooks/deliveries` | Xem lịch sử 20 lần bắn Webhook gần nhất | `limit=20` |
| `POST` | `/webhooks/test` | Bắn thử 1 sự kiện test tới hệ thống tổng | Body JSON tùy chọn: `{ "targetUrl": "https://..." }` |

---

## 3. Ví dụ gọi API từ Hệ thống Tổng

### Lấy bảng điểm đã công bố của Khoa CNTT (JavaScript / Node.js)
```js
const res = await fetch(
  'https://examguard.shadyfyrix.id.vn/api/integration/v1/grades?departmentCode=CNTT&onlyPublished=true&page=1&limit=100',
  {
    headers: {
      'x-api-key': process.env.EXAMGUARD_API_KEY,
      'x-client-system': 'school-erp'
    }
  }
);
const { data, pagination, serverTime } = await res.json();
```

### Đồng bộ tăng dần định kỳ (Cron job mỗi 5 phút)
```bash
curl -H "x-api-key: YOUR_KEY" \
  "https://examguard.shadyfyrix.id.vn/api/integration/v1/export/snapshot?updatedSince=2026-12-06T00:00:00Z&limit=200"
```
Lưu lại trường `syncCursor` trả về để truyền vào `updatedSince` cho lần gọi tiếp theo.

---

## 4. Webhook Push (ExamGuard AI → Hệ thống Tổng)

Cấu hình trong `examguard-core/.env`:
```env
MASTER_WEBHOOK_ENABLED=true
MASTER_WEBHOOK_URL=https://he-thong-tong.example.com/api/webhooks/examguard
MASTER_WEBHOOK_SECRET=chuoi_bi_mat_chia_se_hai_ben
```

### Các sự kiện tự động đẩy:
- `exam.submitted`: Sinh viên nộp bài thi
- `grade.approved`: Giảng viên phê duyệt bảng điểm ca thi
- `grade.published`: Ban Khảo thí công bố điểm chính thức
- `session.completed`: Ca thi kết thúc & hoàn tất thu bài
- `integration.test`: Sự kiện kiểm tra từ `POST /api/integration/v1/webhooks/test`

### Xác minh chữ ký Webhook phía Hệ thống Tổng (Node.js):
```js
const crypto = require('crypto');

function verifyExamGuardWebhook(req, secret) {
  const signature = req.headers['x-examguard-signature'] || '';
  const timestamp = req.headers['x-examguard-timestamp'] || '';
  const rawBody = JSON.stringify(req.body);
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
```
