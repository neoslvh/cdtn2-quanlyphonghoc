# API thiết bị, lịch phòng, mã QR, check-in, báo hỏng, bàn giao, bảo trì và báo cáo

Tài liệu mô tả các API của FR-05 (SCRUM-10), FR-18 (SCRUM-23), FR-19 (SCRUM-24) FR-17 (SCRUM-22), FR-04 (SCRUM-9), FR-11 (SCRUM-16), FR-20 (SCRUM-25) và FR-22 (SCRUM-27). Đường dẫn đặt dưới `/api`, lỗi theo mẫu chung `{ error: { code, message, details } }` của API Contract mục 1.1. Dữ liệu lưu ở hai bảng `checkin` và `incident_report` theo ERD v4.1 (migration `20261129000000_checkin_bao_hong`); bảng `incident_report` có thêm cột `image_name` giữ tên gốc của ảnh để hiển thị.

## 1. Mã QR của phòng và thiết bị (SCRUM-10)

| Phương thức | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| GET | /rooms/{id}/qr | FACILITY_STAFF, ADMIN | Ảnh SVG mã QR của phòng, dán tại cửa phòng để check-in |
| GET | /equipment/{id}/qr | FACILITY_STAFF, ADMIN | Ảnh SVG mã QR của thiết bị |
| GET | /qr/{token} | Đã đăng nhập | `{ type: 'ROOM', room }` hoặc `{ type: 'EQUIPMENT', equipment }` |

Mỗi phòng và thiết bị có cột `qr_token` duy nhất. Mã QR chứa đường dẫn `{APP_URL}/qr/{token}`, nên quét bằng camera điện thoại là mở trang thông tin tài nguyên trên giao diện; chưa đăng nhập thì đăng nhập xong quay lại đúng trang đó. Dưới hình QR in mã phòng hoặc mã tài sản và token để nhập tay khi trình duyệt không quét được. Địa chỉ lấy từ biến môi trường `APP_URL`, không có thì dùng `RENDER_EXTERNAL_URL` do Render tự cấp. Mã QR được in và dán cố định nên khi `NODE_ENV=production` máy chủ không lấy địa chỉ từ header `Host` do client gửi (giả được để trỏ sang trang lạ); thiếu cả hai biến thì trả 500 `CONFIG_ERROR`. Chỉ khi chạy thử mới dùng địa chỉ người dùng đang mở (có xét `X-Forwarded-Proto`).

GET /qr/{token} trả trạng thái hiện tại của tài nguyên, kể cả khi phòng ngừng sử dụng hay thiết bị hỏng. Phòng gồm `{ id, code, name, roomType, capacity, status }`; thiết bị gồm `{ id, assetCode, name, equipmentType, status, qrToken, room: { id, code } | null }`. Token không tồn tại trả 404 `NOT_FOUND`.

GET /rooms/{id} trả thêm `room.equipmentItems` là danh sách thiết bị của phòng (cùng dạng thiết bị ở trên), dùng cho ô chọn thiết bị khi báo hỏng.

## 2. Check-in bằng QR (SCRUM-23)

Thứ tự sử dụng phòng: nhân viên cơ sở vật chất bàn giao (mục 4), người đăng ký check-in, báo hỏng nếu có sự cố (mục 3), nhân viên nhận trả. Máy chủ bắt thứ tự này: check-in cần đã bàn giao và chưa nhận trả, báo hỏng cần đã check-in và chưa nhận trả. Nhận trả không bắt buộc check-in, để nhân viên vẫn đóng được biên bản khi người đăng ký không đến; khi đó hộp nhận trả hiện cảnh báo "Người đăng ký chưa check-in".

POST /requests/{id}/checkin, quyền REQUESTER, nhận `{ qrToken }` và trả `{ request }`. `qrToken` nhận cả đường dẫn quét được từ mã QR lẫn token nhập tay.

| Tình huống | Kết quả |
|---|---|
| Thiếu mã | 400 `VALIDATION_ERROR`, `details[].field = 'qrToken'` |
| Phiếu không phải của người gọi | 404 `NOT_FOUND` |
| Phiếu chưa ở trạng thái APPROVED | 409 `INVALID_STATE` "Chỉ check-in được yêu cầu đã duyệt." |
| Mã QR không phải của phòng trong phiếu (kể cả mã thiết bị) | 409 `INVALID_STATE` "Mã QR không phải của phòng {mã phòng}." |
| Ngoài khung giờ từ 15 phút trước giờ bắt đầu đến giờ kết thúc | 409 `INVALID_STATE` "Chỉ check-in được từ {giờ} đến {giờ}." |
| Đã check-in | 409 `INVALID_STATE` "Yêu cầu này đã check-in." |
| Phòng chưa được bàn giao | 409 `INVALID_STATE` "Phòng chưa được bàn giao. Liên hệ nhân viên cơ sở vật chất nhận phòng rồi check-in." |
| Phòng đã nhận trả | 409 `INVALID_STATE` "Phòng đã nhận trả nên không check-in được nữa." |

