const request = require('supertest');
const { createApp } = require('../../src/app');
const { fromVN } = require('../../src/timeVN');
const { fakeDb, login, addRoom, fakeStorage } = require('../helpers');

// SCRUM-17 chuỗi duyệt theo quy tắc, SCRUM-21 cấu hình quy tắc duyệt.
const CNTT = '00000000-0000-4000-9000-0000000000a1';
const BGH = '00000000-0000-4000-9000-0000000000a3';
const TT = '00000000-0000-4000-9000-0000000000a5';

function setup() {
  const db = fakeDb();
  const room = addRoom(db, { code: 'C.03.01', capacity: 300 });
  const app = createApp({ db, storage: fakeStorage(), clock: () => fromVN(2026, 11, 2, 8) });
  return { db, app, room, admin: login(db, 'ADMIN'), requester: login(db, 'REQUESTER'), staff: login(db, 'FACILITY_STAFF') };
}
// Gửi phiếu ngày 9/11/2026 trong khung giờ cho trước, trả tên các đơn vị duyệt theo thứ tự.
async function chainOf(ctx, h1, h2, n = 30, attach = false) {
  const body = { organizationId: CNTT, roomId: ctx.room.id, purpose: 'Thử', startAt: fromVN(2026, 11, 9, h1).toISOString(), endAt: fromVN(2026, 11, 9, h2).toISOString(), participantCount: n };
  const id = (await request(ctx.app).post('/api/requests').set(ctx.requester.auth).send(body)).body.request.id;
  if (attach) await request(ctx.app).post(`/api/requests/${id}/attachments`).set(ctx.requester.auth).attach('file', Buffer.from('%PDF-1.4 x'), 'bgh.pdf');
  const res = await request(ctx.app).post(`/api/requests/${id}/submit`).set(ctx.requester.auth);
  return res.status === 200 ? res.body.request.steps.map((s) => s.organizationName) : res.body.error;
}
const rule = (over = {}) => ({ code: 'BGH_TU_150', name: 'Từ 150 người', priority: 25, targetOrgId: BGH, active: true, condition: { minParticipants: 150 }, ...over });

describe('SCRUM-17: chuỗi duyệt theo quy tắc', () => {
  test('sau 18:00 chuyển Trung tâm Hỗ trợ Sinh viên (TC-FR12-02), giờ hành chính chuyển Phòng Đào tạo', async () => {
    const ctx = setup();
    expect(await chainOf(ctx, 8, 10)).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    expect(await chainOf(ctx, 18, 20)).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Phòng Quản trị cơ sở vật chất']);
    expect(await chainOf(ctx, 17, 19)).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Phòng Quản trị cơ sở vật chất']);
  });

  test('từ 200 người phải có văn bản Ban Giám hiệu, có văn bản thì thêm bước Ban Giám hiệu', async () => {
    const ctx = setup();
    expect(await chainOf(ctx, 8, 10, 200)).toMatchObject({ code: 'ATTACHMENT_REQUIRED', message: 'Hoạt động từ 200 người trở lên cần đính kèm văn bản của Ban Giám hiệu.' });
    expect(await chainOf(ctx, 13, 15, 200, true)).toEqual(['Phòng Đào tạo', 'Ban Giám hiệu', 'Phòng Quản trị cơ sở vật chất']);
  });
});

