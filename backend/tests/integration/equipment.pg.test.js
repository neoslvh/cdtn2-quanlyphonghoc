// Test tích hợp trên PostgreSQL thật cho quản lý thiết bị (SCRUM-9) và lịch phòng (SCRUM-16). Chỉ chạy khi RUN_PG_TESTS=1.
const { PrismaClient } = require('@prisma/client');
const { createDb } = require('../../src/repositories');
const { createAvailabilityService } = require('../../src/services/availabilityService');
const { createEquipmentService } = require('../../src/services/equipmentService');
const { createRequestService } = require('../../src/services/requestService');
const { createRoomService } = require('../../src/services/roomService');
const { fromVN } = require('../../src/timeVN');

const maybe = process.env.RUN_PG_TESTS === '1' ? describe : describe.skip;

maybe('thiết bị và lịch phòng trên PostgreSQL thật', () => {
  const prisma = new PrismaClient();
  const db = createDb(prisma);
  const equipment = createEquipmentService({ repo: db });
  const requests = createRequestService({ repo: db, availability: createAvailabilityService(db), storage: { save: async () => 'x' } });
  const tag = `EQ${Date.now().toString(36).toUpperCase()}`;
  let staff;
  let requester;
  let room;

  beforeAll(async () => {
    staff = await prisma.user.findUnique({ where: { email: 'csvc@qlphong.local' } });
    requester = await prisma.user.findUnique({ where: { email: 'sv01@qlphong.local' }, include: { organization: true } });
    room = await prisma.room.findUnique({ where: { code: 'B.05.04' } });
  });
  afterAll(async () => {
    const eqs = (await prisma.equipment.findMany({ where: { assetCode: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    const reqs = (await prisma.usageRequest.findMany({ where: { purpose: tag }, select: { id: true } })).map((r) => r.id);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [...eqs, ...reqs] } } });
    await prisma.roomBooking.deleteMany({ where: { requestId: { in: reqs } } });
    await prisma.usageRequest.deleteMany({ where: { id: { in: reqs } } });
    await prisma.equipment.deleteMany({ where: { id: { in: eqs } } });
    await prisma.$disconnect();
  });

  test('thêm, sửa thiết bị: mã QR riêng, nhật ký trước và sau; phòng đếm thiết bị Tốt và cảnh báo thiết bị không khả dụng', async () => {
    const before = await createRoomService(db).get(room.id);
    const e = await equipment.create(staff, { assetCode: `${tag}-1`, name: 'Micro thử', equipmentType: 'MICROPHONE', status: 'GOOD', roomId: room.id });
    expect(e.qrToken).toMatch(/^[0-9a-f-]{36}$/);
    const mid = await createRoomService(db).get(room.id);
    expect(mid.equipment.MICROPHONE || 0).toBe((before.equipment.MICROPHONE || 0) + 1);
    await equipment.update(staff, e.id, { assetCode: `${tag}-1`, name: 'Micro thử', equipmentType: 'MICROPHONE', status: 'BROKEN', roomId: room.id });
    const after = await createRoomService(db).get(room.id);
    expect([after.equipment.MICROPHONE || 0, after.unavailableEquipment]).toEqual([before.equipment.MICROPHONE || 0, before.unavailableEquipment + 1]);
    const log = await prisma.auditLog.findFirst({ where: { entityId: e.id, action: 'EQUIPMENT_UPDATED' } });
    expect([log.beforeData.status, log.afterData.status]).toEqual(['GOOD', 'BROKEN']);
  });

  test('hai người thêm cùng mã tài sản cùng lúc: một thành công, người kia báo mã đã tồn tại; CHECK chặn loại thiết bị lạ', async () => {
    const add = () => equipment.create(staff, { assetCode: `${tag}-2`, name: 'Máy chiếu thử', equipmentType: 'PROJECTOR', status: 'GOOD', roomId: null });
    const res = await Promise.allSettled([add(), add()]);
    expect(res.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(res.find((x) => x.status === 'rejected').reason.details).toEqual([{ field: 'assetCode', message: 'Mã tài sản đã tồn tại.' }]);
    await expect(prisma.equipment.create({ data: { assetCode: `${tag}-3`, name: 'Tivi', equipmentType: 'TIVI', status: 'GOOD' } })).rejects.toThrow();
  });

  test('lịch phòng trả lượt đặt ACTIVE trong khoảng, kèm đơn vị và tình trạng sử dụng', async () => {
    const r = await requests.create(requester, { organizationId: requester.organization.id, roomId: room.id, purpose: tag, startAt: fromVN(2035, 3, 6, 8).toISOString(), endAt: fromVN(2035, 3, 6, 10).toISOString(), participantCount: 20 });
    await prisma.usageRequest.update({ where: { id: r.id }, data: { status: 'APPROVED' } });
    await prisma.roomBooking.create({ data: { requestId: r.id, roomId: room.id, startAt: fromVN(2035, 3, 6, 8), endAt: fromVN(2035, 3, 6, 10), status: 'ACTIVE' } });
    const res = await equipment.roomSchedule(staff, room.id, { from: fromVN(2035, 3, 5).toISOString(), to: fromVN(2035, 3, 12).toISOString() });
    expect(res.items.filter((i) => i.type === 'BOOKING')).toEqual([expect.objectContaining({ requestId: r.id, organizationName: requester.organization.name, requesterName: requester.fullName, usage: 'APPROVED' })]);
    const empty = await equipment.roomSchedule(requester, room.id, { from: fromVN(2035, 3, 7).toISOString(), to: fromVN(2035, 3, 8).toISOString() });
    expect(empty.items.filter((i) => i.type === 'BOOKING')).toEqual([]);
  });
});