Mỗi phiếu chỉ có một dòng check-in nhờ ràng buộc unique `request_id`, nên hai lần bấm cùng lúc chỉ một lần thành công. Check-in ghi nhật ký `REQUEST_CHECKED_IN`. Đối tượng `request` có thêm `checkin` là `{ checkedInAt, result }` hoặc `null`.

## 3. Báo hỏng thiết bị (SCRUM-24)

POST /incidents, quyền REQUESTER, nhận multipart gồm `requestId`, `equipmentId`, `description` và `image` (tùy chọn), trả 201 `{ incident }`.

- Mô tả bắt buộc, tối đa 2.000 ký tự.
- Ảnh chỉ nhận PNG hoặc JPG, kiểm cả đuôi tệp lẫn chữ ký đầu tệp (sai trả 415 `UNSUPPORTED_FILE_TYPE`), tối đa 5 MB (vượt trả 413 `FILE_TOO_LARGE`).
- Phiếu phải là của người báo và đã duyệt (409 `INVALID_STATE` nếu chưa duyệt); thiết bị phải thuộc phòng của phiếu (400 `VALIDATION_ERROR` với `field = 'equipmentId'`).
- Phải đã check-in và phòng chưa nhận trả: chưa check-in trả 409 `INVALID_STATE` "Cần check-in tại phòng trước khi báo hỏng thiết bị.", đã nhận trả trả 409 "Phòng đã nhận trả nên không báo hỏng được nữa.". Trang chi tiết phiếu chỉ hiện nút Báo hỏng thiết bị trong khoảng này.
- Chỉ báo hỏng trong thời gian dùng phòng, cùng khung giờ với check-in (409 `INVALID_STATE` "Chỉ báo hỏng được trong thời gian sử dụng phòng, từ {giờ} đến {giờ}.").
- Chỉ thiết bị đang `GOOD`: thiết bị đã báo hỏng hoặc đang bảo trì trả 409 `INVALID_STATE`, không tạo báo hỏng trùng và không đổi sai trạng thái bảo trì.
- Tạo báo hỏng ở trạng thái `OPEN`, chuyển thiết bị sang `BROKEN` và ghi nhật ký `INCIDENT_REPORTED` trong cùng một giao dịch. Thiết bị chỉ được đổi khi còn `GOOD` (cập nhật có điều kiện), nên hai người báo cùng lúc thì một người nhận 409. Bị từ chối hoặc lưu cơ sở dữ liệu thất bại thì xóa ảnh đã lưu.

GET /incidents, quyền FACILITY_STAFF và ADMIN, nhận `status` (`OPEN`, `IN_PROGRESS`, `RESOLVED`), `page`, `pageSize`, trả `{ items, page, pageSize, total }`, mới nhất trước. Mỗi phần tử gồm `{ id, createdAt, description, imageName, status, reporterName, request: { id, code }, room: { code }, equipment: { id, assetCode, name }, ticket }`. `ticket` là `null` cho đến khi có phiếu bảo trì (SCRUM-25).

## 4. Bàn giao và nhận trả phòng (SCRUM-22)

| Phương thức | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| GET | /requests?status=APPROVED | REQUESTER, FACILITY_STAFF, ADMIN | Nhân viên cơ sở vật chất và quản trị viên thấy mọi phiếu; người đăng ký chỉ thấy phiếu của mình |
| GET | /requests?status=APPROVED&upcoming=1 | REQUESTER, FACILITY_STAFF, ADMIN | Chỉ phiếu chưa hết giờ (`end_at` sau thời điểm gọi) và chưa nhận trả, xếp theo giờ bắt đầu sớm nhất trước. Trang chủ của người đăng ký dùng cho mục Phòng sắp dùng |
| POST | /requests/{id}/handover | FACILITY_STAFF, ADMIN | Nhận `{ conditionNote }` (tùy chọn, tối đa 1.000 ký tự), trả `{ request }` |
| POST | /requests/{id}/return | FACILITY_STAFF, ADMIN | Nhận `{ conditionNote }` là tình trạng sau sử dụng, trả `{ request }` |

