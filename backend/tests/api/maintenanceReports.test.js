const request = require('supertest');
const { createApp } = require('../../src/app');
const { fromVN } = require('../../src/timeVN');
const { fakeDb, login, addRoom, addEquipment, fakeStorage, inUse } = require('../helpers');

// SCRUM-25 phiếu bảo trì, SCRUM-27 báo cáo thống kê.
const CNTT = '00000000-0000-4000-9000-0000000000a1';

function setup() {
  const db = fakeDb();
  const room = addRoom(db, { code: 'A.10.01', capacity: 80 });
  const other = addRoom(db, { code: 'A.10.02', capacity: 80 });
  const pj = addEquipment(db, room, { assetCode: 'PJ-1', name: 'Máy chiếu 1' });
  const clock = { now: fromVN(2026, 11, 9, 9) };
  const app = createApp({ db, storage: fakeStorage(), clock: () => clock.now });
  return { db, app, room, other, pj, clock, requester: login(db, 'REQUESTER'), staff: login(db, 'FACILITY_STAFF'), admin: login(db, 'ADMIN') };
}
async function approved(ctx, room = ctx.room, d = 9, h1 = 8, h2 = 10) {
  const body = { organizationId: CNTT, roomId: room.id, purpose: 'Thử', startAt: fromVN(2026, 11, d, h1).toISOString(), endAt: fromVN(2026, 11, d, h2).toISOString(), participantCount: 30 };
  const id = (await request(ctx.app).post('/api/requests').set(ctx.requester.auth).send(body)).body.request.id;
  ctx.db.requests.find((r) => r.id === id).status = 'APPROVED';
  // Đã bàn giao và check-in để báo hỏng được (thứ tự sử dụng phòng).
  inUse(ctx.db, id, { checkin: true });
  return id;
}
async function incident(ctx) {
  const id = await approved(ctx);
  return (await request(ctx.app).post('/api/incidents').set(ctx.requester.auth).field({ requestId: id, equipmentId: ctx.pj.id, description: 'Không lên hình' })).body.incident;
}

describe('SCRUM-25: phiếu bảo trì', () => {
  test('tạo phiếu từ báo hỏng: thiết bị Đang bảo trì, báo hỏng Đang bảo trì; hoàn tất thì thiết bị Tốt, báo hỏng Đã xử lý', async () => {
    const ctx = setup();
    const i = await incident(ctx);
    expect(ctx.pj.status).toBe('BROKEN');
    const t = await request(ctx.app).post('/api/maintenance-tickets').set(ctx.staff.auth).send({ incidentId: i.id, note: '  Gửi bảo hành  ' });
    expect([t.status, t.body.ticket]).toEqual([201, expect.objectContaining({ incidentId: i.id, equipmentId: ctx.pj.id, status: 'IN_PROGRESS', note: 'Gửi bảo hành', completedAt: null })]);
    expect(ctx.pj.status).toBe('MAINTENANCE');
    const list = (await request(ctx.app).get('/api/incidents').set(ctx.staff.auth)).body.items[0];
    expect([list.status, list.ticket]).toEqual(['IN_PROGRESS', { id: t.body.ticket.id, status: 'IN_PROGRESS', note: 'Gửi bảo hành' }]);

    const note = await request(ctx.app).patch(`/api/maintenance-tickets/${t.body.ticket.id}`).set(ctx.staff.auth).send({ note: 'Đã thay bóng đèn' });
    expect([note.body.ticket.status, note.body.ticket.note]).toEqual(['IN_PROGRESS', 'Đã thay bóng đèn']);
    ctx.clock.now = fromVN(2026, 11, 10, 15);
    const done = await request(ctx.app).patch(`/api/maintenance-tickets/${t.body.ticket.id}`).set(ctx.staff.auth).send({ status: 'DONE', note: 'Hoạt động bình thường' });
    expect(done.body.ticket).toMatchObject({ status: 'DONE', completedAt: fromVN(2026, 11, 10, 15).toISOString(), note: 'Hoạt động bình thường' });
    expect(ctx.pj.status).toBe('GOOD');
    expect((await request(ctx.app).get('/api/incidents?status=RESOLVED').set(ctx.staff.auth)).body.total).toBe(1);
    expect(ctx.db.audit.filter((a) => a.entityType === 'maintenance_ticket').map((a) => a.action)).toEqual(['MAINTENANCE_STARTED', 'MAINTENANCE_DONE']);
  });

  test('mỗi báo hỏng một phiếu; phiếu đã hoàn tất không sửa được; trạng thái khác DONE bị từ chối', async () => {
    const ctx = setup();
    const i = await incident(ctx);
    const t = (await request(ctx.app).post('/api/maintenance-tickets').set(ctx.staff.auth).send({ incidentId: i.id })).body.ticket;
    const again = await request(ctx.app).post('/api/maintenance-tickets').set(ctx.staff.auth).send({ incidentId: i.id });
    expect([again.status, again.body.error.message]).toEqual([409, 'Báo hỏng này đã có phiếu bảo trì hoặc đã xử lý xong.']);
    const bad = await request(ctx.app).patch(`/api/maintenance-tickets/${t.id}`).set(ctx.staff.auth).send({ status: 'OPEN' });
    expect([bad.status, bad.body.error.details[0].field]).toEqual([400, 'status']);
    await request(ctx.app).patch(`/api/maintenance-tickets/${t.id}`).set(ctx.staff.auth).send({ status: 'DONE' });
    const twice = await request(ctx.app).patch(`/api/maintenance-tickets/${t.id}`).set(ctx.staff.auth).send({ status: 'DONE' });
    expect([twice.status, twice.body.error.message]).toEqual([409, 'Phiếu bảo trì đã hoàn tất.']);
    expect((await request(ctx.app).post('/api/maintenance-tickets').set(ctx.staff.auth).send({ incidentId: 'x' })).body.error.details).toEqual([{ field: 'incidentId', message: 'Báo hỏng không tồn tại.' }]);
    expect((await request(ctx.app).patch('/api/maintenance-tickets/khong-co').set(ctx.staff.auth).send({ status: 'DONE' })).status).toBe(404);
  });

  test('thiết bị đang bảo trì không khả dụng: không báo hỏng lại được; người đăng ký không tạo phiếu bảo trì được', async () => {
    const ctx = setup();
    const i = await incident(ctx);
    expect((await request(ctx.app).post('/api/maintenance-tickets').set(ctx.requester.auth).send({ incidentId: i.id })).status).toBe(403);
    await request(ctx.app).post('/api/maintenance-tickets').set(ctx.staff.auth).send({ incidentId: i.id });
    const id = await approved(ctx, ctx.room, 9, 8, 11);
    const res = await request(ctx.app).post('/api/incidents').set(ctx.requester.auth).field({ requestId: id, equipmentId: ctx.pj.id, description: 'Hỏng tiếp' });
    expect([res.status, res.body.error.message]).toEqual([409, 'Thiết bị PJ-1 đang bảo trì.']);
  });
});

