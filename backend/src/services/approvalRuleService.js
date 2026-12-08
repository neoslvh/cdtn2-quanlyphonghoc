const { ApiError, isUniqueViolation } = require('../errors');
const { isUuid, validation } = require('../http');
const { uncoveredWindows } = require('../approvalChain');

// Tầng service: cấu hình quy tắc duyệt (FR-16, SCRUM-21). Phiếu gửi sau khi lưu dùng quy tắc mới; phiếu đã gửi giữ
// nguyên chuỗi duyệt đã sinh. Mọi thay đổi ghi nhật ký.

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODE = /^[A-Z0-9_]{2,50}$/;
const toRule = (r) => ({ id: r.id, code: r.code, name: r.name, priority: r.priority, condition: r.condition, targetOrg: { id: r.targetOrg.id, name: r.targetOrg.name }, active: r.active });
const snapshot = (r) => ({ code: r.code, name: r.name, priority: r.priority, condition: r.condition, targetOrgId: r.targetOrg.id, active: r.active });
// BR-02: mặc định 3 ngày làm việc; quản trị viên đổi trong khoảng 0 đến 30.
const DEFAULT_LEAD_WORKDAYS = 3;
const MAX_LEAD_WORKDAYS = 30;

/** Số ngày làm việc phải gửi yêu cầu trước, đọc từ cấu hình hệ thống; chưa cấu hình thì dùng mặc định. */
async function leadWorkdays(repo) {
  const v = await repo.getSetting('lead_workdays');
  return Number.isInteger(v) ? v : DEFAULT_LEAD_WORKDAYS;
}
const dupCode = () => validation([{ field: 'code', message: 'Mã quy tắc đã tồn tại.' }]);

// Kiểm tra toàn bộ nội dung quy tắc. Trả dữ liệu đã chuẩn hóa để lưu.
function checkRule(b) {
  const details = [];
  const code = typeof b.code === 'string' ? b.code.trim() : '';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!CODE.test(code)) details.push({ field: 'code', message: 'Mã quy tắc gồm chữ in hoa, số và dấu gạch dưới, 2 đến 50 ký tự.' });
  if (!name) details.push({ field: 'name', message: 'Nhập tên quy tắc.' });
  else if (name.length > 150) details.push({ field: 'name', message: 'Tên quy tắc tối đa 150 ký tự.' });
  if (!Number.isInteger(b.priority) || b.priority < 1 || b.priority > 1000) details.push({ field: 'priority', message: 'Thứ tự ưu tiên là số nguyên từ 1 đến 1000.' });
  if (!isUuid(b.targetOrgId)) details.push({ field: 'targetOrgId', message: 'Chọn đơn vị xử lý.' });
  if (typeof b.active !== 'boolean') details.push({ field: 'active', message: 'Chọn bật hoặc tắt.' });
  const c = b.condition && typeof b.condition === 'object' ? b.condition : {};
  const condition = {};
  if (c.timeFrom || c.timeTo) {
    if ((c.timeFrom && !HHMM.test(c.timeFrom)) || (c.timeTo && !HHMM.test(c.timeTo))) details.push({ field: 'condition', message: 'Giờ theo dạng HH:mm.' });
    else if (c.timeFrom && c.timeTo && c.timeFrom >= c.timeTo) details.push({ field: 'condition', message: 'Giờ bắt đầu phải trước giờ kết thúc.' });
    if (c.timeFrom) condition.timeFrom = c.timeFrom;
    if (c.timeTo) condition.timeTo = c.timeTo;
  }
  if (c.minParticipants !== undefined && c.minParticipants !== null) {
    if (!Number.isInteger(c.minParticipants) || c.minParticipants < 1) details.push({ field: 'condition', message: 'Số người tối thiểu là số nguyên dương.' });
    else condition.minParticipants = c.minParticipants;
  }
  if (!c.timeFrom && !c.timeTo && !c.minParticipants) details.push({ field: 'condition', message: 'Nhập ít nhất một điều kiện: khung giờ hoặc số người tối thiểu.' });
  if (details.length) throw validation(details);
  return { code, name, priority: b.priority, targetOrgId: b.targetOrgId, active: b.active, condition };
}