Bàn giao chỉ cho phiếu `APPROVED`, chưa bàn giao và chưa quá giờ kết thúc; nhận trả chỉ khi đã bàn giao và chưa nhận trả. Sai điều kiện trả 409 `INVALID_STATE` với các thông báo "Chỉ bàn giao yêu cầu đã duyệt.", "Yêu cầu này đã được bàn giao.", "Đã quá giờ kết thúc sử dụng nên không bàn giao được.", "Yêu cầu chưa được bàn giao.", "Yêu cầu này đã nhận trả.". Ghi chú quá dài trả 400 với `field = 'conditionNote'`.

Dữ liệu lưu ở bảng `usage_handover` theo ERD v4.1 (migration `20261129010000_ban_giao`), thêm `return_note` và hai cột JSONB `handover_items`, `return_items` là danh sách thiết bị của phòng kèm tình trạng tại thời điểm bàn giao và nhận trả. Mỗi phiếu một biên bản nhờ unique `request_id`; nhận trả là cập nhật có điều kiện `returned_at IS NULL`, nên hai lần bấm cùng lúc chỉ một lần thành công. CHECK bảo đảm người và thời điểm nhận trả đi cùng nhau, thời điểm nhận trả không trước thời điểm bàn giao. Nhật ký ghi `REQUEST_HANDED_OVER` và `REQUEST_RETURNED`.

Nhắc phòng chưa nhận trả: máy chủ quét mỗi phút, phòng đã bàn giao mà quá giờ kết thúc 15 phút vẫn chưa nhận trả thì gửi thông báo "Phòng chưa được nhận trả" cho mọi nhân viên cơ sở vật chất đang hoạt động. Cột `overdue_notified_at` (migration `20261202000000_nhac_tra_phong`) ghi thời điểm đã nhắc; lệnh đánh dấu là UPDATE có điều kiện cột này còn trống nên mỗi biên bản chỉ được nhắc một lần, kể cả khi hai lần quét chạy chồng nhau.

Đối tượng `request` có thêm `handover` là `null` hoặc `{ handedOverAt, handedOverBy, conditionNote, items, returnedAt, returnedBy, returnNote, returnItems }`, trong đó `handedOverBy`, `returnedBy` là họ tên, `items`, `returnItems` là danh sách `{ assetCode, name, equipmentType, status }`. Trang chi tiết phiếu hiện lại biên bản ở mục Sử dụng phòng.

## 5. Quản lý thiết bị (SCRUM-9)

| Phương thức | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| GET | /equipment | FACILITY_STAFF, ADMIN | Lọc `roomId`, `equipmentType`, `status`, `q` (mã tài sản hoặc tên), phân trang `page`, `pageSize`; sắp theo mã tài sản |
| POST | /equipment | FACILITY_STAFF, ADMIN | Nhận `{ assetCode, name, equipmentType, status, roomId \| null }`, trả 201 `{ equipment }`; mã QR do cơ sở dữ liệu sinh |
| GET | /equipment/{id} | FACILITY_STAFF, ADMIN | `{ equipment }` |
| PATCH | /equipment/{id} | FACILITY_STAFF, ADMIN | Nhận đủ các trường như POST, trả `{ equipment }` |

`equipmentType` nhận `PROJECTOR`, `MICROPHONE`, `AUDIO`, `AIR_CONDITIONER` (có CHECK ở cơ sở dữ liệu, migration `20261201000000_thiet_bi`); `status` nhận `GOOD`, `BROKEN`, `MAINTENANCE`. `roomId` để trống nghĩa là thiết bị ở kho. Mã tài sản tối đa 50 ký tự, tên tối đa 150 ký tự; dữ liệu sai trả 400 kèm `details` theo từng ô. Mã tài sản trùng (không phân biệt hoa thường, kể cả khi hai người thêm cùng lúc) trả 400 với `field = 'assetCode'` và thông báo "Mã tài sản đã tồn tại.". Nhật ký ghi `EQUIPMENT_CREATED` và `EQUIPMENT_UPDATED` kèm giá trị trước, sau.

Báo phiếu sắp dùng phòng (FR-20): khi thiết bị chuyển từ `GOOD` sang `BROKEN` hoặc `MAINTENANCE` (sửa ở đây hay qua báo hỏng ở mục 3), hoặc phòng chuyển từ `AVAILABLE` sang `MAINTENANCE` hoặc `UNAVAILABLE` (PATCH /rooms/{id}), người đăng ký của mỗi phiếu `APPROVED` cùng phòng có giờ bắt đầu sau thời điểm đó nhận thông báo "Phòng sắp sử dụng có thay đổi" nêu thay đổi, mã phiếu và giờ dùng. Phiếu đang dùng của chính người báo hỏng không nhận. Hệ thống không tự hủy phiếu, Phòng Quản trị cơ sở vật chất liên hệ bố trí lại nếu cần. Gửi thông báo lỗi thì chỉ ghi log, thao tác chính vẫn thành công.