describe('SCRUM-27: báo cáo thống kê', () => {
  const summary = (ctx, from, to, who = ctx.admin) => request(ctx.app).get(`/api/reports/summary?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`).set(who.auth);

  test('yêu cầu theo trạng thái, giờ sử dụng theo phòng, thiết bị bị báo hỏng trong khoảng; số liệu khớp dữ liệu mẫu', async () => {
    const ctx = setup();
    await approved(ctx, ctx.room, 9, 8, 10);
    await approved(ctx, ctx.room, 10, 13, 16);
    await approved(ctx, ctx.other, 11, 8, 9);
    const rejected = await approved(ctx, ctx.other, 12, 8, 9);
    ctx.db.requests.find((r) => r.id === rejected).status = 'REJECTED';
    await approved(ctx, ctx.room, 25, 8, 9); // ngoài khoảng
    ctx.clock.now = fromVN(2026, 11, 9, 9);
    await request(ctx.app).post('/api/incidents').set(ctx.requester.auth).field({ requestId: ctx.db.requests[0].id, equipmentId: ctx.pj.id, description: 'Hỏng' });
    const res = await summary(ctx, fromVN(2026, 11, 9), fromVN(2026, 11, 16));
    expect(res.status).toBe(200);
    expect(res.body.requests).toEqual({ total: 4, byStatus: { DRAFT: 0, PENDING: 0, APPROVED: 3, REJECTED: 1, CANCELLED: 0, EXPIRED: 0 } });
    expect(res.body.roomUsage).toEqual([{ roomCode: 'A.10.01', roomName: 'Phòng 1', bookings: 2, hours: 5 }, { roomCode: 'A.10.02', roomName: 'Phòng 2', bookings: 1, hours: 1 }]);
    expect(res.body.incidents).toEqual({ reports: 1, equipmentCount: 1, equipment: [{ assetCode: 'PJ-1', name: 'Máy chiếu 1', roomCode: 'A.10.01', reports: 1 }] });
    expect([res.body.brokenEquipment, res.body.openIncidents]).toEqual([1, 1]);
  });

  test('khoảng sai hoặc quá 366 ngày báo lỗi; chỉ quản trị viên xem được', async () => {
    const ctx = setup();
    expect((await request(ctx.app).get('/api/reports/summary').set(ctx.admin.auth)).status).toBe(400);
    const long = await summary(ctx, fromVN(2026, 1, 1), fromVN(2027, 1, 3));
    expect(long.body.error.details).toEqual([{ field: 'to', message: 'Khoảng báo cáo phải sau thời gian bắt đầu và không quá 366 ngày.' }]);
    for (const who of [ctx.staff, ctx.requester]) expect((await summary(ctx, fromVN(2026, 11, 1), fromVN(2026, 12, 1), who)).status).toBe(403);
  });
});
