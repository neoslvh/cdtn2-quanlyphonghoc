// Đọc cấu hình hệ thống (bảng system_setting) cho các service dùng chung, chưa cấu hình thì dùng giá trị mặc định.

// BR-02: mặc định 3 ngày làm việc; quản trị viên đổi trong khoảng 0 đến 30.
const DEFAULT_LEAD_WORKDAYS = 3;
const MAX_LEAD_WORKDAYS = 30;

/** Số ngày làm việc phải gửi yêu cầu trước giờ sử dụng. */
async function leadWorkdays(repo) {
  const v = await repo.getSetting('lead_workdays');
  return Number.isInteger(v) ? v : DEFAULT_LEAD_WORKDAYS;
}

module.exports = { leadWorkdays, MAX_LEAD_WORKDAYS };
