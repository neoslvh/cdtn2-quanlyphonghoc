// Test tích hợp trên PostgreSQL thật cho bàn giao và nhận trả (SCRUM-22). Chỉ chạy khi RUN_PG_TESTS=1.
const { PrismaClient } = require('@prisma/client');
const { createDb } = require('../../src/repositories');
const { createAvailabilityService } = require('../../src/services/availabilityService');
const { createFacilityService, notifyUpcoming } = require('../../src/services/facilityService');
const { createRequestService } = require('../../src/services/requestService');
const { fromVN } = require('../../src/timeVN');

const maybe = process.env.RUN_PG_TESTS === '1' ? describe : describe.skip;

maybe('bàn giao và nhận trả trên PostgreSQL thật', () => {
  const prisma = new PrismaClient();
  const db = createDb(prisma);
  const clock = { now: fromVN(2034, 3, 1, 7, 30) };
  const requests = createRequestService({ repo: db, availability: createAvailabilityService(db), storage: { save: async () => 'x' } });
  const facility = createFacilityService({ repo: db, storage: {}, clock: () => clock.now });
  const tag = `HV-${Date.now().toString(36).toUpperCase()}`;
  let requester;
  let staff;
  let room;

  beforeAll(async () => {
    requester = await prisma.user.findUnique({ where: { email: 'sv01@qlphong.local' }, include: { organization: true } });
    staff = await prisma.user.findUnique({ where: { email: 'csvc@qlphong.local' } });
    // Phòng riêng của test này: các test khác báo hỏng thiết bị ở D.02.01 chạy song song làm đổi tình trạng thiết bị.
    room = await prisma.room.findUnique({ where: { code: 'A.10.02' } });
  });
  afterAll(async () => {
    const ids = (await prisma.usageRequest.findMany({ where: { purpose: tag }, select: { id: true } })).map((r) => r.id);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.notification.deleteMany({ where: { requestId: { in: ids } } });
    await prisma.usageRequest.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  async function approved() {
    const r = await requests.create(requester, { organizationId: requester.organization.id, roomId: room.id, purpose: tag, startAt: fromVN(2034, 3, 1, 8).toISOString(), endAt: fromVN(2034, 3, 1, 10).toISOString(), participantCount: 20 });
    await prisma.usageRequest.update({ where: { id: r.id }, data: { status: 'APPROVED' } });
    return r.id;
  }

  test('hai lần bàn giao cùng lúc chỉ một thành công; biên bản lưu đủ danh sách thiết bị của phòng', async () => {
    const id = await approved();
    const res = await Promise.allSettled([facility.handover(staff, id, { conditionNote: 'Lần A' }), facility.handover(staff, id, { conditionNote: 'Lần B' })]);
    expect(res.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(res.find((x) => x.status === 'rejected').reason.code).toBe('INVALID_STATE');
    const row = await prisma.usageHandover.findUnique({ where: { requestId: id } });
    const equipment = await prisma.equipment.findMany({ where: { roomId: room.id }, orderBy: { assetCode: 'asc' } });
    expect(row).toMatchObject({ handedOverBy: staff.id, returnedAt: null, returnedBy: null });
    expect(row.handoverItems).toEqual(equipment.map((e) => ({ assetCode: e.assetCode, name: e.name, equipmentType: e.equipmentType, status: e.status })));
    expect(await prisma.auditLog.count({ where: { entityId: id, action: 'REQUEST_HANDED_OVER' } })).toBe(1);
  });

  test('hai lần nhận trả cùng lúc chỉ một thành công; chi tiết phiếu có biên bản đầy đủ', async () => {
    const id = await approved();
    await facility.handover(staff, id, {});
    clock.now = fromVN(2034, 3, 1, 10, 5);
    const res = await Promise.allSettled([facility.returnRoom(staff, id, { conditionNote: 'Ổn' }), facility.returnRoom(staff, id, { conditionNote: 'Ổn' })]);
    expect(res.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const detail = await requests.get(requester, id);
    expect(detail.handover).toMatchObject({ handedOverBy: staff.fullName, returnedBy: staff.fullName, returnNote: 'Ổn', returnedAt: fromVN(2034, 3, 1, 10, 5).toISOString() });
    expect(detail.handover.returnItems.length).toBe(detail.handover.items.length);
    clock.now = fromVN(2034, 3, 1, 7, 30);
  });

  test('CHECK của bảng: thời điểm nhận trả và người nhận trả đi cùng nhau, không trước giờ bàn giao', async () => {
    const id = await approved();
    await facility.handover(staff, id, {});
    await expect(prisma.usageHandover.update({ where: { requestId: id }, data: { returnedAt: new Date() } })).rejects.toThrow();
    await expect(prisma.usageHandover.update({ where: { requestId: id }, data: { returnedAt: fromVN(2034, 3, 1, 7), returnedBy: staff.id } })).rejects.toThrow();
  });

  test('quá giờ kết thúc 15 phút chưa nhận trả: nhắc mọi nhân viên cơ sở vật chất đang hoạt động đúng một lần, kể cả gọi đồng thời', async () => {
    const id = await approved();
    clock.now = fromVN(2034, 3, 1, 7, 30);
    await facility.handover(staff, id, {});
    clock.now = fromVN(2034, 3, 1, 10, 10);
    await facility.notifyOverdueReturns();
    expect((await prisma.usageHandover.findUnique({ where: { requestId: id } })).overdueNotifiedAt).toBeNull();
    clock.now = fromVN(2034, 3, 1, 10, 16);
    await Promise.all([facility.notifyOverdueReturns(), facility.notifyOverdueReturns()]);
    expect((await prisma.usageHandover.findUnique({ where: { requestId: id } })).overdueNotifiedAt).toEqual(clock.now);
    const staffCount = await prisma.user.count({ where: { role: 'FACILITY_STAFF', status: 'ACTIVE' } });
    const sent = await prisma.notification.findMany({ where: { requestId: id, title: 'Phòng chưa được nhận trả' } });
    expect(sent).toHaveLength(staffCount);
    expect(sent.some((n) => n.userId === staff.id)).toBe(true);
    await facility.notifyOverdueReturns();
    expect(await prisma.notification.count({ where: { requestId: id, title: 'Phòng chưa được nhận trả' } })).toBe(staffCount);
  });

  test('phiếu chờ duyệt cùng phòng giao giờ hiện trong competing; báo phiếu đã duyệt sắp dùng khi phòng đổi tình trạng', async () => {
    const mk = async (h1, h2, status) => {
      const r = await requests.create(requester, { organizationId: requester.organization.id, roomId: room.id, purpose: tag, startAt: fromVN(2034, 4, 3, h1).toISOString(), endAt: fromVN(2034, 4, 3, h2).toISOString(), participantCount: 20 });
      await prisma.usageRequest.update({ where: { id: r.id }, data: { status, submittedAt: new Date() } });
      return r.id;
    };
    const a = await mk(8, 10, 'PENDING');
    const b = await mk(9, 11, 'PENDING');
    await mk(10, 12, 'APPROVED');
    expect((await requests.get(requester, a)).competing.map((c) => c.id)).toEqual([b]);
    const upcoming = await prisma.usageRequest.findMany({ where: { roomId: room.id, status: 'APPROVED', startAt: { gt: fromVN(2034, 4, 1, 0) } }, select: { id: true } });
    const since = new Date();
    const n = await notifyUpcoming(db, { roomId: room.id, now: fromVN(2034, 4, 1, 0), what: 'Phòng A.10.02 chuyển sang bảo trì.' });
    expect(n).toBe(upcoming.length);
    const mine = await prisma.notification.findMany({ where: { requestId: { in: upcoming.map((x) => x.id) }, title: 'Phòng sắp sử dụng có thay đổi', message: { startsWith: 'Phòng A.10.02 chuyển sang bảo trì.' }, createdAt: { gte: since } } });
    expect(mine).toHaveLength(upcoming.length);
    expect(mine.every((m) => /^Phòng A\.10\.02 chuyển sang bảo trì\. Yêu cầu REQ-\d{3,} lúc .+ có thể bị ảnh hưởng/.test(m.message))).toBe(true);
  });

  test('phiếu đã bàn giao thì lệnh hủy ở cơ sở dữ liệu không có tác dụng, kể cả khi bỏ qua kiểm tra ở service', async () => {
    const id = await approved();
    clock.now = fromVN(2034, 3, 1, 7, 30);
    await facility.handover(staff, id, {});
    expect(await db.cancelRequest(id, 'Thử', fromVN(2034, 3, 1, 7, 40))).toBeNull();
    expect((await prisma.usageRequest.findUnique({ where: { id } })).status).toBe('APPROVED');
    await expect(requests.cancel(requester, id, 'Đổi ý')).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});
