const { ApiError, isUniqueViolation } = require('../errors');
const { isUuid, validation } = require('../http');
const { checkEquipment, checkEquipmentFilter } = require('../validators/equipment');
const { notifyUpcoming, toEquipment } = require('./facilityService');
const { reqCode } = require('./requestService');

// Tầng service: quản lý thiết bị (FR-04, SCRUM-9) và lịch đã duyệt của phòng (FR-11, SCRUM-16).

const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;
const notFound = (what) => new ApiError(404, 'NOT_FOUND', `Không tìm thấy ${what}.`);
const dupCode = () => validation([{ field: 'assetCode', message: 'Mã tài sản đã tồn tại.' }]);
const pick = (e) => ({ assetCode: e.assetCode, name: e.name, equipmentType: e.equipmentType, status: e.status, roomId: e.roomId || null });
const parseTime = (v) => {
  const d = typeof v === 'string' && /\d{2}:\d{2}/.test(v) && /(Z|[+-]\d{2}:?\d{2})$/.test(v) ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
// Tình trạng sử dụng của một lượt đặt, để lịch phòng cho thấy phòng đã bàn giao, đang dùng hay đã trả.
const usageOf = (r) => {
  if (r.handover?.returnedAt) return 'RETURNED';
  if (r.handover) return 'HANDED_OVER';
  if (r.checkin) return 'CHECKED_IN';
  return 'APPROVED';
};

const STATUS_TEXT = { BROKEN: 'bị hỏng', MAINTENANCE: 'đang bảo trì' };

function createEquipmentService({ repo, clock = () => new Date() }) {
  async function checkRoom(roomId) {
    if (roomId && !(await repo.findRoom(roomId))) throw validation([{ field: 'roomId', message: 'Phòng không tồn tại.' }]);
  }
  async function save(fn) {
    try {
      return toEquipment(await fn());
    } catch (err) {
      // Hai người cùng thêm một mã tài sản: ràng buộc unique của cơ sở dữ liệu là chốt chặn cuối.
      if (isUniqueViolation(err)) throw dupCode();
      throw err;
    }
  }

  return {
    /** Danh sách thiết bị lọc theo phòng, loại, tình trạng, mã tài sản hoặc tên. Trả { items, total }. */
    async list(query, paging) {
      checkEquipmentFilter(query);
      const q = typeof query.q === 'string' ? query.q.trim() : '';
      const { items, total } = await repo.listEquipment({ roomId: query.roomId, equipmentType: query.equipmentType, status: query.status, q, ...paging });
      return { items: items.map(toEquipment), total };
    },

    async get(id) {
      const e = isUuid(id) ? await repo.findEquipment(id) : null;
      if (!e) throw notFound('thiết bị');
      return toEquipment(e);
    },

    /** Thêm thiết bị; mã QR do cơ sở dữ liệu sinh. Lỗi: VALIDATION_ERROR khi dữ liệu sai, mã trùng, phòng không có. */
    async create(user, body) {
      const data = checkEquipment(body);
      await checkRoom(data.roomId);
      if (await repo.findEquipmentByCode(data.assetCode)) throw dupCode();
      return save(() => repo.createEquipment(data, (e) => ({ userId: user.id, action: 'EQUIPMENT_CREATED', entityType: 'equipment', entityId: e.id, after: pick(e) })));
    },

    /** Sửa thiết bị: mã, tên, loại, phòng, tình trạng. Nhật ký ghi giá trị trước và sau. Lỗi: NOT_FOUND, VALIDATION_ERROR. */
    async update(user, id, body) {
      const current = isUuid(id) ? await repo.findEquipment(id) : null;
      if (!current) throw notFound('thiết bị');
      const data = checkEquipment(body);
      await checkRoom(data.roomId);
      if (await repo.findEquipmentByCode(data.assetCode, current.id)) throw dupCode();
      const saved = await save(() => repo.updateEquipment(current.id, data, (e) => ({ userId: user.id, action: 'EQUIPMENT_UPDATED', entityType: 'equipment', entityId: e.id, before: pick(current), after: pick(e) })));
      // Thiết bị từ Tốt sang Hỏng hoặc Bảo trì thì báo các phiếu đã duyệt sắp dùng phòng (FR-20).
      if (current.status === 'GOOD' && data.status !== 'GOOD' && saved.room) {
        await notifyUpcoming(repo, { roomId: saved.room.id, now: clock(), what: `Thiết bị ${saved.assetCode} (${saved.name}) ở phòng ${saved.room.code} ${STATUS_TEXT[data.status]}.` });
      }
      return saved;
    },

    /**
     * Lịch của một phòng trong khoảng from, to (tối đa 31 ngày): lượt đặt đã duyệt kèm tình trạng sử dụng và buổi học
     * chính khóa, sắp theo giờ bắt đầu. Người đăng ký không thấy tên người đề xuất của phiếu người khác.
     * Lỗi: NOT_FOUND, VALIDATION_ERROR.
     */
    async roomSchedule(user, roomId, query) {
      const room = isUuid(roomId) ? await repo.findRoom(roomId) : null;
      if (!room) throw notFound('phòng');
      const from = parseTime(query.from);
      const to = parseTime(query.to);
      const details = [];
      if (!from) details.push({ field: 'from', message: 'Thời gian bắt đầu dạng ISO 8601 có múi giờ.' });
      if (!to) details.push({ field: 'to', message: 'Thời gian kết thúc dạng ISO 8601 có múi giờ.' });
      else if (from && (to <= from || to - from > MAX_RANGE_MS)) details.push({ field: 'to', message: 'Khoảng xem phải sau thời gian bắt đầu và không quá 31 ngày.' });
      if (details.length) throw validation(details);
      const { bookings, sessions } = await repo.roomSchedule(room.id, from, to);
      const showName = user.role !== 'REQUESTER';
      const items = [
        ...bookings.map((b) => ({
          type: 'BOOKING',
          requestId: b.request.id,
          requestCode: reqCode(b.request.requestNo),
          startAt: b.startAt.toISOString(),
          endAt: b.endAt.toISOString(),
          purpose: b.request.purpose,
          organizationName: b.request.organization.name,
          requesterName: showName ? b.request.requester.fullName : null,
          usage: usageOf(b.request),
        })),
        ...sessions.map((s) => ({ type: 'CLASS', sessionId: s.id, startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString(), courseCode: s.courseCode, courseName: s.courseName, classCode: s.classCode })),
      ].sort((a, b) => a.startAt.localeCompare(b.startAt));
      return { room: { id: room.id, code: room.code, name: room.name }, items };
    },
  };
}

module.exports = { createEquipmentService };
