# API tra cứu phòng

Tài liệu này bổ sung cho API Contract mục 1.5.2 (FR-06). Đường dẫn nằm dưới `/api`, mọi vai trò đã đăng nhập đều dùng được.

## 1. GET /rooms/available

Trả các phòng đang ở trạng thái `AVAILABLE`, xếp theo mã phòng, phân trang bằng `page` và `pageSize`. Mọi tham số đều tùy chọn và đóng vai trò bộ lọc. Khi không gửi tham số nào, API trả toàn bộ phòng đang dùng được, để giao diện hiện sẵn danh sách và người dùng thu hẹp dần.

| Tham số | Ý nghĩa |
|---|---|
| `from`, `to` | Khung giờ dạng ISO 8601 có múi giờ, phải gửi cùng nhau, cùng ngày, `to` sau `from` và không muộn hơn 21:30. Khi có khung giờ, phòng có buổi học chính khóa (BR-10) hoặc lượt đặt (BR-01) giao với khung giờ bị loại. |
| `capacity` | Số người tham dự, số nguyên dương; chỉ lấy phòng có sức chứa từ số này trở lên. |
| `q` | Từ khóa tìm trong mã hoặc tên phòng, không phân biệt hoa thường, tối đa 50 ký tự. |
| `campus`, `roomType` | Cơ sở và loại phòng. |
| `equipment` | Thiết bị tình trạng tốt cần có, dạng `MICROPHONE:2,PROJECTOR:1`. |

Tham số sai trả 400 `VALIDATION_ERROR`, `details` chỉ rõ trường sai. Gửi một trong hai `from`, `to` thì báo thiếu trường còn lại.