describe('SCRUM-21: cấu hình quy tắc duyệt', () => {
  test('quản trị viên xem danh sách theo ưu tiên; vai trò khác bị chặn', async () => {
    const ctx = setup();
    const res = await request(ctx.app).get('/api/approval-rules').set(ctx.admin.auth);
    expect(res.body.items.map((r) => [r.priority, r.code, r.targetOrg.name])).toEqual([[10, 'PDT_HANH_CHINH', 'Phòng Đào tạo'], [20, 'TTHTSV_BUOI_TOI', 'Trung tâm Hỗ trợ Sinh viên'], [30, 'BGH_TU_200', 'Ban Giám hiệu']]);
    for (const who of [ctx.requester, ctx.staff]) expect((await request(ctx.app).get('/api/approval-rules').set(who.auth)).status).toBe(403);
  });

  test('đổi ngưỡng Ban Giám hiệu xuống 150: phiếu gửi sau áp dụng ngưỡng mới, phiếu đã gửi giữ chuỗi cũ; có nhật ký trước và sau (TC-FR16-01, TC-FR16-02)', async () => {
    const ctx = setup();
    const before = await chainOf(ctx, 8, 9, 160);
    expect(before).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    const bgh = (await request(ctx.app).get('/api/approval-rules').set(ctx.admin.auth)).body.items.find((r) => r.code === 'BGH_TU_200');
    const res = await request(ctx.app).patch(`/api/approval-rules/${bgh.id}`).set(ctx.admin.auth).send({ condition: { minParticipants: 150 } });
    expect([res.status, res.body.rule.condition]).toEqual([200, { minParticipants: 150 }]);
    expect(await chainOf(ctx, 10, 11, 160)).toMatchObject({ code: 'ATTACHMENT_REQUIRED', message: 'Hoạt động từ 150 người trở lên cần đính kèm văn bản của Ban Giám hiệu.' });
    expect(await chainOf(ctx, 12, 13, 160, true)).toEqual(['Phòng Đào tạo', 'Ban Giám hiệu', 'Phòng Quản trị cơ sở vật chất']);
    expect(ctx.db.requests[0].steps.map((s) => s.organizationName)).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    expect(ctx.db.audit.find((a) => a.action === 'APPROVAL_RULE_UPDATED')).toMatchObject({ userId: ctx.admin.user.id, entityType: 'approval_rule', before: { condition: { minParticipants: 200 } }, after: { condition: { minParticipants: 150 } } });
  });

  test('tắt quy tắc buổi tối: phiếu sau 18:00 chỉ còn bước cuối; bật lại thì có lại', async () => {
    const ctx = setup();
    const tt = (await request(ctx.app).get('/api/approval-rules').set(ctx.admin.auth)).body.items.find((r) => r.code === 'TTHTSV_BUOI_TOI');
    expect((await request(ctx.app).patch(`/api/approval-rules/${tt.id}`).set(ctx.admin.auth).send({ active: false })).body.rule.active).toBe(false);
    expect(await chainOf(ctx, 18, 19)).toEqual(['Phòng Quản trị cơ sở vật chất']);
    await request(ctx.app).patch(`/api/approval-rules/${tt.id}`).set(ctx.admin.auth).send({ active: true });
    expect(await chainOf(ctx, 19, 20)).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Phòng Quản trị cơ sở vật chất']);
  });

  test('thêm quy tắc mới, ghi nhật ký; dữ liệu sai báo từng ô; mã trùng và đơn vị đăng ký bị từ chối', async () => {
    const ctx = setup();
    const ok = await request(ctx.app).post('/api/approval-rules').set(ctx.admin.auth).send(rule({ targetOrgId: TT }));
    expect([ok.status, ok.body.rule]).toEqual([201, expect.objectContaining({ code: 'BGH_TU_150', priority: 25, targetOrg: { id: TT, name: 'Trung tâm Hỗ trợ Sinh viên' }, active: true, condition: { minParticipants: 150 } })]);
    expect(ctx.db.audit.find((a) => a.action === 'APPROVAL_RULE_CREATED')).toMatchObject({ entityId: ok.body.rule.id });
    const dup = await request(ctx.app).post('/api/approval-rules').set(ctx.admin.auth).send(rule());
    expect(dup.body.error.details).toEqual([{ field: 'code', message: 'Mã quy tắc đã tồn tại.' }]);
    const bad = await request(ctx.app).post('/api/approval-rules').set(ctx.admin.auth).send({ code: 'sai ma', name: '', priority: 0, targetOrgId: 'x', active: 'co', condition: {} });
    expect(bad.body.error.details.map((d) => d.field)).toEqual(['code', 'name', 'priority', 'targetOrgId', 'active', 'condition']);
    const time = await request(ctx.app).post('/api/approval-rules').set(ctx.admin.auth).send(rule({ code: 'GIO_SAI', condition: { timeFrom: '20:00', timeTo: '19:00' } }));
    expect(time.body.error.details).toEqual([{ field: 'condition', message: 'Giờ bắt đầu phải trước giờ kết thúc.' }]);
    const unit = await request(ctx.app).post('/api/approval-rules').set(ctx.admin.auth).send(rule({ code: 'KHOA', targetOrgId: CNTT }));
    expect(unit.body.error.details).toEqual([{ field: 'targetOrgId', message: 'Đơn vị xử lý phải là đơn vị duyệt đang hoạt động.' }]);
    expect((await request(ctx.app).patch('/api/approval-rules/khong-co').set(ctx.admin.auth).send({ active: false })).status).toBe(404);
  });
});