Chỉ thiết bị `GOOD` được tính là khả dụng khi tra cứu phòng và lập phiếu (BR-08). Đối tượng phòng trả thêm `unavailableEquipment` là số thiết bị đang Hỏng hoặc Đang bảo trì, trang Quản lý phòng hiện cảnh báo khi số này lớn hơn 0.

## 6. Lịch của phòng (SCRUM-16)

GET /rooms/{id}/bookings, mọi vai trò đã đăng nhập, nhận `from`, `to` (ISO 8601 có múi giờ, khoảng không quá 31 ngày) và trả `{ room: { id, code, name }, items }`, sắp theo giờ bắt đầu. Mỗi phần tử là một trong hai loại:

- `type: 'BOOKING'`: lượt đặt đã duyệt, gồm `requestId`, `requestCode`, `startAt`, `endAt`, `purpose`, `organizationName`, `requesterName` (là `null` khi người gọi là người đăng ký, để không lộ tên người đề xuất của phiếu khác) và `usage` là tình trạng sử dụng: `APPROVED`, `CHECKED_IN`, `HANDED_OVER`, `RETURNED`.
- `type: 'CLASS'`: buổi học chính khóa đang hiệu lực, gồm `sessionId`, `startAt`, `endAt`, `courseCode`, `courseName`, `classCode`.

Phiếu đang chờ duyệt chưa giữ phòng nên không có trong lịch. Thiếu hoặc sai `from`, `to`, hay khoảng quá 31 ngày trả 400; phòng không có trả 404. Giao diện xem theo ngày hoặc theo tuần (thứ hai đến chủ nhật).

## 7. Phiếu bảo trì (SCRUM-25)

| Phương thức | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| POST | /maintenance-tickets | FACILITY_STAFF, ADMIN | Nhận `{ incidentId, note }`, trả 201 `{ ticket }` |
| PATCH | /maintenance-tickets/{id} | FACILITY_STAFF, ADMIN | `{ status: 'DONE', note }` để hoàn tất, hoặc chỉ `{ note }` để ghi tiến độ; trả `{ ticket }` |

Phiếu gồm `{ id, incidentId, equipmentId, status, startedAt, completedAt, note }`, `status` là `IN_PROGRESS` hoặc `DONE`. Bảng `maintenance_ticket` theo ERD v4.1 (migration `20261201020000_bao_tri`), unique `incident_id` nên mỗi báo hỏng có tối đa một phiếu; CHECK bảo đảm phiếu `DONE` luôn có `completed_at` và ngược lại.

Tạo phiếu chỉ từ báo hỏng `OPEN`, trong một giao dịch: báo hỏng sang `IN_PROGRESS`, thiết bị sang `MAINTENANCE` (không còn khả dụng khi tra cứu, lập phiếu và không báo hỏng lại được), ghi nhật ký `MAINTENANCE_STARTED`. Báo hỏng đã có phiếu hoặc đã xử lý trả 409 `INVALID_STATE`; hai người bấm cùng lúc chỉ một thành công. Hoàn tất cũng trong một giao dịch: phiếu sang `DONE` kèm thời điểm, báo hỏng sang `RESOLVED`, thiết bị trở lại `GOOD`, ghi nhật ký `MAINTENANCE_DONE`. Phiếu đã hoàn tất trả 409 "Phiếu bảo trì đã hoàn tất."; `status` khác `DONE` trả 400. GET /incidents trả `ticket: { id, status, note }` cho báo hỏng đã có phiếu.

## 8. Báo cáo thống kê (SCRUM-27)

GET /reports/summary, chỉ ADMIN, nhận `from`, `to` (ISO 8601 có múi giờ, khoảng không quá 366 ngày) và trả:

- `requests: { total, byStatus }`: số yêu cầu có giờ bắt đầu trong khoảng, đếm theo `DRAFT`, `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED` (phiếu bị hệ thống tự hủy theo BR-07 tính vào `CANCELLED`).
- `roomUsage`: danh sách `{ roomCode, roomName, bookings, hours }` của các lượt đặt đang giữ phòng trong khoảng, xếp giảm dần theo số giờ.
- `incidents: { reports, equipmentCount, equipment }`: số báo hỏng tạo trong khoảng, số thiết bị bị báo hỏng và danh sách `{ assetCode, name, roomCode, reports }` xếp theo số lần báo hỏng.
- `brokenEquipment`: số thiết bị đang Hỏng hoặc Đang bảo trì; `openIncidents`: số báo hỏng chưa xử lý xong (hai số này tính tại thời điểm xem).

Thiếu hoặc sai `from`, `to`, hay khoảng quá 366 ngày trả 400.

