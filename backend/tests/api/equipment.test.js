const request = require('supertest');
const { createApp } = require('../../src/app');
const { fromVN } = require('../../src/timeVN');
const { fakeDb, login, addRoom, addEquipment, fakeStorage } = require('../helpers');

// SCRUM-9 quản lý thiết bị, SCRUM-16 lịch đã duyệt của phòng.
const CNTT = '00000000-0000-4000-9000-0000000000a1';

function setup() {
  const db = fakeDb();
  const room = addRoom(db, { code: 'A.10.01' });
  const other = addRoom(db, { code: 'A.10.02' });
  const pj = addEquipment(db, room, { assetCode: 'PJ-A1001-1', name: 'Máy chiếu 1' });
  addEquipment(db, other, { assetCode: 'AC-A1002-1', name: 'Máy lạnh 1', equipmentType: 'AIR_CONDITIONER', status: 'BROKEN' });
  const app = createApp({ db, storage: fakeStorage(), clock: () => fromVN(2026, 11, 2, 8) });
  return { db, app, room, other, pj, staff: login(db, 'FACILITY_STAFF'), admin: login(db, 'ADMIN'), requester: login(db, 'REQUESTER'), approver: login(db, 'APPROVER') };
}
const body = (over = {}) => ({ assetCode: 'MIC-A1001-9', name: 'Micro không dây', equipmentType: 'MICROPHONE', status: 'GOOD', roomId: null, ...over });

describe('SCRUM-9: quản lý thiết bị', () => {
  test('xem danh sách, lọc theo phòng, loại, tình trạng, từ khóa', async () => {
    const ctx = setup();
    const all = await request(ctx.app).get('/api/equipment').set(ctx.staff.auth);
    expect([all.status, all.body.total, all.body.items.map((e) => e.assetCode)]).toEqual([200, 2, ['AC-A1002-1', 'PJ-A1001-1']]);
    expect(all.body.items[1]).toEqual({ id: ctx.pj.id, assetCode: 'PJ-A1001-1', name: 'Máy chiếu 1', equipmentType: 'PROJECTOR', status: 'GOOD', qrToken: ctx.pj.qrToken, room: { id: ctx.room.id, code: 'A.10.01' } });
    const pick = async (qs) => (await request(ctx.app).get(`/api/equipment?${qs}`).set(ctx.staff.auth)).body.items.map((e) => e.assetCode);
    expect(await pick(`roomId=${ctx.room.id}`)).toEqual(['PJ-A1001-1']);
    expect(await pick('status=BROKEN')).toEqual(['AC-A1002-1']);
    expect(await pick('equipmentType=PROJECTOR')).toEqual(['PJ-A1001-1']);
    expect(await pick('q=máy lạnh')).toEqual(['AC-A1002-1']);
    expect((await request(ctx.app).get('/api/equipment?status=SAI').set(ctx.staff.auth)).status).toBe(400);
  });

  test('thêm thiết bị vào phòng: có mã QR riêng, ghi nhật ký; phòng tính thêm thiết bị khả dụng', async () => {
    const ctx = setup();
    const res = await request(ctx.app).post('/api/equipment').set(ctx.staff.auth).send(body({ assetCode: '  MIC-A1001-9 ', roomId: ctx.room.id }));
    expect(res.status).toBe(201);
    expect(res.body.equipment).toMatchObject({ assetCode: 'MIC-A1001-9', name: 'Micro không dây', equipmentType: 'MICROPHONE', status: 'GOOD', room: { id: ctx.room.id, code: 'A.10.01' } });
    expect(res.body.equipment.qrToken).toEqual(expect.any(String));
    expect(ctx.db.audit.find((a) => a.action === 'EQUIPMENT_CREATED')).toMatchObject({ userId: ctx.staff.user.id, entityId: res.body.equipment.id });
    const got = await request(ctx.app).get(`/api/equipment/${res.body.equipment.id}`).set(ctx.admin.auth);
    expect(got.body.equipment.assetCode).toBe('MIC-A1001-9');
  });

  test('dữ liệu sai báo từng ô; mã tài sản trùng (không phân biệt hoa thường) và phòng không có bị từ chối', async () => {
    const ctx = setup();
    const bad = await request(ctx.app).post('/api/equipment').set(ctx.staff.auth).send({ assetCode: '', name: '', equipmentType: 'TIVI', status: 'MAT' });
    expect(bad.body.error.details.map((d) => d.field)).toEqual(['assetCode', 'name', 'equipmentType', 'status']);
    const dup = await request(ctx.app).post('/api/equipment').set(ctx.staff.auth).send(body({ assetCode: 'pj-a1001-1' }));
    expect([dup.status, dup.body.error.details]).toEqual([400, [{ field: 'assetCode', message: 'Mã tài sản đã tồn tại.' }]]);
    const noRoom = await request(ctx.app).post('/api/equipment').set(ctx.staff.auth).send(body({ roomId: '00000000-0000-4000-8000-000000009999' }));
    expect(noRoom.body.error.details).toEqual([{ field: 'roomId', message: 'Phòng không tồn tại.' }]);
  });

  test('sửa tình trạng sang Hỏng: lưu, nhật ký có trước và sau, phòng hiện cảnh báo thiết bị không khả dụng', async () => {
    const ctx = setup();
    const res = await request(ctx.app).patch(`/api/equipment/${ctx.pj.id}`).set(ctx.staff.auth).send(body({ assetCode: 'PJ-A1001-1', name: 'Máy chiếu 1', equipmentType: 'PROJECTOR', status: 'BROKEN', roomId: ctx.room.id }));
    expect([res.status, res.body.equipment.status]).toEqual([200, 'BROKEN']);
    expect(ctx.db.audit.find((a) => a.action === 'EQUIPMENT_UPDATED')).toMatchObject({ before: { status: 'GOOD' }, after: { status: 'BROKEN' } });
    // Giữ được mã của chính nó khi sửa, không bị coi là trùng.
    expect((await request(ctx.app).patch(`/api/equipment/${ctx.pj.id}`).set(ctx.staff.auth).send(body({ assetCode: 'PJ-A1001-1', roomId: ctx.room.id }))).status).toBe(200);
    expect((await request(ctx.app).patch('/api/equipment/khong-co').set(ctx.staff.auth).send(body())).status).toBe(404);
  });

  test('chỉ nhân viên cơ sở vật chất và quản trị viên quản lý thiết bị', async () => {
    const ctx = setup();
    for (const who of [ctx.requester, ctx.approver]) {
      expect((await request(ctx.app).get('/api/equipment').set(who.auth)).status).toBe(403);
      expect((await request(ctx.app).post('/api/equipment').set(who.auth).send(body())).status).toBe(403);
    }
  });
});

