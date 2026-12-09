# API duyệt phiếu, thông báo và nhật ký thao tác

Tài liệu này bổ sung cho SRS (FR-10, FR-11, FR-14, FR-21), API Contract mục 1.4 và ERD v4.1, ghi lại phần đã cài đặt ở Sprint 2. Mọi đường dẫn nằm dưới `/api`. Lỗi trả về theo mẫu `{ "error": { "code", "message", "details" } }`.

## 1. Các endpoint

| Phương thức | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| GET | /approvals | APPROVER, FACILITY_STAFF | Phiếu PENDING có bước đang chờ đơn vị của người gọi, cũ nhất trước. Phân trang bằng `page`, `pageSize`. Thêm `scope=handled` thì trả các phiếu có bước của đơn vị người gọi đã đồng ý hoặc từ chối (mọi trạng thái phiếu), mới gửi trước, để người duyệt theo dõi tiếp. |
| GET | /requests/:id | REQUESTER (phiếu của mình), APPROVER (phiếu có bước của đơn vị mình), FACILITY_STAFF, ADMIN | Chi tiết phiếu. Người duyệt của đơn vị không có bước trong phiếu, kể cả phiếu nháp chưa có chuỗi duyệt, nhận 404 như phiếu không tồn tại. Phiếu `PENDING` có thêm `competing` (xem mục 2). |
| POST | /requests/:id/approve | APPROVER hoặc FACILITY_STAFF của đơn vị ở bước hiện tại | Đồng ý bước hiện tại, `reason` tùy chọn. Bước cuối tạo `room_booking` ACTIVE và chuyển phiếu sang APPROVED. |
| POST | /requests/:id/reject | APPROVER hoặc FACILITY_STAFF của đơn vị ở bước hiện tại | Từ chối, bắt buộc `reason`. Phiếu sang REJECTED, các bước sau bị hủy. |
| POST | /requests/:id/cancel | REQUESTER (phiếu của mình) | Hủy phiếu nháp hoặc đang chờ duyệt, nhận `{ reason }` tùy chọn (tối đa 500 ký tự); các bước còn chờ chuyển CANCELLED. Phiếu đã duyệt xong, từ chối hoặc đã hủy trả 409 `INVALID_STATE` (FR-09, TC-09). Nhật ký `REQUEST_CANCELLED` ghi trạng thái trước. |
| GET | /requests/:id/pdf | REQUESTER (phiếu của mình), APPROVER (phiếu có bước của đơn vị mình), FACILITY_STAFF, ADMIN | Phiếu đề xuất dạng PDF (FR-15, SCRUM-20): thông tin yêu cầu, thiết bị, tài liệu đính kèm và từng cấp duyệt kèm thời điểm, ghi chú; tên tệp `REQ-xxx.pdf`. Chỉ khi APPROVED, còn lại trả 409 `INVALID_STATE`. Phông Roboto để hiện đủ dấu tiếng Việt. |
| GET | /notifications | Đã đăng nhập | Thông báo của chính người gọi, mới nhất trước. Tham số `unread=true` chỉ lấy thông báo chưa đọc. Trả thêm `unread` là tổng số chưa đọc. Khi máy chủ có `SMTP_URL`, mỗi thông báo còn được gửi email tới người nhận (FR-14, xem mục 5). |
| PATCH | /notifications/:id/read | Đã đăng nhập | Đánh dấu một thông báo của mình là đã đọc. Thông báo của người khác trả 404. |
| POST | /notifications/read-all | Đã đăng nhập | Đánh dấu mọi thông báo của mình là đã đọc, trả `updated`. |
| GET | /audit-logs | ADMIN | Nhật ký thao tác, lọc theo `entityType`, `entityId`, `userId`, `action`. Phân trang bằng `page`, `pageSize`. |

## 2. Quy tắc duyệt

