// Test tích hợp trên PostgreSQL thật cho phiếu bảo trì (SCRUM-25) và báo cáo thống kê (SCRUM-27). Chỉ chạy khi RUN_PG_TESTS=1.
const { PrismaClient } = require('@prisma/client');
const { createDb } = require('../../src/repositories');
const { createAvailabilityService } = require('../../src/services/availabilityService');
const { createFacilityService } = require('../../src/services/facilityService');
const { createReportService } = require('../../src/services/reportService');
const { createRequestService } = require('../../src/services/requestService');
const { fromVN } = require('../../src/timeVN');

const maybe = process.env.RUN_PG_TESTS === '1' ? describe : describe.skip;

maybe('bảo trì và báo cáo trên PostgreSQL thật', () => {
  const prisma = new PrismaClient();
  const db = createDb(prisma);
  const clock = { now: fromVN(2037, 3, 2, 8, 30) };
  const requests = createRequestService({ repo: db, availability: createAvailabilityService(db), storage: { save: async () => 'x' } });
  const facility = createFacilityService({ repo: db, storage: { save: async () => 'x', remove: async () => {} }, clock: () => clock.now });
  const reports = createReportService({ repo: db });
  const tag = `MR${Date.now().toString(36).toUpperCase()}`;
  let staff;
  let requester;
  let room;
  let eq;

  beforeAll(async () => {
    staff = await prisma.user.findUnique({ where: { email: 'csvc@qlphong.local' } });
    requester = await prisma.user.findUnique({ where: { email: 'sv01@qlphong.local' }, include: { organization: true } });
    room = await prisma.room.findUnique({ where: { code: 'C.03.02' } });
    eq = await prisma.equipment.create({ data: { assetCode: `${tag}-PJ`, name: 'Máy chiếu thử', equipmentType: 'PROJECTOR', status: 'GOOD', roomId: room.id } });
  });
  afterAll(async () => {
    const reqs = (await prisma.usageRequest.findMany({ where: { purpose: tag }, select: { id: true } })).map((r) => r.id);
    const incs = (await prisma.incidentReport.findMany({ where: { equipmentId: eq.id }, select: { id: true, ticket: { select: { id: true } } } }));
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [...reqs, eq.id, ...incs.map((i) => i.id), ...incs.filter((i) => i.ticket).map((i) => i.ticket.id)] } } });
    await prisma.roomBooking.deleteMany({ where: { requestId: { in: reqs } } });
    await prisma.usageRequest.deleteMany({ where: { id: { in: reqs } } });
    await prisma.equipment.delete({ where: { id: eq.id } });
    await prisma.$disconnect();
  });

  async function approved(d, h1, h2) {
    const r = await requests.create(requester, { organizationId: requester.organization.id, roomId: room.id, purpose: tag, startAt: fromVN(2037, 3, d, h1).toISOString(), endAt: fromVN(2037, 3, d, h2).toISOString(), participantCount: 20 });
    await prisma.usageRequest.update({ where: { id: r.id }, data: { status: 'APPROVED' } });
    await prisma.roomBooking.create({ data: { requestId: r.id, roomId: room.id, startAt: fromVN(2037, 3, d, h1), endAt: fromVN(2037, 3, d, h2), status: 'ACTIVE' } });
    // Đã bàn giao và check-in để báo hỏng được theo thứ tự sử dụng phòng.
    await prisma.usageHandover.create({ data: { requestId: r.id, handedOverBy: staff.id, handedOverAt: fromVN(2037, 3, d, h1) } });
    await prisma.checkin.create({ data: { requestId: r.id, userId: requester.id, roomId: room.id, checkedInAt: fromVN(2037, 3, d, h1), result: 'SUCCESS' } });
    return r.id;
  }

  test('SCRUM-25 hai người tạo phiếu bảo trì cùng lúc cho một báo hỏng: một thành công; hoàn tất đưa thiết bị về Tốt; CHECK chặn phiếu DONE thiếu giờ hoàn tất', async () => {
    const id = await approved(2, 8, 10);
    const inc = await facility.reportIncident(requester, { requestId: id, equipmentId: eq.id, description: 'Không lên hình' }, null);
    const res = await Promise.allSettled([facility.createTicket(staff, { incidentId: inc.id }), facility.createTicket(staff, { incidentId: inc.id })]);
    expect(res.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const t = res.find((x) => x.status === 'fulfilled').value;
    expect([(await prisma.equipment.findUnique({ where: { id: eq.id } })).status, (await prisma.incidentReport.findUnique({ where: { id: inc.id } })).status]).toEqual(['MAINTENANCE', 'IN_PROGRESS']);
    await expect(prisma.maintenanceTicket.update({ where: { id: t.id }, data: { status: 'DONE' } })).rejects.toThrow();
    await facility.updateTicket(staff, t.id, { status: 'DONE', note: 'Đã sửa' });
    expect([(await prisma.equipment.findUnique({ where: { id: eq.id } })).status, (await prisma.incidentReport.findUnique({ where: { id: inc.id } })).status]).toEqual(['GOOD', 'RESOLVED']);
    expect(await prisma.auditLog.count({ where: { entityId: t.id, action: { in: ['MAINTENANCE_STARTED', 'MAINTENANCE_DONE'] } } })).toBe(2);
  });

  test('SCRUM-27 báo cáo tuần 02/03/2037 khớp dữ liệu vừa tạo: số yêu cầu, giờ sử dụng phòng, thiết bị bị báo hỏng', async () => {
    await approved(3, 13, 16);
    const r = await reports.summary({ from: fromVN(2037, 3, 2).toISOString(), to: fromVN(2037, 3, 9).toISOString() });
    expect(r.requests.byStatus.APPROVED).toBe(2);
    expect(r.roomUsage).toEqual([{ roomCode: 'C.03.02', roomName: room.name, bookings: 2, hours: 5 }]);
    expect(r.incidents).toEqual({ reports: 1, equipmentCount: 1, equipment: [{ assetCode: `${tag}-PJ`, name: 'Máy chiếu thử', roomCode: 'C.03.02', reports: 1 }] });
    const empty = await reports.summary({ from: fromVN(2037, 4, 1).toISOString(), to: fromVN(2037, 4, 8).toISOString() });
    expect([empty.requests.total, empty.roomUsage, empty.incidents.reports]).toEqual([0, [], 0]);
  });
});