describe('cảnh báo khoảng giờ chưa có quy tắc (FR-16)', () => {
  test('danh sách quy tắc kèm khoảng giờ chưa phủ; tắt quy tắc buổi tối thì báo 18:00 đến 21:30', async () => {
    const ctx = setup();
    const list = () => request(ctx.app).get('/api/approval-rules').set(ctx.admin.auth);
    expect((await list()).body.uncovered).toEqual([]);
    const tt = (await list()).body.items.find((r) => r.code === 'TTHTSV_BUOI_TOI');
    expect((await request(ctx.app).patch(`/api/approval-rules/${tt.id}`).set(ctx.admin.auth).send({ active: false })).status).toBe(200);
    expect((await list()).body.uncovered).toEqual([{ from: '18:00', to: '21:30' }]);
  });
});

describe('BR-02: quản trị viên đổi số ngày làm việc phải gửi trước', () => {
  test('mặc định 3; đổi thành 10 thì phiếu gửi trước 5 ngày làm việc bị chặn với thông báo theo giá trị mới; có nhật ký', async () => {
    const ctx = setup();
    const get = () => request(ctx.app).get('/api/settings').set(ctx.admin.auth);
    expect((await get()).body).toEqual({ leadWorkdays: 3 });
    expect(await chainOf(ctx, 8, 10)).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    const res = await request(ctx.app).patch('/api/settings').set(ctx.admin.auth).send({ leadWorkdays: 10 });
    expect([res.status, res.body]).toEqual([200, { leadWorkdays: 10 }]);
    expect((await get()).body.leadWorkdays).toBe(10);
    expect(await chainOf(ctx, 13, 15)).toMatchObject({ code: 'LEAD_TIME_VIOLATION', message: 'Phải gửi yêu cầu trước giờ sử dụng ít nhất 10 ngày làm việc.' });
    expect(ctx.db.audit.find((a) => a.action === 'SETTING_UPDATED')).toMatchObject({ userId: ctx.admin.user.id, entityType: 'system_setting', before: { leadWorkdays: 3 }, after: { leadWorkdays: 10 } });
  });

  test('giá trị phải là số nguyên 0 đến 30; vai trò khác quản trị viên bị chặn', async () => {
    const ctx = setup();
    for (const bad of [-1, 31, 2.5, '5', null]) {
      const res = await request(ctx.app).patch('/api/settings').set(ctx.admin.auth).send({ leadWorkdays: bad });
      expect([res.status, res.body.error.details[0].field]).toEqual([400, 'leadWorkdays']);
    }
    for (const who of [ctx.requester, ctx.staff]) {
      expect((await request(ctx.app).get('/api/settings').set(who.auth)).status).toBe(403);
      expect((await request(ctx.app).patch('/api/settings').set(who.auth).send({ leadWorkdays: 5 })).status).toBe(403);
    }
  });
});
