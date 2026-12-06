// Tầng repository: mã QR của phòng và thiết bị, check-in, báo hỏng (FR-05, FR-18, FR-19). Không chứa quy tắc nghiệp vụ.
const { Prisma } = require('@prisma/client');
const { isUniqueViolation } = require('../errors');
const { audit, missing } = require('./common');

const eqInclude = { room: { select: { id: true, code: true } } };
const roomSelect = { id: true, code: true, name: true, roomType: true, capacity: true, status: true, qrToken: true };
const incidentInclude = {
  request: { select: { id: true, requestNo: true, room: { select: { code: true } } } },
  equipment: { select: { id: true, assetCode: true, name: true } },
  reporter: { select: { fullName: true } },
  ticket: { select: { id: true, status: true, note: true } },
};
const ticketSelect = { id: true, incidentId: true, equipmentId: true, status: true, startedAt: true, completedAt: true, note: true };

function createFacilityRepo(prisma) {
  return {
    findRoomQr: (id) => prisma.room.findUnique({ where: { id }, select: roomSelect }).catch(missing),
    findEquipment: (id) => prisma.equipment.findUnique({ where: { id }, include: eqInclude }).catch(missing),

    /** Tài nguyên ứng với token QR: { type: 'ROOM', room } hoặc { type: 'EQUIPMENT', equipment }, không có thì null. */
    findQrTarget: async (token) => {
      const room = await prisma.room.findUnique({ where: { qrToken: token }, select: roomSelect });
      if (room) return { type: 'ROOM', room };
      const equipment = await prisma.equipment.findUnique({ where: { qrToken: token }, include: eqInclude });
      return equipment ? { type: 'EQUIPMENT', equipment } : null;
    },

    listRoomEquipment: (roomId) => prisma.equipment.findMany({ where: { roomId }, include: eqInclude, orderBy: { assetCode: 'asc' } }),

    /** Ghi check-in kèm nhật ký trong một giao dịch. Trả false nếu yêu cầu đã check-in (ràng buộc unique request_id). */
    createCheckin: ({ requestId, userId, roomId, now }) =>
      prisma
        .$transaction(async (tx) => {
          await tx.checkin.create({ data: { requestId, userId, roomId, checkedInAt: now, result: 'SUCCESS' } });
          await audit(tx, { userId, action: 'REQUEST_CHECKED_IN', entityType: 'usage_request', entityId: requestId, after: { roomId, checkedInAt: now.toISOString() } });
          return true;
        })
        .catch((err) => {
          if (isUniqueViolation(err)) return false;
          throw err;
        }),

    /**
     * Tạo báo hỏng, chuyển thiết bị từ GOOD sang BROKEN và ghi nhật ký trong một giao dịch. Cập nhật có điều kiện
     * status GOOD nên hai báo hỏng cùng lúc chỉ một thành công; trả null nếu thiết bị không còn GOOD.
     */
    createIncident: ({ requestId, equipmentId, reportedBy, description, imagePath, imageName, now }) =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.equipment.updateMany({ where: { id: equipmentId, status: 'GOOD' }, data: { status: 'BROKEN' } });
        if (!count) return null;
        const i = await tx.incidentReport.create({ data: { requestId, equipmentId, reportedBy, description, imagePath, imageName, status: 'OPEN', ...(now ? { createdAt: now } : {}) }, include: incidentInclude });
        await audit(tx, { userId: reportedBy, action: 'INCIDENT_REPORTED', entityType: 'incident_report', entityId: i.id, before: { equipmentStatus: 'GOOD' }, after: { equipmentId, equipmentStatus: 'BROKEN', requestId } });
        return i;
      }),

    /** Lập biên bản bàn giao kèm nhật ký. Trả false nếu yêu cầu đã có biên bản (ràng buộc unique request_id). */
    createHandover: ({ requestId, userId, now, note, items }) =>
      prisma
        .$transaction(async (tx) => {
          await tx.usageHandover.create({ data: { requestId, handedOverBy: userId, handedOverAt: now, conditionNote: note, handoverItems: items } });
          await audit(tx, { userId, action: 'REQUEST_HANDED_OVER', entityType: 'usage_request', entityId: requestId, after: { handedOverAt: now.toISOString(), conditionNote: note, items } });
          return true;
        })
        .catch((err) => {
          if (isUniqueViolation(err)) return false;
          throw err;
        }),

    /** Ghi nhận trả có điều kiện chưa nhận trả, kèm nhật ký. Trả false nếu đã nhận trả trước đó. */
    returnHandover: ({ requestId, userId, now, note, items }) =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.usageHandover.updateMany({ where: { requestId, returnedAt: null }, data: { returnedBy: userId, returnedAt: now, returnNote: note, returnItems: items } });
        if (!count) return false;
        await audit(tx, { userId, action: 'REQUEST_RETURNED', entityType: 'usage_request', entityId: requestId, after: { returnedAt: now.toISOString(), returnNote: note, items } });
        return true;
      }),

    /**
     * Phòng đã bàn giao, quá giờ kết thúc (end_at <= cutoff) mà chưa nhận trả và chưa nhắc: đánh dấu đã nhắc và gửi thông báo
     * cho mọi nhân viên cơ sở vật chất đang hoạt động, trong một giao dịch. UPDATE ... RETURNING có điều kiện chưa nhắc nên
     * mỗi biên bản chỉ được nhắc một lần. Trả danh sách phiếu vừa nhắc.
     */
    notifyOverdueReturns: ({ now, cutoff, title, message }) =>
      prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw(Prisma.sql`
          UPDATE usage_handover h SET overdue_notified_at = ${now} FROM usage_request u, room rm
          WHERE u.id = h.request_id AND rm.id = u.room_id AND h.returned_at IS NULL AND h.overdue_notified_at IS NULL AND u.end_at <= ${cutoff}
          RETURNING u.id, u.request_no AS "requestNo", u.end_at AS "endAt", rm.code AS "roomCode"`);
        if (!rows.length) return [];
        const staff = await tx.user.findMany({ where: { role: 'FACILITY_STAFF', status: 'ACTIVE' }, select: { id: true } });
        if (staff.length) await tx.notification.createMany({ data: rows.flatMap((r) => staff.map((s) => ({ userId: s.id, requestId: r.id, title, message: message(r) }))) });
        return rows;
      }),

    findIncident: (id) => prisma.incidentReport.findUnique({ where: { id }, include: incidentInclude }).catch(missing),
    findTicket: (id) => prisma.maintenanceTicket.findUnique({ where: { id }, select: ticketSelect }).catch(missing),

    /**
     * Tạo phiếu bảo trì từ báo hỏng OPEN trong một giao dịch: báo hỏng sang IN_PROGRESS, thiết bị sang MAINTENANCE, ghi nhật ký.
     * Trả null nếu báo hỏng không còn OPEN hoặc đã có phiếu (hai người bấm cùng lúc).
     */
    createTicket: ({ incidentId, equipmentId, userId, note, now }) =>
      prisma
        .$transaction(async (tx) => {
          const { count } = await tx.incidentReport.updateMany({ where: { id: incidentId, status: 'OPEN' }, data: { status: 'IN_PROGRESS' } });
          if (!count) return null;
          const t = await tx.maintenanceTicket.create({ data: { incidentId, equipmentId, createdBy: userId, status: 'IN_PROGRESS', startedAt: now, note }, select: ticketSelect });
          await tx.equipment.update({ where: { id: equipmentId }, data: { status: 'MAINTENANCE' } });
          await audit(tx, { userId, action: 'MAINTENANCE_STARTED', entityType: 'maintenance_ticket', entityId: t.id, after: { incidentId, equipmentId, note } });
          return t;
        })
        .catch((err) => {
          if (isUniqueViolation(err)) return null;
          throw err;
        }),

    /** Ghi chú phiếu đang bảo trì. Trả null nếu phiếu đã hoàn tất. */
    updateTicketNote: async ({ id, note }) => {
      const { count } = await prisma.maintenanceTicket.updateMany({ where: { id, status: 'IN_PROGRESS' }, data: { note } });
      return count ? prisma.maintenanceTicket.findUnique({ where: { id }, select: ticketSelect }) : null;
    },

    /**
     * Hoàn tất bảo trì trong một giao dịch: phiếu sang DONE, báo hỏng sang RESOLVED, thiết bị trở lại GOOD, ghi nhật ký.
     * Trả null nếu phiếu đã hoàn tất trước đó.
     */
    completeTicket: ({ id, userId, note, now }) =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.maintenanceTicket.updateMany({ where: { id, status: 'IN_PROGRESS' }, data: { status: 'DONE', completedAt: now, ...(note !== undefined ? { note } : {}) } });
        if (!count) return null;
        const t = await tx.maintenanceTicket.findUnique({ where: { id }, select: ticketSelect });
        await tx.incidentReport.update({ where: { id: t.incidentId }, data: { status: 'RESOLVED' } });
        await tx.equipment.update({ where: { id: t.equipmentId }, data: { status: 'GOOD' } });
        await audit(tx, { userId, action: 'MAINTENANCE_DONE', entityType: 'maintenance_ticket', entityId: id, after: { completedAt: now.toISOString(), note: t.note, equipmentStatus: 'GOOD' } });
        return t;
      }),

    /** Báo hỏng mới nhất trước, lọc theo trạng thái. Trả { items, total }. */
    listIncidents: async ({ status, page, pageSize }) => {
      const where = status ? { status } : {};
      const [items, total] = await Promise.all([
        prisma.incidentReport.findMany({ where, include: incidentInclude, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
        prisma.incidentReport.count({ where }),
      ]);
      return { items, total };
    },
  };
}

module.exports = { createFacilityRepo };
