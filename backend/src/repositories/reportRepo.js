// Tầng repository: số liệu báo cáo thống kê (FR-22, SCRUM-27). Không chứa quy tắc nghiệp vụ.

function createReportRepo(prisma) {
  return {
    /**
     * Số liệu trong khoảng [from, to): yêu cầu theo trạng thái (theo giờ bắt đầu sử dụng), lượt đặt đang giữ phòng
     * kèm phòng, báo hỏng tạo trong khoảng kèm thiết bị; cùng số thiết bị đang không khả dụng và báo hỏng chưa xử lý xong.
     */
    reportData: async (from, to) => {
      const inRange = { gte: from, lt: to };
      const [byStatus, bookings, incidents, unavailable, openIncidents] = await Promise.all([
        prisma.usageRequest.groupBy({ by: ['status'], where: { startAt: inRange }, _count: { _all: true } }),
        prisma.roomBooking.findMany({ where: { status: 'ACTIVE', startAt: inRange }, select: { startAt: true, endAt: true, room: { select: { code: true, name: true } } } }),
        prisma.incidentReport.findMany({ where: { createdAt: inRange }, select: { equipment: { select: { id: true, assetCode: true, name: true, room: { select: { code: true } } } } } }),
        prisma.equipment.count({ where: { status: { not: 'GOOD' } } }),
        prisma.incidentReport.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      ]);
      return { byStatus: byStatus.map((x) => ({ status: x.status, count: x._count._all })), bookings, incidents, unavailable, openIncidents };
    },
  };
}

module.exports = { createReportRepo };