- Chuỗi duyệt sinh khi gửi phiếu từ các quy tắc đang bật trong bảng `approval_rule` (FR-12, SCRUM-17, xem mục 4): đơn vị của các quy tắc khớp theo thứ tự ưu tiên, mỗi đơn vị một bước, cuối cùng luôn là đơn vị quản lý phòng (Phòng Quản trị cơ sở vật chất). Tại mỗi thời điểm chỉ một bước ở trạng thái PENDING, các bước sau là WAITING.
- Chỉ APPROVER, hoặc FACILITY_STAFF (nhân viên Phòng Quản trị cơ sở vật chất duyệt bước của đơn vị mình), thuộc đơn vị của bước PENDING được quyết định; đơn vị khác trả 403 `FORBIDDEN`. Phiếu không còn PENDING hoặc đã bị xử lý bởi người khác trả 409 `INVALID_STATE`.
- BR-07 (SCRUM-31): phiếu đã tới giờ bắt đầu mà chưa duyệt xong thì không duyệt hay từ chối được nữa (409 `INVALID_STATE`) và không còn trong GET /approvals. Theo SRS, hệ thống tự hủy các phiếu này: tác vụ mỗi phút chuyển phiếu sang `CANCELLED` với `cancelReason` "Hệ thống tự hủy vì đến giờ bắt đầu sử dụng mà chưa được duyệt xong.", hủy các bước còn chờ, gửi thông báo "Yêu cầu sử dụng phòng bị hủy" cho người đăng ký và ghi nhật ký `REQUEST_AUTO_CANCELLED`. Migration `20261208000000_tu_huy_yeu_cau` đổi các phiếu `EXPIRED` cũ sang `CANCELLED` kèm lý do trên và bỏ trạng thái `EXPIRED` khỏi ràng buộc.
- Mỗi bước trong `steps` có `decisionReason` (lý do từ chối hoặc ghi chú khi đồng ý) và `decidedAt` (thời điểm quyết định, ISO 8601); bước chưa xử lý có hai giá trị null (SCRUM-32).
- Trước khi cấp cuối đồng ý, hệ thống kiểm tra lại trạng thái phòng, lịch học chính khóa và lượt đặt đã duyệt. Phòng không còn AVAILABLE trả 409 `ROOM_UNAVAILABLE`, trùng lịch trả 409 `ROOM_CONFLICT` kèm nguồn trùng, và phiếu giữ nguyên ở bước cuối.
- Ràng buộc loại trừ `room_booking_no_overlap` là chốt chặn cuối: nếu hai phiếu cùng phòng, cùng giờ được duyệt đồng thời thì đúng một phiếu thành công, phiếu còn lại trả `ROOM_CONFLICT`.
- Phiếu tranh phòng: phiếu chờ duyệt chưa giữ phòng nên nhiều phiếu có thể cùng chờ một phòng, một khung giờ. POST /requests/:id/submit và GET /requests/:id của phiếu `PENDING` trả thêm `competing` là danh sách `{ id, code, startAt, endAt }` các phiếu khác đang `PENDING` cùng phòng, giao khung giờ, gửi sớm trước. Đây là cảnh báo, không chặn gửi. Giao diện hiện cảnh báo sau khi gửi, ở chi tiết phiếu và trong khung xem của người duyệt; phiếu nào được duyệt xong bước cuối trước sẽ giữ phòng, phiếu còn lại nhận `ROOM_CONFLICT` ở bước cuối.
- Mỗi quyết định là một giao dịch gồm phiếu, bước duyệt, lượt đặt, thông báo cho người đăng ký và nhật ký.

## 3. Bảng mới

`audit_log`: `id`, `user_id` (có thể rỗng, khóa ngoại tới `user` với ON DELETE SET NULL), `action`, `entity_type`, `entity_id` (tham chiếu logic, không có khóa ngoại), `before_data`, `after_data` (JSONB), `created_at`. Chỉ mục theo (`entity_type`, `entity_id`), `created_at`, (`user_id`, `created_at`) và (`action`, `created_at`).

`notification`: `id`, `user_id`, `request_id` (có thể rỗng, ON DELETE SET NULL), `title`, `message`, `read_at`, `created_at`. Chỉ mục theo (`user_id`, `read_at`).

Các giá trị `action` đang dùng: REQUEST_CREATED, REQUEST_UPDATED, REQUEST_SUBMITTED, REQUEST_CANCELLED, REQUEST_STEP_APPROVED, REQUEST_APPROVED, REQUEST_REJECTED, REQUEST_CANCELLED_BY_SCHEDULE, REQUEST_AUTO_CANCELLED (trước đây REQUEST_EXPIRED, còn trong nhật ký cũ), REQUEST_CHECKED_IN, INCIDENT_REPORTED, REQUEST_HANDED_OVER, REQUEST_RETURNED, EQUIPMENT_CREATED, EQUIPMENT_UPDATED, APPROVAL_RULE_CREATED, APPROVAL_RULE_UPDATED, SETTING_UPDATED, MAINTENANCE_STARTED, MAINTENANCE_DONE, ROOM_CREATED, ROOM_UPDATED, SCHEDULE_IMPORT_PREVIEWED, SCHEDULE_IMPORT_COMMITTED, SCHEDULE_IMPORT_DISCARDED, CLASS_SESSION_UPDATED, CLASS_SESSION_CANCELLED.

## 4. Quy tắc duyệt (SCRUM-17, SCRUM-21)

| Phương thức | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| GET | /approval-rules | ADMIN | `{ items, uncovered }`: `items` xếp theo ưu tiên tăng dần, mỗi phần tử `{ id, code, name, priority, condition, targetOrg: { id, name }, active }`; `uncovered` là danh sách `{ from, to }` (HH:mm) các khoảng giờ kết thúc trong 07:00 đến 21:30 chưa có quy tắc khung giờ đang bật nào phủ |
| POST | /approval-rules | ADMIN | Nhận `{ code, name, priority, targetOrgId, active, condition }`, trả 201 `{ rule }` |
| PATCH | /approval-rules/:id | ADMIN | Gửi trường nào sửa trường đó, ví dụ chỉ `{ active }` để bật tắt; trả `{ rule }` |
| GET | /settings | ADMIN | `{ leadWorkdays }`: số ngày làm việc phải gửi yêu cầu trước giờ sử dụng (BR-02), mặc định 3 |
| PATCH | /settings | ADMIN | Nhận `{ leadWorkdays }` là số nguyên 0 đến 30, sai trả 400 với `field = 'leadWorkdays'`; lưu ở bảng `system_setting` (migration `20261208020000_cau_hinh_he_thong`), ghi nhật ký `SETTING_UPDATED` kèm giá trị trước và sau. Phiếu gửi sau khi lưu áp dụng giá trị mới, thông báo LEAD_TIME_VIOLATION nêu đúng số ngày |

