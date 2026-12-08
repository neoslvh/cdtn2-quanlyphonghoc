export const ROOM_TYPE = { CLASSROOM: 'Phòng học', LAB: 'Phòng máy', HALL: 'Hội trường' };
export const EQUIPMENT = { MICROPHONE: 'Micro', PROJECTOR: 'Máy chiếu', AUDIO: 'Âm thanh', AIR_CONDITIONER: 'Máy lạnh', OTHER: 'Khác' };
export const ROOM_STATUS = { AVAILABLE: ['green', 'Sẵn sàng'], UNAVAILABLE: ['default', 'Ngừng sử dụng'], MAINTENANCE: ['orange', 'Bảo trì'] };
export const CAMPUSES = ['Cơ sở 1', 'Cơ sở 2', 'Cơ sở 3'];
export const REQUEST_STATUS = {
  DRAFT: ['default', 'Nháp'],
  PENDING: ['gold', 'Đang duyệt'],
  APPROVED: ['green', 'Đã duyệt'],
  REJECTED: ['red', 'Từ chối'],
  CANCELLED: ['default', 'Đã hủy'],
};
export const SESSION_STATUS = {
  ACTIVE: ['green', 'Đang hiệu lực'],
  PENDING: ['gold', 'Chờ xác nhận'],
  CANCELLED: ['default', 'Đã hủy'],
};
export const STEP_STATUS = { PENDING: ['gold', 'Đang chờ'], WAITING: ['default', 'Chưa tới lượt'], APPROVED: ['green', 'Đã duyệt'], REJECTED: ['red', 'Từ chối'], CANCELLED: ['default', 'Đã hủy'] };
// Tên hiển thị của hành động và đối tượng trong nhật ký thao tác (FR-21).
export const AUDIT_ACTION = {
  REQUEST_CREATED: 'Tạo yêu cầu',
  REQUEST_UPDATED: 'Sửa yêu cầu',
  REQUEST_SUBMITTED: 'Gửi yêu cầu',
  REQUEST_CANCELLED: 'Hủy yêu cầu',
  REQUEST_STEP_APPROVED: 'Đồng ý một bước duyệt',
  REQUEST_APPROVED: 'Duyệt xong yêu cầu',
  REQUEST_REJECTED: 'Từ chối yêu cầu',
  REQUEST_CANCELLED_BY_SCHEDULE: 'Hủy yêu cầu do trùng lịch học chính khóa',
  REQUEST_EXPIRED: 'Yêu cầu hết hạn do chưa duyệt kịp (dữ liệu cũ)',
  REQUEST_AUTO_CANCELLED: 'Hệ thống tự hủy yêu cầu quá giờ chưa duyệt xong',
  REQUEST_CHECKED_IN: 'Check-in tại phòng',
  INCIDENT_REPORTED: 'Báo hỏng thiết bị',
  REQUEST_HANDED_OVER: 'Bàn giao phòng',
  REQUEST_RETURNED: 'Nhận trả phòng',
  EQUIPMENT_CREATED: 'Thêm thiết bị',
  EQUIPMENT_UPDATED: 'Sửa thiết bị',
  APPROVAL_RULE_CREATED: 'Thêm quy tắc duyệt',
  APPROVAL_RULE_UPDATED: 'Sửa quy tắc duyệt',
  ORGANIZATION_CREATED: 'Thêm đơn vị',
  ORGANIZATION_UPDATED: 'Sửa đơn vị',
  ORGANIZATION_DELETED: 'Xóa đơn vị',
  ROOM_CREATED: 'Thêm phòng',
  ROOM_UPDATED: 'Sửa phòng',
  SCHEDULE_IMPORT_PREVIEWED: 'Xem trước thời khóa biểu nhập',
  SCHEDULE_IMPORT_COMMITTED: 'Xác nhận nhập thời khóa biểu',
  SCHEDULE_IMPORT_DISCARDED: 'Hủy bản xem trước thời khóa biểu',
  CLASS_SESSION_UPDATED: 'Sửa buổi học',
  CLASS_SESSION_CANCELLED: 'Hủy buổi học',
};
export const AUDIT_ENTITY = { usage_request: 'Yêu cầu', room: 'Phòng', import_batch: 'Lần nhập thời khóa biểu', class_schedule: 'Buổi học', incident_report: 'Báo hỏng', equipment: 'Thiết bị', approval_rule: 'Quy tắc duyệt', organization: 'Đơn vị' };
// Cột của tệp thời khóa biểu mẫu, đúng thứ tự trong API Contract mục 1.5.5.
export const SCHEDULE_COLUMNS = ['Học kỳ', 'Mã môn', 'Tên môn', 'Lớp', 'Thứ', 'Tiết bắt đầu', 'Số tiết', 'Mã phòng', 'Từ ngày', 'Đến ngày'];
// Nhân viên cơ sở vật chất và quản trị viên quản lý phòng, thiết bị (API Contract mục 1.3).
// Người duyệt bước của đơn vị mình: APPROVER, và nhân viên cơ sở vật chất cho bước của Phòng Quản trị cơ sở vật chất.
export const canApprove = (u) => ['APPROVER', 'FACILITY_STAFF'].includes(u.role);
export const canManageRooms = (u) => ['FACILITY_STAFF', 'ADMIN'].includes(u.role);
// Quản trị viên và người duyệt thuộc đơn vị bật "Quản lý lịch học" (mặc định Phòng Đào tạo) được nhập lịch học chính khóa (BR-12). Đây chỉ để ẩn menu, quyền thật do máy chủ kiểm tra.
export const canManageSchedule = (u) => u.role === 'ADMIN' || (u.role === 'APPROVER' && Boolean(u.organization?.managesSchedule));
// Thiết bị (FR-04): loại thiết bị là tài sản gắn với phòng, khớp EQUIPMENT_TYPES của backend.
export const EQUIPMENT_TYPE = { PROJECTOR: 'Máy chiếu', MICROPHONE: 'Micro', AUDIO: 'Âm thanh', AIR_CONDITIONER: 'Máy lạnh' };
export const EQUIPMENT_STATUS = { GOOD: ['green', 'Tốt'], BROKEN: ['red', 'Hỏng'], MAINTENANCE: ['orange', 'Đang bảo trì'] };
export const INCIDENT_STATUS = { OPEN: ['red', 'Mới báo'], IN_PROGRESS: ['orange', 'Đang bảo trì'], RESOLVED: ['green', 'Đã xử lý'] };
// Bàn giao, báo hỏng, bảo trì: nhân viên cơ sở vật chất thao tác, quản trị viên chỉ xem (API Contract bảng 1.2).
export const canViewFacility = (u) => ['FACILITY_STAFF', 'ADMIN'].includes(u.role);
