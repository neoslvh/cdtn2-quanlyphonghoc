# API xác thực và quản lý tài khoản

Tài liệu này bổ sung cho SRS (FR-01, FR-02, US-17) và ERD v4.1, ghi lại phần đã cài đặt ở Sprint 2. Mọi đường dẫn nằm dưới `/api`. Lỗi trả về theo mẫu `{ "error": { "code", "message", "details" } }`, trong đó `details` là danh sách `{ field, message }` khi lỗi do dữ liệu nhập.

## 1. Các endpoint

| Phương thức | Đường dẫn | Quyền | Mô tả |
|---|---|---|---|
| GET | /auth/config | Công khai | Cho biết hệ thống có mở đăng ký tự do hay không (`selfRegistration`). |
| GET | /organizations | Công khai khi bật đăng ký tự do, còn lại cần đăng nhập | Danh sách đơn vị. Tham số `scope=all` trả cả đơn vị duyệt và đơn vị cơ sở vật chất, bắt buộc đăng nhập. |
| POST | /auth/register | Công khai, chỉ khi `ALLOW_SELF_REGISTRATION=true` | Tạo tài khoản REQUESTER ở trạng thái PENDING. Khi tắt trả 404. |
| POST | /auth/login | Công khai | Trả `token` (JWT 8 giờ) và `user`. |
| GET | /auth/me | Đã đăng nhập | Thông tin người dùng hiện tại. |
| POST | /auth/logout | Đã đăng nhập | Trả 204. Máy khách tự xóa token. |
| POST | /auth/change-password | Đã đăng nhập | Đổi mật khẩu, trả `user` và `token` mới. |
| GET | /users | ADMIN | Danh sách tài khoản, lọc theo `status`. |
| POST | /users | ADMIN | Cấp tài khoản, trả `user`, `temporaryPassword` (chỉ hiện một lần) và `emailSent`. Khi máy chủ có `SMTP_URL`, mật khẩu tạm được gửi ngay qua email tới người được cấp; `emailSent` cho biết thư đã gửi được hay chưa. |
| PATCH | /users/:id | ADMIN | Đổi `status`, `role`, `fullName`, hoặc đặt `resetPassword: true` để sinh mật khẩu tạm mới. Khi đặt lại mật khẩu, mật khẩu tạm mới cũng được gửi qua email và phản hồi có thêm `emailSent`. |
| GET | /admin/organizations | ADMIN | Mọi đơn vị kể cả ngừng hoạt động, mỗi đơn vị có `name`, `type`, `managesSchedule`, `active`, `inUse`. |
| POST | /organizations | ADMIN | Thêm đơn vị, gửi `name`, `type` (`REQUESTER_UNIT`, `APPROVAL_UNIT`, `FACILITY_UNIT`), `managesSchedule`, `active`. |
| PATCH | /organizations/:id | ADMIN | Sửa đơn vị, trường không gửi giữ giá trị cũ. Gửi `active: false` để ngừng hoạt động. |
| DELETE | /organizations/:id | ADMIN | Xóa đơn vị chưa dùng, trả 204. |

## 2. Quy tắc nghiệp vụ

Mật khẩu có từ 8 ký tự, tối đa 72 byte (bcrypt chỉ đọc 72 byte đầu, ký tự có dấu chiếm nhiều byte), gồm cả chữ và số. Mật khẩu tạm gồm 12 ký tự, sinh ngẫu nhiên bằng bộ sinh số mật mã.

Tài khoản do ADMIN cấp hoặc đặt lại mật khẩu có `mustChangePassword = true`. Khi đó mọi endpoint trừ `/auth/me`, `/auth/logout`, `/auth/change-password` trả 403 với mã `PASSWORD_CHANGE_REQUIRED`. Mật khẩu tạm chỉ dùng được trong 72 giờ kể từ lúc cấp hoặc đặt lại (tài khoản đang giữ mật khẩu tạm từ trước khi có quy định này được migration `20261209040000_moc_mat_khau_tam_cu` tính hạn từ lúc triển khai, và vì token cấp trước mốc `passwordChangedAt` bị từ chối nên phiên đang mở của các tài khoản này bị đăng xuất một lần khi triển khai, người dùng đăng nhập lại bằng mật khẩu tạm rồi đổi mật khẩu như bình thường; tài khoản không có mốc nào thì tính từ ngày tạo): quá hạn thì đăng nhập đúng mật khẩu tạm vẫn bị từ chối với 403 `TEMP_PASSWORD_EXPIRED`, người dùng nhờ quản trị viên đặt lại mật khẩu.

