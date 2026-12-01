const request = require('supertest');
const { createApp } = require('../../src/app');
const { createFacilityService } = require('../../src/services/facilityService');
const { fromVN } = require('../../src/timeVN');
const { fakeDb, login, addRoom, addEquipment, fakeStorage, inUse } = require('../helpers');

// Các điểm chỉnh luồng đợt B: cảnh báo phiếu tranh phòng (điểm 1), nhắc nhận trả (điểm 4),
// báo phiếu sắp dùng khi phòng hoặc thiết bị đổi tình trạng (điểm 5).
const CNTT = '00000000-0000-4000-9000-0000000000a1';

function setup() {
  const db = fakeDb();
  const room = addRoom(db, { code: 'A.10.01' });
  const pj = addEquipment(db, room, { assetCode: 'PJ-1', name: 'Máy chiếu 1' });
  const clock = { now: fromVN(2026, 11, 2, 8) };
  const app = createApp({ db, storage: fakeStorage(), clock: () => clock.now });
  return { db, app, room, pj, clock, requester: login(db, 'REQUESTER'), other: login(db, 'REQUESTER'), staff: login(db, 'FACILITY_STAFF'), admin: login(db, 'ADMIN') };
}
async function created(ctx, who, h1, h2, day = 9) {
  const body = { organizationId: CNTT, roomId: ctx.room.id, purpose: 'Thử', startAt: fromVN(2026, 11, day, h1).toISOString(), endAt: fromVN(2026, 11, day, h2).toISOString(), participantCount: 30 };
  return (await request(ctx.app).post('/api/requests').set(who.auth).send(body)).body.request.id;
}
const inbox = (ctx, who) => ctx.db.notifications.filter((n) => n.userId === who.user.id);

describe('điểm 1: phiếu chờ duyệt tranh cùng phòng, cùng giờ', () => {
  test('gửi phiếu thứ hai giao giờ thì phản hồi có competing; chi tiết phiếu đầu cũng thấy phiếu thứ hai; không chặn gửi', async () => {
    const ctx = setup();
    const a = await created(ctx, ctx.requester, 8, 10);
    await request(ctx.app).post(`/api/requests/${a}/submit`).set(ctx.requester.auth);
    const b = await created(ctx, ctx.other, 9, 11);
    const sent = await request(ctx.app).post(`/api/requests/${b}/submit`).set(ctx.other.auth);
    expect(sent.status).toBe(200);
    expect(sent.body.request.competing.map((c) => c.id)).toEqual([a]);
    expect((await request(ctx.app).get(`/api/requests/${a}`).set(ctx.requester.auth)).body.request.competing.map((c) => c.id)).toEqual([b]);
    const c = await created(ctx, ctx.other, 13, 15);
    expect((await request(ctx.app).post(`/api/requests/${c}/submit`).set(ctx.other.auth)).body.request.competing).toEqual([]);
  });
});

describe('điểm 4: nhắc phòng quá giờ chưa nhận trả', () => {
  test('quá giờ kết thúc 15 phút mà chưa nhận trả thì nhắc nhân viên cơ sở vật chất một lần', async () => {
    const ctx = setup();
    const id = await created(ctx, ctx.requester, 8, 10);
    ctx.db.requests.find((r) => r.id === id).status = 'APPROVED';
    ctx.clock.now = fromVN(2026, 11, 9, 7, 30);
    expect((await request(ctx.app).post(`/api/requests/${id}/handover`).set(ctx.staff.auth).send({})).status).toBe(200);
    const facility = createFacilityService({ repo: ctx.db, storage: null, clock: () => ctx.clock.now });
    ctx.clock.now = fromVN(2026, 11, 9, 10, 10);
    expect(await facility.notifyOverdueReturns()).toBe(0);
    ctx.clock.now = fromVN(2026, 11, 9, 10, 20);
    expect(await facility.notifyOverdueReturns()).toBe(1);
    expect(inbox(ctx, ctx.staff).map((n) => n.title)).toEqual(['Phòng chưa được nhận trả']);
    expect(await facility.notifyOverdueReturns()).toBe(0);
  });

  test('phòng đã nhận trả hoặc chưa bàn giao thì không nhắc', async () => {
    const ctx = setup();
    const returned = await created(ctx, ctx.requester, 8, 10);
    const never = await created(ctx, ctx.other, 13, 15);
    for (const id of [returned, never]) ctx.db.requests.find((r) => r.id === id).status = 'APPROVED';
    ctx.clock.now = fromVN(2026, 11, 9, 7, 30);
    await request(ctx.app).post(`/api/requests/${returned}/handover`).set(ctx.staff.auth).send({});
    ctx.clock.now = fromVN(2026, 11, 9, 9, 50);
    expect((await request(ctx.app).post(`/api/requests/${returned}/return`).set(ctx.staff.auth).send({})).status).toBe(200);
    ctx.clock.now = fromVN(2026, 11, 9, 20);
    const facility = createFacilityService({ repo: ctx.db, storage: null, clock: () => ctx.clock.now });
    expect(await facility.notifyOverdueReturns()).toBe(0);
    expect(inbox(ctx, ctx.staff)).toEqual([]);
  });
});