Bảng `approval_rule` theo ERD v4.1 (migration `20261201010000_quy_tac_duyet`), `condition` lưu ở cột `condition_json` gồm `timeFrom`, `timeTo` dạng HH:mm và `minParticipants`, cần ít nhất một điều kiện. Migration và seed tạo đơn vị Trung tâm Hỗ trợ Sinh viên (BR-04) và ba quy tắc mặc định: `PDT_HANH_CHINH` 07:00 đến 18:00 Phòng Đào tạo (ưu tiên 10), `TTHTSV_BUOI_TOI` 18:00 đến 21:30 Trung tâm Hỗ trợ Sinh viên (20), `BGH_TU_200` từ 200 người Ban Giám hiệu (30).

Một quy tắc khớp khi phiếu thỏa mọi điều kiện có trong quy tắc. Khung giờ xét theo giờ kết thúc của hoạt động, nằm trong khoảng (timeFrom, timeTo]: hoạt động kết thúc đúng 18:00 thuộc giờ hành chính, hoạt động có phần sau 18:00 (ví dụ 17:00 đến 19:00) thuộc khung buổi tối nên do Trung tâm Hỗ trợ Sinh viên xác nhận thay Phòng Đào tạo. Phiếu cần Ban Giám hiệu phê duyệt phải kèm văn bản (BR-05), ngưỡng trong thông báo lấy từ quy tắc nên đổi cùng cấu hình.

Kiểm tra dữ liệu: mã gồm chữ in hoa, số, dấu gạch dưới, 2 đến 50 ký tự, không trùng (kể cả hai người thêm cùng lúc); tên tối đa 150 ký tự; ưu tiên là số nguyên 1 đến 1000 (CHECK ở cơ sở dữ liệu); đơn vị xử lý phải là đơn vị duyệt hoặc quản lý phòng đang hoạt động; giờ bắt đầu trước giờ kết thúc. Sai trả 400 kèm `details` theo từng ô. Phiếu gửi sau khi lưu áp dụng quy tắc mới, phiếu đã gửi giữ nguyên chuỗi duyệt đã sinh. Nhật ký ghi `APPROVAL_RULE_CREATED`, `APPROVAL_RULE_UPDATED` kèm giá trị trước và sau.

Cảnh báo khoảng giờ chưa phủ (FR-16): phiếu kết thúc trong khoảng không có quy tắc khung giờ nào khớp chỉ còn bước của Phòng Quản trị cơ sở vật chất, nên trang Quy tắc duyệt hiện cảnh báo theo `uncovered`, ví dụ tắt `TTHTSV_BUOI_TOI` thì báo 18:00 đến 21:30. Quy tắc có thêm điều kiện số người không tính là phủ vì không áp dụng cho mọi phiếu. Đây là cảnh báo, máy chủ vẫn cho lưu cấu hình.

Seed có thêm tài khoản người duyệt của Trung tâm Hỗ trợ Sinh viên `tthtsv@qlphong.local` (mật khẩu như các tài khoản mẫu khác) để duyệt phiếu buổi tối khi chạy thử.

## 5. Gửi email thông báo (FR-14)

Mọi thông báo trên hệ thống được gửi thêm qua email tới địa chỉ của người nhận khi máy chủ có cấu hình thư: `SMTP_URL` (ví dụ `smtps://tai-khoan:mat-khau@smtp.example.com:465`) và `MAIL_FROM` (địa chỉ người gửi, tùy chọn). Thiếu `SMTP_URL` thì chỉ thông báo trên hệ thống và máy chủ ghi một dòng log khi khởi động. Tiêu đề thư là tiêu đề thông báo, nội dung là nội dung thông báo kèm đường dẫn tới chi tiết phiếu khi có `APP_URL` (hoặc `RENDER_EXTERNAL_URL`).

Bảng `notification` có thêm cột `emailed_at` (migration `20261208010000_email_thong_bao`); các thông báo có sẵn trước khi chạy migration được đánh dấu đã xử lý để không gửi dồn thư cũ. Tác vụ mỗi phút lấy tối đa 50 thông báo chưa gửi của tài khoản đang hoạt động, gửi từng thư rồi đánh dấu `emailed_at`. Thư gửi lỗi chỉ ghi log và được thử lại ở lần quét sau, các thư khác vẫn gửi; tài khoản bị khóa không nhận email.
