// Tầng repository: danh mục thiết bị (FR-04) và lịch đã duyệt của phòng (FR-11). Không chứa quy tắc nghiệp vụ.
const { audit } = require('./common');

const eqInclude = { room: { select: { id: true, code: true } } };
const overlap = (from, to) => ({ startAt: { lt: to }, endAt: { gt: from } });

function createEquipmentRepo(prisma) {
  return {
    /** Danh sách thiết bị theo bộ lọc, sắp theo mã tài sản. Trả { items, total }. */
    listEquipment: async ({ roomId, equipmentType, status, q, page, pageSize }) => {
      const where = {
        ...(roomId ? { roomId } : {}),
        ...(equipmentType ? { equipmentType } : {}),
        ...(status ? { status } : {}),
        ...(q ? { OR: [{ assetCode: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } : {}),
      };
      const [items, total] = await Promise.all([
        prisma.equipment.findMany({ where, include: eqInclude, orderBy: { assetCode: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
        prisma.equipment.count({ where }),
      ]);
      return { items, total };
    },

    /** Thiết bị có mã tài sản trùng (không phân biệt hoa thường), trừ thiết bị đang sửa. */
    findEquipmentByCode: (assetCode, exceptId) =>
      prisma.equipment.findFirst({ where: { assetCode: { equals: assetCode, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } }),

    // log là hàm nhận thiết bị vừa lưu và trả mục nhật ký, ghi cùng giao dịch với thao tác chính.
    createEquipment: (data, log) =>
      prisma.$transaction(async (tx) => {
        const e = await tx.equipment.create({ data, include: eqInclude });
        await audit(tx, log(e));
        return e;
      }),
    updateEquipment: (id, data, log) =>
      prisma.$transaction(async (tx) => {
        const e = await tx.equipment.update({ where: { id }, data, include: eqInclude });
        await audit(tx, log(e));
        return e;
      }),

    /** Lượt đặt ACTIVE và buổi học ACTIVE của một phòng giao với khoảng thời gian, kèm thông tin phiếu và tình trạng sử dụng. */
    roomSchedule: async (roomId, from, to) => {
      const [bookings, sessions] = await Promise.all([
        prisma.roomBooking.findMany({
          where: { roomId, status: 'ACTIVE', ...overlap(from, to) },
          include: { request: { select: { id: true, requestNo: true, purpose: true, requester: { select: { fullName: true } }, organization: { select: { name: true } }, checkin: { select: { checkedInAt: true } }, handover: { select: { handedOverAt: true, returnedAt: true } } } } },
          orderBy: { startAt: 'asc' },
        }),
        prisma.classSchedule.findMany({ where: { roomId, status: 'ACTIVE', ...overlap(from, to) }, orderBy: { startAt: 'asc' } }),
      ]);
      return { bookings, sessions };
    },
  };
}

module.exports = { createEquipmentRepo };
