const { validation } = require('../http');

// Tầng service: báo cáo thống kê (FR-22, SCRUM-27): tần suất sử dụng phòng, yêu cầu theo trạng thái, thiết bị hỏng theo
// khoảng thời gian.

const STATUSES = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'];
const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
const parseTime = (v) => {
  const d = typeof v === 'string' && /\d{2}:\d{2}/.test(v) && /(Z|[+-]\d{2}:?\d{2})$/.test(v) ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const round1 = (n) => Math.round(n * 10) / 10;

function createReportService({ repo }) {
  return {
    /**
     * Báo cáo trong khoảng from, to (tối đa 366 ngày). Lỗi: VALIDATION_ERROR khi thiếu hoặc sai khoảng thời gian.
     * Trả { from, to, requests: { total, byStatus }, roomUsage, brokenEquipment, openIncidents, incidents }.
     */
    async summary(query) {
      const from = parseTime(query.from);
      const to = parseTime(query.to);
      const details = [];
      if (!from) details.push({ field: 'from', message: 'Thời gian bắt đầu dạng ISO 8601 có múi giờ.' });
      if (!to) details.push({ field: 'to', message: 'Thời gian kết thúc dạng ISO 8601 có múi giờ.' });
      else if (from && (to <= from || to - from > MAX_RANGE_MS)) details.push({ field: 'to', message: 'Khoảng báo cáo phải sau thời gian bắt đầu và không quá 366 ngày.' });
      if (details.length) throw validation(details);

      const d = await repo.reportData(from, to);
      const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
      for (const x of d.byStatus) byStatus[x.status] = x.count;

      // Tần suất sử dụng phòng: số lượt đang giữ phòng và tổng số giờ, phòng dùng nhiều nhất trước.
      const usage = new Map();
      for (const b of d.bookings) {
        const u = usage.get(b.room.code) || { roomCode: b.room.code, roomName: b.room.name, bookings: 0, hours: 0 };
        u.bookings += 1;
        u.hours += (b.endAt - b.startAt) / 3_600_000;
        usage.set(b.room.code, u);
      }
      const roomUsage = [...usage.values()].map((u) => ({ ...u, hours: round1(u.hours) })).sort((a, b) => b.hours - a.hours || a.roomCode.localeCompare(b.roomCode));

      // Thiết bị bị báo hỏng trong khoảng: mỗi thiết bị một dòng kèm số lần báo hỏng.
      const eq = new Map();
      for (const i of d.incidents) {
        const e = eq.get(i.equipment.id) || { assetCode: i.equipment.assetCode, name: i.equipment.name, roomCode: i.equipment.room ? i.equipment.room.code : null, reports: 0 };
        e.reports += 1;
        eq.set(i.equipment.id, e);
      }
      const equipment = [...eq.values()].sort((a, b) => b.reports - a.reports || a.assetCode.localeCompare(b.assetCode));

      return {
        from: from.toISOString(),
        to: to.toISOString(),
        requests: { total: d.byStatus.reduce((n, x) => n + x.count, 0), byStatus },
        roomUsage,
        brokenEquipment: d.unavailable,
        openIncidents: d.openIncidents,
        incidents: { reports: d.incidents.length, equipmentCount: equipment.length, equipment },
      };
    },
  };
}

module.exports = { createReportService };