describe('điểm 5: báo phiếu đã duyệt sắp dùng khi phòng hoặc thiết bị đổi tình trạng', () => {
  test('thiết bị từ Tốt sang Hỏng thì người đăng ký của phiếu sắp dùng nhận thông báo; phiếu đã qua không nhận', async () => {
    const ctx = setup();
    const soon = await created(ctx, ctx.requester, 8, 10, 9);
    const past = await created(ctx, ctx.other, 8, 10, 1);
    for (const id of [soon, past]) ctx.db.requests.find((r) => r.id === id).status = 'APPROVED';
    const body = { assetCode: 'PJ-1', name: 'Máy chiếu 1', equipmentType: 'PROJECTOR', status: 'BROKEN', roomId: ctx.room.id };
    expect((await request(ctx.app).patch(`/api/equipment/${ctx.pj.id}`).set(ctx.admin.auth).send(body)).status).toBe(200);
    expect(inbox(ctx, ctx.requester).map((n) => [n.requestId, n.title])).toEqual([[soon, 'Phòng sắp sử dụng có thay đổi']]);
    expect(inbox(ctx, ctx.other)).toEqual([]);
  });
});

describe('điểm 5: phòng đổi tình trạng và báo hỏng trong lúc dùng phòng', () => {
  const approve = (ctx, ...ids) => ids.forEach((id) => { ctx.db.requests.find((r) => r.id === id).status = 'APPROVED'; });
  const roomBody = (status) => ({ code: 'A.10.01', name: 'Phòng 1', campus: 'Cơ sở 1', roomType: 'CLASSROOM', capacity: 80, status });

  test('phòng Sẵn sàng sang Bảo trì thì báo phiếu sắp dùng; đổi tiếp Bảo trì sang Ngừng sử dụng thì không báo lại', async () => {
    const ctx = setup();
    const soon = await created(ctx, ctx.requester, 8, 10);
    const pending = await created(ctx, ctx.other, 13, 15);
    approve(ctx, soon);
    ctx.db.requests.find((r) => r.id === pending).status = 'PENDING';
    const patch = (status) => request(ctx.app).patch(`/api/rooms/${ctx.room.id}`).set(ctx.staff.auth).send(roomBody(status));
    expect((await patch('MAINTENANCE')).status).toBe(200);
    const got = inbox(ctx, ctx.requester);
    expect(got.map((n) => n.requestId)).toEqual([soon]);
    expect(got[0].message).toMatch(/^Phòng A\.10\.01 chuyển sang bảo trì\. Yêu cầu REQ-\d{3} lúc .+ có thể bị ảnh hưởng/);
    expect(inbox(ctx, ctx.other)).toEqual([]);
    expect((await patch('UNAVAILABLE')).status).toBe(200);
    expect(inbox(ctx, ctx.requester)).toHaveLength(1);
  });

  test('báo hỏng trong lúc dùng phòng: phiếu sau đó cùng phòng nhận thông báo, phiếu đang dùng của người báo thì không', async () => {
    const ctx = setup();
    const now = await created(ctx, ctx.requester, 8, 10, 9);
    const later = await created(ctx, ctx.other, 8, 10, 16);
    approve(ctx, now, later);
    inUse(ctx.db, now, { checkin: true });
    ctx.clock.now = fromVN(2026, 11, 9, 8, 30);
    const res = await request(ctx.app).post('/api/incidents').set(ctx.requester.auth).field('requestId', now).field('equipmentId', ctx.pj.id).field('description', 'Không lên hình');
    expect(res.status).toBe(201);
    expect(inbox(ctx, ctx.requester)).toEqual([]);
    expect(inbox(ctx, ctx.other).map((n) => [n.requestId, n.title])).toEqual([[later, 'Phòng sắp sử dụng có thay đổi']]);
  });

  test('gửi thông báo lỗi thì thao tác chính vẫn thành công', async () => {
    const ctx = setup();
    approve(ctx, await created(ctx, ctx.requester, 8, 10));
    ctx.db.notifyUpcomingInRoom = async () => { throw new Error('mất kết nối'); };
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(ctx.app).patch(`/api/rooms/${ctx.room.id}`).set(ctx.staff.auth).send(roomBody('MAINTENANCE'));
    expect([res.status, res.body.room.status]).toEqual([200, 'MAINTENANCE']);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('điểm 2: hủy yêu cầu đã duyệt trước giờ bắt đầu', () => {
  const PDT = '00000000-0000-4000-9000-0000000000a2';
  const CSVC = '00000000-0000-4000-9000-0000000000a4';
  // Gửi và duyệt đủ hai bước để có lượt đặt giữ phòng như thật.
  async function approvedFlow(ctx, who, h1, h2) {
    const id = await created(ctx, who, h1, h2);
    await request(ctx.app).post(`/api/requests/${id}/submit`).set(who.auth);
    for (const a of [ctx.pdt, ctx.csvc]) expect((await request(ctx.app).post(`/api/requests/${id}/approve`).set(a.auth).send({})).status).toBe(200);
    return id;
  }
  const withApprovers = () => {
    const ctx = setup();
    return { ...ctx, pdt: login(ctx.db, 'APPROVER', PDT), csvc: login(ctx.db, 'APPROVER', CSVC) };
  };
  const cancel = (ctx, id, body, who = ctx.requester) => request(ctx.app).post(`/api/requests/${id}/cancel`).set(who.auth).send(body);

  test('bắt buộc lý do; hủy xong trả lượt đặt, báo nhân viên và người duyệt cơ sở vật chất, ghi nhật ký; phòng trống lại cho phiếu khác', async () => {
    const ctx = withApprovers();
    const id = await approvedFlow(ctx, ctx.requester, 8, 10);
    expect(ctx.db.bookings.find((b) => b.requestId === id).status).toBe('ACTIVE');
    const blank = await cancel(ctx, id, { reason: '   ' });
    expect([blank.status, blank.body.error.details[0].field]).toEqual([400, 'reason']);
    expect((await cancel(ctx, id, { reason: 'x' }, ctx.other)).status).toBe(404);

    const res = await cancel(ctx, id, { reason: 'Hoãn hội thảo' });
    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ status: 'CANCELLED', cancelReason: 'Hoãn hội thảo' });
    expect(res.body.request.steps.map((st) => st.status)).toEqual(['APPROVED', 'APPROVED']);
    expect(ctx.db.bookings.find((b) => b.requestId === id).status).toBe('CANCELLED');
    for (const who of [ctx.staff, ctx.csvc]) {
      const got = inbox(ctx, who);
      expect(got.map((n) => n.title)).toEqual(['Yêu cầu đã duyệt bị hủy']);
      expect(got[0].message).toMatch(/^Người đăng ký đã hủy yêu cầu REQ-\d{3} dùng phòng A\.10\.01 lúc .+\. Lý do: Hoãn hội thảo\. Phòng đã trống lại khung giờ này\.$/);
    }
    expect(inbox(ctx, ctx.pdt).filter((n) => n.title === 'Yêu cầu đã duyệt bị hủy')).toEqual([]);
    expect(ctx.db.audit.find((a) => a.entityId === id && a.action === 'REQUEST_CANCELLED')).toMatchObject({ before: { status: 'APPROVED' }, after: { status: 'CANCELLED' } });
    expect((await cancel(ctx, id, { reason: 'Lần nữa' })).status).toBe(409);

    // Phòng trống lại: phiếu khác cùng giờ được duyệt tới bước cuối.
    const next = await approvedFlow(ctx, ctx.other, 8, 10);
    expect(ctx.db.requests.find((r) => r.id === next).status).toBe('APPROVED');
  });

  test('tới giờ bắt đầu hoặc đã bàn giao thì không hủy được', async () => {
    const ctx = withApprovers();
    const started = await approvedFlow(ctx, ctx.requester, 8, 10);
    const handed = await approvedFlow(ctx, ctx.requester, 13, 15);
    ctx.clock.now = fromVN(2026, 11, 9, 8);
    const late = await cancel(ctx, started, { reason: 'Muộn' });
    expect([late.status, late.body.error.message]).toEqual([409, 'Chỉ hủy được yêu cầu đã duyệt trước giờ bắt đầu sử dụng.']);
    ctx.clock.now = fromVN(2026, 11, 9, 12, 45);
    expect((await request(ctx.app).post(`/api/requests/${handed}/handover`).set(ctx.staff.auth).send({})).status).toBe(200);
    const after = await cancel(ctx, handed, { reason: 'Đổi ý' });
    expect([after.status, after.body.error.message]).toEqual([409, 'Phòng đã được bàn giao nên không hủy được yêu cầu.']);
    expect(ctx.db.bookings.filter((b) => b.status === 'ACTIVE')).toHaveLength(2);
  });
});

describe('điểm 3: thứ tự bàn giao, check-in, báo hỏng, nhận trả', () => {
  test('chưa bàn giao thì không check-in; chưa check-in thì không báo hỏng; đã nhận trả thì không check-in hay báo hỏng nữa', async () => {
    const ctx = setup();
    const id = await created(ctx, ctx.requester, 8, 10);
    ctx.db.requests.find((r) => r.id === id).status = 'APPROVED';
    const checkin = () => request(ctx.app).post(`/api/requests/${id}/checkin`).set(ctx.requester.auth).send({ qrToken: ctx.room.qrToken });
    const report = () => request(ctx.app).post('/api/incidents').set(ctx.requester.auth).field('requestId', id).field('equipmentId', ctx.pj.id).field('description', 'Không lên hình');
    const step = (kind) => request(ctx.app).post(`/api/requests/${id}/${kind}`).set(ctx.staff.auth).send({});
    const msg = (res) => [res.status, res.body.error && res.body.error.message];

    ctx.clock.now = fromVN(2026, 11, 9, 7, 50);
    expect(msg(await checkin())).toEqual([409, 'Phòng chưa được bàn giao. Liên hệ nhân viên cơ sở vật chất nhận phòng rồi check-in.']);
    expect(msg(await report())).toEqual([409, 'Cần check-in tại phòng trước khi báo hỏng thiết bị.']);
    expect((await step('handover')).status).toBe(200);
    expect(msg(await report())).toEqual([409, 'Cần check-in tại phòng trước khi báo hỏng thiết bị.']);
    expect((await checkin()).status).toBe(200);
    ctx.clock.now = fromVN(2026, 11, 9, 8, 30);
    expect((await report()).status).toBe(201);
    expect((await step('return')).status).toBe(200);
    ctx.pj.status = 'GOOD';
    expect(msg(await report())).toEqual([409, 'Phòng đã nhận trả nên không báo hỏng được nữa.']);
  });

  test('nhận trả không bắt buộc check-in (người đăng ký không đến); đã nhận trả thì không check-in được', async () => {
    const ctx = setup();
    const id = await created(ctx, ctx.requester, 8, 10);
    ctx.db.requests.find((r) => r.id === id).status = 'APPROVED';
    ctx.clock.now = fromVN(2026, 11, 9, 7, 50);
    expect((await request(ctx.app).post(`/api/requests/${id}/handover`).set(ctx.staff.auth).send({})).status).toBe(200);
    const back = await request(ctx.app).post(`/api/requests/${id}/return`).set(ctx.staff.auth).send({ conditionNote: 'Không ai đến nhận phòng' });
    expect([back.status, back.body.request.checkin]).toEqual([200, null]);
    const late = await request(ctx.app).post(`/api/requests/${id}/checkin`).set(ctx.requester.auth).send({ qrToken: ctx.room.qrToken });
    expect([late.status, late.body.error.message]).toEqual([409, 'Phòng đã nhận trả nên không check-in được nữa.']);
  });
});