function createApprovalRuleService({ repo }) {
  // Đơn vị xử lý phải đang hoạt động và là đơn vị duyệt hoặc quản lý phòng, không phải đơn vị đăng ký.
  async function checkOrg(id) {
    const org = await repo.findOrganization(id);
    if (!org || !org.active || org.type === 'REQUESTER_UNIT') throw validation([{ field: 'targetOrgId', message: 'Đơn vị xử lý phải là đơn vị duyệt đang hoạt động.' }]);
  }
  async function save(fn) {
    try {
      return toRule(await fn());
    } catch (err) {
      if (isUniqueViolation(err)) throw dupCode();
      throw err;
    }
  }

  return {
    /** Cấu hình hệ thống mà quản trị viên đổi được: leadWorkdays (BR-02). */
    async getSettings() {
      return { leadWorkdays: await leadWorkdays(repo) };
    },

    /** Đổi số ngày làm việc phải gửi trước (BR-02), ghi nhật ký giá trị trước và sau. Lỗi: VALIDATION_ERROR. */
    async updateSettings(user, body) {
      const v = (body || {}).leadWorkdays;
      if (!Number.isInteger(v) || v < 0 || v > MAX_LEAD_WORKDAYS) {
        throw validation([{ field: 'leadWorkdays', message: `Số ngày làm việc là số nguyên từ 0 đến ${MAX_LEAD_WORKDAYS}.` }]);
      }
      const before = await leadWorkdays(repo);
      await repo.setSetting('lead_workdays', v, (row) => ({ userId: user.id, action: 'SETTING_UPDATED', entityType: 'system_setting', entityId: row.id, before: { leadWorkdays: before }, after: { leadWorkdays: v } }));
      return { leadWorkdays: v };
    },

    /** Quy tắc theo ưu tiên, kèm các khung giờ từ 07:00 đến 21:30 chưa có quy tắc khung giờ nào phủ. */
    async list() {
      const rules = await repo.listApprovalRules();
      return { items: rules.map(toRule), uncovered: uncoveredWindows(rules) };
    },

    /** Thêm quy tắc. Lỗi: VALIDATION_ERROR khi dữ liệu sai, mã trùng, đơn vị không hợp lệ. */
    async create(user, body) {
      const data = checkRule(body || {});
      await checkOrg(data.targetOrgId);
      if (await repo.findApprovalRuleByCode(data.code)) throw dupCode();
      return save(() => repo.createApprovalRule(data, (r) => ({ userId: user.id, action: 'APPROVAL_RULE_CREATED', entityType: 'approval_rule', entityId: r.id, after: snapshot(r) })));
    },

    /**
     * Sửa quy tắc. Chỉ gửi { active } là bật hoặc tắt; gửi đủ các trường là sửa toàn bộ. Trường không gửi giữ giá trị cũ.
     * Lỗi: NOT_FOUND, VALIDATION_ERROR.
     */
    async update(user, id, body) {
      const current = isUuid(id) ? await repo.findApprovalRule(id) : null;
      if (!current) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy quy tắc.');
      const b = body || {};
      const data = checkRule({ ...snapshot(current), ...b, condition: b.condition !== undefined ? b.condition : current.condition });
      if (data.targetOrgId !== current.targetOrg.id) await checkOrg(data.targetOrgId);
      if (data.code !== current.code && (await repo.findApprovalRuleByCode(data.code))) throw dupCode();
      return save(() => repo.updateApprovalRule(current.id, data, (r) => ({ userId: user.id, action: 'APPROVAL_RULE_UPDATED', entityType: 'approval_rule', entityId: r.id, before: snapshot(current), after: snapshot(r) })));
    },
  };
}

module.exports = { createApprovalRuleService, checkRule, leadWorkdays };