Đăng nhập sai 5 lần theo cùng một email trong 15 phút thì bị khóa tạm (429, `TOO_MANY_ATTEMPTS`). Đổi mật khẩu dùng cùng giới hạn cho việc nhập sai mật khẩu hiện tại. Bộ đếm nằm trong bộ nhớ tiến trình nên mất khi khởi động lại và không dùng chung giữa nhiều tiến trình. Hệ quả cần biết: người ngoài có thể cố ý nhập sai để khóa tạm một email.

Trạng thái tài khoản được đọc lại từ cơ sở dữ liệu ở mỗi request, nên khóa tài khoản có hiệu lực ngay. Token cấp trước lần đổi hoặc đặt lại mật khẩu gần nhất bị từ chối (so theo giây).

ADMIN không thể tự đổi vai trò hoặc tự khóa tài khoản của chính mình (409, `INVALID_STATE`).

## 3. Thay đổi so với ERD v4.1

Bảng `user` có thêm hai cột.

| Cột | Kiểu | Ý nghĩa |
|---|---|---|
| must_change_password | boolean, mặc định false | Bắt đổi mật khẩu ở lần đăng nhập kế tiếp. |
| password_changed_at | timestamptz, cho phép null | Mốc đổi mật khẩu gần nhất, dùng để thu hồi token cũ. |

Tên đơn vị không trùng nhau (không phân biệt hoa thường). Đơn vị đã có người dùng, phiếu, bước duyệt hoặc quy tắc duyệt (`inUse`) không xóa được (409, `ORGANIZATION_IN_USE`) và không đổi được loại, chỉ ngừng hoạt động để giữ lịch sử phiếu. Không ngừng được đơn vị cơ sở vật chất cuối cùng đang hoạt động, vì đây là bước duyệt cuối của mọi phiếu, cũng như đơn vị đang nhận một quy tắc duyệt đang bật. Đơn vị ngừng hoạt động không còn trong `GET /organizations`. Mỗi thay đổi ghi nhật ký với `entityType = organization`. Các thao tác ghi đơn vị chạy trong một giao dịch giữ khóa chung, nên hai quản trị viên thao tác cùng lúc không tạo được hai đơn vị trùng tên hay ngừng hết đơn vị cơ sở vật chất.

Quyền nhập và quản lý lịch học chính khóa (BR-12) dành cho ADMIN và APPROVER thuộc đơn vị đang hoạt động và bật `managesSchedule`; ngừng hoạt động đơn vị là thu hồi quyền này. Migration `20261209020000_don_vi_quan_ly_lich` và seed bật cờ này cho Phòng Đào tạo, nên đổi tên đơn vị không làm mất quyền.

## Gửi mật khẩu tạm qua email

Khi quản trị viên cấp tài khoản hoặc đặt lại mật khẩu, máy chủ gửi ngay một thư tới email của người dùng gồm email đăng nhập, mật khẩu tạm, đường dẫn trang đăng nhập (khi có `APP_URL` hoặc `RENDER_EXTERNAL_URL`) và lời nhắc đổi mật khẩu ở lần đăng nhập đầu. Thư gửi trực tiếp, không đi qua bảng thông báo, nên mật khẩu tạm không được lưu ở đâu ngoài bản băm của tài khoản. Máy chủ chưa cấu hình `SMTP_URL`, máy chủ thư báo lỗi hoặc quá 10 giây chưa gửi xong (kết nối thư tự đóng sau 5 giây không kết nối được và 8 giây không có phản hồi, nên thư không đến muộn sau khi API đã trả lời) thì tài khoản vẫn được tạo, `emailSent` là `false` và giao diện nhắc quản trị viên tự chuyển mật khẩu tạm. Sau khi đăng nhập bằng mật khẩu tạm, người dùng đổi mật khẩu theo luồng `mustChangePassword` như cũ.
