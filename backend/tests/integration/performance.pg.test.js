// Đo hiệu năng theo ngưỡng của SRS trên PostgreSQL thật. Chỉ chạy khi RUN_PG_TESTS=1.
// NFR-02: kiểm tra trùng lịch khi gửi yêu cầu không quá 1 giây với 1.000 lượt đặt và 10.000 buổi học trong cơ sở dữ liệu.
// NFR-08: kiểm tra và tạo bản xem trước khi nhập thời khóa biểu một học kỳ không quá 30 giây với tệp 2.000 dòng.
// Dữ liệu đo nằm từ năm 2040 đến 2043 để không đụng dữ liệu khác, và được xóa sau khi chạy.
const { PrismaClient } = require('@prisma/client');
const { createDb } = require('../../src/repositories');
const { createAvailabilityService } = require('../../src/services/availabilityService');
const { createRequestService } = require('../../src/services/requestService');
const { createScheduleService } = require('../../src/services/scheduleService');
const { COLUMNS } = require('../../src/validators/schedule');
const { fromVN } = require('../../src/timeVN');

const maybe = process.env.RUN_PG_TESTS === '1' ? describe : describe.skip;
const DAY = 24 * 60 * 60 * 1000;

maybe('hiệu năng trên PostgreSQL thật (NFR-02, NFR-08)', () => {
  const prisma = new PrismaClient();
  const db = createDb(prisma);
  const availability = createAvailabilityService(db);
  const requests = createRequestService({ repo: db, availability, storage: { save: async () => 'x' } });
  const schedule = createScheduleService({ repo: db, availability });
  const tag = `PERF-${Date.now().toString(36).toUpperCase()}`;
  let requester;
  let admin;
  let rooms;

  beforeAll(async () => {
    requester = await prisma.user.findUnique({ where: { email: 'sv01@qlphong.local' }, include: { organization: true } });
    admin = await prisma.user.findUnique({ where: { email: 'admin@qlphong.local' } });
    rooms = await prisma.room.findMany({ orderBy: { code: 'asc' } });
  });
  afterAll(async () => {
    const ids = (await prisma.usageRequest.findMany({ where: { purpose: tag }, select: { id: true } })).map((r) => r.id);
    await prisma.roomBooking.deleteMany({ where: { requestId: { in: ids } } });
    await prisma.approvalStep.deleteMany({ where: { requestId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.usageRequest.deleteMany({ where: { id: { in: ids } } });
    await prisma.classSchedule.deleteMany({ where: { batch: { semester: tag } } });
    const batches = (await prisma.importBatch.findMany({ where: { semester: tag }, select: { id: true } })).map((b) => b.id);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: batches } } });
    await prisma.importBatch.deleteMany({ where: { semester: tag } });
    await prisma.$disconnect();
  });

  test('NFR-02: với 1.000 lượt đặt và 10.000 buổi học, gửi yêu cầu trùng lịch báo ROOM_CONFLICT trong không quá 1 giây', async () => {
    const room = rooms[0];
    const base = fromVN(2040, 1, 2, 8).getTime();
    // 1.000 lượt đặt đã duyệt của phòng thứ nhất, mỗi ngày một lượt 08:00 đến 10:00.
    await prisma.usageRequest.createMany({
      data: Array.from({ length: 1000 }, (_, i) => ({ requesterId: requester.id, organizationId: requester.organization.id, roomId: room.id, purpose: tag, startAt: new Date(base + i * DAY), endAt: new Date(base + i * DAY + 2 * 3600 * 1000), participantCount: 10, status: 'APPROVED' })),
    });
    const approved = await prisma.usageRequest.findMany({ where: { purpose: tag }, select: { id: true, startAt: true, endAt: true } });
    await prisma.roomBooking.createMany({ data: approved.map((r) => ({ requestId: r.id, roomId: room.id, startAt: r.startAt, endAt: r.endAt, status: 'ACTIVE' })) });
    // 10.000 buổi học 13:00 đến 15:00: mỗi khối 1.000 buổi phủ đủ 1.000 ngày của một phòng,
    // khối đầu là phòng thứ nhất, nên kết quả không phụ thuộc số phòng trong cơ sở dữ liệu.
    const batch = await prisma.importBatch.create({ data: { importedBy: admin.id, semester: tag, mode: 'APPEND', fileName: 'perf.csv', status: 'COMMITTED', rowCount: 10000, sessionCount: 10000, conflictCount: 0 } });
    const sBase = fromVN(2040, 1, 2, 13).getTime();
    await prisma.classSchedule.createMany({
      data: Array.from({ length: 10000 }, (_, i) => ({ batchId: batch.id, roomId: rooms[Math.floor(i / 1000) % rooms.length].id, courseCode: 'PERF', courseName: 'Đo hiệu năng', classCode: `K-${i}`, startAt: new Date(sBase + (i % 1000) * DAY), endAt: new Date(sBase + (i % 1000) * DAY + 2 * 3600 * 1000), status: 'ACTIVE' })),
    });
    expect(await prisma.roomBooking.count({ where: { request: { purpose: tag } } })).toBe(1000);
    expect(await prisma.classSchedule.count({ where: { batch: { semester: tag } } })).toBe(10000);

    // Mười lần gửi phiếu trùng lượt đặt hoặc trùng buổi học ở các ngày khác nhau.
    const times = [];
    for (let k = 0; k < 10; k++) {
      const day = new Date(base + (100 + k * 80) * DAY);
      const hour = k % 2 ? 14 : 9;
      const startAt = new Date(day.getTime() + (hour - 8) * 3600 * 1000);
      const draft = await requests.create(requester, { organizationId: requester.organization.id, roomId: room.id, purpose: tag, startAt: startAt.toISOString(), endAt: new Date(startAt.getTime() + 3600 * 1000).toISOString(), participantCount: 10 });
      const t0 = performance.now();
      await expect(requests.submit(requester, draft.id)).rejects.toMatchObject({ code: 'ROOM_CONFLICT' });
      times.push(performance.now() - t0);
    }
    expect(Math.max(...times)).toBeLessThan(1000);
  }, 120_000);

  test('NFR-08: tệp thời khóa biểu 2.000 dòng hợp lệ được kiểm tra và tạo bản xem trước trong không quá 30 giây', async () => {
    // 9 phòng, thứ hai đến thứ bảy, tiết 1 đến 12, mỗi dòng một buổi: các dòng không chồng giờ trên cùng phòng.
    const rows = [];
    const firstMonday = new Date(Date.UTC(2043, 0, 5));
    for (let week = 0; rows.length < 2000; week++) {
      for (let wd = 0; wd < 6 && rows.length < 2000; wd++) {
        const d = new Date(firstMonday.getTime() + (week * 7 + wd) * DAY);
        const date = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
        for (let period = 1; period <= 12 && rows.length < 2000; period++) {
          for (const room of rooms) {
            if (rows.length >= 2000) break;
            const n = rows.length;
            rows.push([tag, `P${n}`, 'Đo hiệu năng', `KP-${n}`, String(wd + 2), String(period), '1', room.code, date, date].join(','));
          }
        }
      }
    }
    const file = { originalname: 'tkb.csv', size: 200000, buffer: Buffer.from([COLUMNS.join(','), ...rows].join('\n'), 'utf8') };
    const t0 = performance.now();
    const preview = await schedule.createImport(admin, file, { semester: tag, mode: 'APPEND' });
    const ms = performance.now() - t0;
    expect(preview).toMatchObject({ status: 'PREVIEW', rowCount: 2000, sessionCount: 2000 });
    expect(ms).toBeLessThan(30_000);
    await schedule.discard(admin, preview.batchId);
  }, 120_000);
});
