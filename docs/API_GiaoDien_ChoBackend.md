# API mà giao diện đang chờ backend

Tài liệu này liệt kê các API trong API Contract v1.0 mà giao diện đã làm xong nhưng máy chủ chưa có, kèm dạng dữ liệu giao diện đang dùng. Khi máy chủ trả 404 với thông điệp "Không tìm thấy API." (mặc định của `backend/src/app.js` cho đường dẫn chưa cài đặt), trang tương ứng hiện thông báo "chưa có API ở máy chủ" thay vì báo lỗi. Backend làm đúng đường dẫn và dạng dữ liệu dưới đây thì giao diện chạy được ngay, không phải sửa.

Dữ liệu giả cho các API này nằm ở `frontend/src/mock/facility.js`, có kiểm thử ở `frontend/src/mock/facility.test.js`. Chạy giao diện với `VITE_API_MOCK=true` để xem các trang này hoạt động khi backend chưa xong. Cột dữ liệu theo ERD v4.1, mã lỗi theo bảng 1.1 của API Contract.

## 1. Thiết bị và lịch phòng (đã có)

Quản lý thiết bị (SCRUM-9) và lịch đã duyệt của phòng (SCRUM-16) đã có ở máy chủ, xem `API_QR_CheckIn_BaoHong.md` mục 5 và mục 6.

## 2. Bàn giao, nhận trả, check-in (đã có)

Bàn giao và nhận trả (SCRUM-22), check-in (SCRUM-23) đã có ở máy chủ, xem `API_QR_CheckIn_BaoHong.md` mục 2 và mục 4.

## 3. Bảo trì (SCRUM-25)

| Phương thức | Đường dẫn | Giao diện gửi | Giao diện cần nhận |
|---|---|---|---|
| POST | /maintenance-tickets | `{ incidentId, note }` | `{ ticket }`. Thiết bị chuyển `MAINTENANCE`, báo hỏng chuyển `IN_PROGRESS` |
| PATCH | /maintenance-tickets/{id} | `{ status: 'DONE', note }` | `{ ticket }`. Thiết bị trở lại `GOOD`, báo hỏng chuyển `RESOLVED` |

Báo hỏng (POST /incidents, GET /incidents) đã có ở máy chủ (SCRUM-24), xem `API_QR_CheckIn_BaoHong.md`. Khi có phiếu bảo trì, GET /incidents điền `ticket: { id, status, note }` thay cho `null`.

## 4. Quy tắc duyệt (SCRUM-17, SCRUM-21)

GET /approval-rules trả `{ items }`, mỗi phần tử `{ id, code, name, priority, condition, targetOrg: { id, name }, active }`. POST /approval-rules và PATCH /approval-rules/{id} nhận `{ code, name, priority, targetOrgId, active, condition }` và trả `{ rule }`. PATCH chỉ có `{ active }` dùng cho nút bật tắt. Trường `condition` ứng với cột `condition_json`, gồm `timeFrom`, `timeTo` dạng HH:mm và `minParticipants`, cần ít nhất một điều kiện.

## 5. Báo cáo thống kê (SCRUM-27)

GET /reports/summary nhận `from`, `to` và trả `{ requests: { total, byStatus }, brokenEquipment, openIncidents, roomUsage }`. Trong đó `byStatus` đếm theo `DRAFT`, `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`, `EXPIRED`; `roomUsage` là danh sách `{ roomCode, roomName, bookings, hours }` của các lượt đã duyệt, xếp giảm dần theo số giờ.

## 6. Bổ sung cho các màn hình đã có API

Một số bộ lọc trong wireframe cần thêm tham số ở API đã có nên giao diện chưa làm. GET /requests cần `from`, `to` và `q` (mã yêu cầu hoặc mã phòng) cho bộ lọc của WF-04. GET /approvals cần `organizationId`, `roomType`, `campus` và quy mô cho bộ lọc của WF-06. Các bước duyệt trong đối tượng `request` đã có `decidedAt` và `decisionReason` (SCRUM-32) nên WF-05 hiện được thời điểm và ghi chú của từng cấp.
