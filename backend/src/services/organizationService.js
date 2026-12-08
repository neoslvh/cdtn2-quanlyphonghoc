const { ApiError } = require('../errors');
const { isUuid, validation } = require('../http');

// Tầng service: danh mục đơn vị do quản trị viên quản lý. Đơn vị đã dùng chỉ ngừng hoạt động, không xóa, để giữ lịch sử phiếu.

const TYPES = ['REQUESTER_UNIT', 'APPROVAL_UNIT', 'FACILITY_UNIT'];
const toOrg = (o) => ({ id: o.id, name: o.name, type: o.type, managesSchedule: o.managesSchedule, active: o.active, inUse: o.inUse });
const snapshot = (o) => ({ name: o.name, type: o.type, managesSchedule: o.managesSchedule, active: o.active });

function check(b) {
  const details = [];
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name) details.push({ field: 'name', message: 'Nhập tên đơn vị.' });
  else if (name.length > 150) details.push({ field: 'name', message: 'Tên đơn vị tối đa 150 ký tự.' });
  if (!TYPES.includes(b.type)) details.push({ field: 'type', message: 'Chọn loại đơn vị.' });
  if (typeof b.managesSchedule !== 'boolean') details.push({ field: 'managesSchedule', message: 'Chọn có hoặc không quản lý lịch học.' });
  if (typeof b.active !== 'boolean') details.push({ field: 'active', message: 'Chọn hoạt động hoặc ngừng hoạt động.' });
  if (details.length) throw validation(details);
  return { name, type: b.type, managesSchedule: b.managesSchedule, active: b.active };
}

function createOrganizationService({ repo }) {
  const notFound = () => new ApiError(404, 'NOT_FOUND', 'Không tìm thấy đơn vị.');
  // Đọc đơn vị trong giao dịch đã giữ khóa, để dữ liệu không cũ khi hai quản trị viên cùng sửa.
  const find = async (r, id) => (isUuid(id) && (await r.findOrganizationWithUsage(id))) || Promise.reject(notFound());
  async function uniqueName(r, name, id) {
    const same = await r.findOrganizationByNameCI(name);
    if (same && same.id !== id) throw validation([{ field: 'name', message: 'Tên đơn vị đã tồn tại.' }]);
  }

  return {
    async list() {
      return { items: (await repo.listAllOrganizations()).map(toOrg) };
    },

    /** Thêm đơn vị. Lỗi: VALIDATION_ERROR khi dữ liệu sai hoặc tên trùng. */
    async create(user, body) {
      const data = check(body || {});
      return repo.organizationTx(async (r) => {
        await uniqueName(r, data.name);
        return toOrg(await r.createOrganization(data, (x) => ({ userId: user.id, action: 'ORGANIZATION_CREATED', entityType: 'organization', entityId: x.id, after: snapshot(x) })));
      });
    },

    /**
     * Sửa đơn vị; trường không gửi giữ giá trị cũ. Đơn vị đã dùng không đổi loại. Không ngừng được đơn vị cơ sở vật chất
     * cuối cùng (bước duyệt cuối của mọi phiếu) hay đơn vị đang nhận quy tắc duyệt bật. Lỗi: NOT_FOUND, VALIDATION_ERROR.
     */
    async update(user, id, body) {
      return repo.organizationTx(async (r) => {
        const current = await find(r, id);
        const data = check({ ...snapshot(current), ...(body || {}) });
        if (data.type !== current.type && current.inUse) throw validation([{ field: 'type', message: 'Đơn vị đã có người dùng hoặc phiếu nên không đổi được loại.' }]);
        if (data.name !== current.name) await uniqueName(r, data.name, current.id);
        if (current.active && (!data.active || data.type !== current.type)) {
          if (current.type === 'FACILITY_UNIT' && (await r.countActiveOrganizations('FACILITY_UNIT')) <= 1) {
            throw validation([{ field: 'active', message: 'Cần ít nhất một đơn vị cơ sở vật chất đang hoạt động để duyệt bước cuối.' }]);
          }
          if (!data.active && (await r.countActiveRulesTargeting(current.id)) > 0) {
            throw validation([{ field: 'active', message: 'Đơn vị đang nhận quy tắc duyệt đang bật. Tắt hoặc đổi quy tắc duyệt trước.' }]);
          }
        }
        return toOrg(await r.updateOrganization(current.id, data, (x) => ({ userId: user.id, action: 'ORGANIZATION_UPDATED', entityType: 'organization', entityId: x.id, before: snapshot(current), after: snapshot(x) })));
      });
    },

    /** Xóa đơn vị chưa dùng. Lỗi: NOT_FOUND, ORGANIZATION_IN_USE (409). */
    async remove(user, id) {
      await repo.organizationTx(async (r) => {
        const current = await find(r, id);
        if (current.inUse) throw new ApiError(409, 'ORGANIZATION_IN_USE', 'Đơn vị đã có người dùng hoặc phiếu nên không xóa được. Hãy chuyển sang ngừng hoạt động.');
        await r.deleteOrganization(current.id, (x) => ({ userId: user.id, action: 'ORGANIZATION_DELETED', entityType: 'organization', entityId: x.id, before: snapshot(x) }));
      });
    },
  };
}

module.exports = { createOrganizationService };