describe('SCRUM-16: lịch đã duyệt của phòng', () => {
  async function approvedOn(ctx, d, h) {
    const b = { organizationId: CNTT, roomId: ctx.room.id, purpose: `Hội thảo ${d}`, startAt: fromVN(2026, 11, d, h).toISOString(), endAt: fromVN(2026, 11, d, h + 2).toISOString(), participantCount: 30 };
    const id = (await request(ctx.app).post('/api/requests').set(ctx.requester.auth).send(b)).body.request.id;
    ctx.db.requests.find((r) => r.id === id).status = 'APPROVED';
    return id;
  }
  const week = (ctx, who = ctx.requester, from = fromVN(2026, 11, 9), to = fromVN(2026, 11, 16)) =>
    request(ctx.app).get(`/api/rooms/${ctx.room.id}/bookings?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`).set(who.auth);

  test('tuần có lượt đặt đã duyệt và buổi học, sắp theo giờ; phiếu ngoài khoảng hoặc chưa duyệt không hiện', async () => {
    const ctx = setup();
    const tue = await approvedOn(ctx, 10, 8);
    await approvedOn(ctx, 20, 8);
    const pending = await approvedOn(ctx, 11, 8);
    ctx.db.requests.find((r) => r.id === pending).status = 'PENDING';
    ctx.db.sessions.push({ id: 's-1', batchId: 'b', roomId: ctx.room.id, roomCode: 'A.10.01', courseCode: 'IT001', courseName: 'Lập trình Web', classCode: 'K29', startAt: fromVN(2026, 11, 9, 7), endAt: fromVN(2026, 11, 9, 9, 15), status: 'ACTIVE' });
    const res = await week(ctx);
    expect(res.status).toBe(200);
    expect(res.body.room).toEqual({ id: ctx.room.id, code: 'A.10.01', name: 'Phòng 1' });
    expect(res.body.items.map((i) => [i.type, i.startAt])).toEqual([['CLASS', fromVN(2026, 11, 9, 7).toISOString()], ['BOOKING', fromVN(2026, 11, 10, 8).toISOString()]]);
    expect(res.body.items[0]).toMatchObject({ courseCode: 'IT001', courseName: 'Lập trình Web', classCode: 'K29' });
    expect(res.body.items[1]).toMatchObject({ requestId: tue, requestCode: expect.stringMatching(/^REQ-/), purpose: 'Hội thảo 10', usage: 'APPROVED' });
  });

  test('người đăng ký không thấy tên người đề xuất; nhân viên thấy; tình trạng sử dụng theo bàn giao', async () => {
    const ctx = setup();
    const id = await approvedOn(ctx, 10, 8);
    expect((await week(ctx)).body.items[0].requesterName).toBeNull();
    ctx.db.requests.find((r) => r.id === id).handover = { handedOverAt: new Date(), returnedAt: null };
    const staff = (await week(ctx, ctx.staff)).body.items[0];
    expect([staff.requesterName, staff.usage]).toEqual(['Người REQUESTER', 'HANDED_OVER']);
  });

  test('khoảng thời gian sai, quá 31 ngày hoặc phòng không có bị báo lỗi', async () => {
    const ctx = setup();
    expect((await request(ctx.app).get(`/api/rooms/${ctx.room.id}/bookings`).set(ctx.requester.auth)).status).toBe(400);
    const long = await week(ctx, ctx.requester, fromVN(2026, 11, 1), fromVN(2026, 12, 3));
    expect(long.body.error.details).toEqual([{ field: 'to', message: 'Khoảng xem phải sau thời gian bắt đầu và không quá 31 ngày.' }]);
    expect((await request(ctx.app).get('/api/rooms/khong-co/bookings?from=x&to=y').set(ctx.requester.auth)).status).toBe(404);
  });
});
