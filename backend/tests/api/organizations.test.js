const request = require('supertest');
const { createApp } = require('../../src/app');
const { fakeDb, login, fakeStorage } = require('../helpers');

// Quản trị viên quản lý danh mục đơn vị (thêm, sửa, ngừng hoạt động, xóa khi chưa dùng).
const CNTT = '00000000-0000-4000-9000-0000000000a1';
const PDT = '00000000-0000-4000-9000-0000000000a2';
const BGH = '00000000-0000-4000-9000-0000000000a3';
const CSVC = '00000000-0000-4000-9000-0000000000a4';
const TT = '00000000-0000-4000-9000-0000000000a5';

function setup() {
  const db = fakeDb();
  const app = createApp({ db, storage: fakeStorage() });
  return { db, app, admin: login(db, 'ADMIN') };
}
const unit = (over = {}) => ({ name: 'Khoa Luật', type: 'REQUESTER_UNIT', managesSchedule: false, active: true, ...over });

describe('Quản lý đơn vị', () => {
  test('quản trị viên thêm, sửa, ngừng hoạt động đơn vị; danh sách quản trị có cả đơn vị ngừng hoạt động; mỗi thay đổi ghi nhật ký', async () => {
    const { db, app, admin } = setup();
    const created = await request(app).post('/api/organizations').set(admin.auth).send(unit({ name: '  Khoa Luật  ' }));
    expect(created.status).toBe(201);
    expect(created.body.organization).toMatchObject({ name: 'Khoa Luật', type: 'REQUESTER_UNIT', managesSchedule: false, active: true, inUse: false });
    const id = created.body.organization.id;

    const renamed = await request(app).patch(`/api/organizations/${id}`).set(admin.auth).send({ name: 'Khoa Luật Kinh tế' });
    expect(renamed.body.organization).toMatchObject({ name: 'Khoa Luật Kinh tế', type: 'REQUESTER_UNIT', active: true });
    await request(app).patch(`/api/organizations/${id}`).set(admin.auth).send({ active: false }).expect(200);

    const all = await request(app).get('/api/admin/organizations').set(admin.auth);
    expect(all.body.items.find((o) => o.id === id)).toMatchObject({ active: false });
    const pub = await request(app).get('/api/organizations').set(admin.auth);
    expect(pub.body.items.some((o) => o.id === id)).toBe(false);

    expect(db.audit.filter((a) => a.entityType === 'organization' && a.entityId === id).map((a) => a.action)).toEqual([
      'ORGANIZATION_CREATED',
      'ORGANIZATION_UPDATED',
      'ORGANIZATION_UPDATED',
    ]);
  });

  test('chỉ quản trị viên được quản lý đơn vị', async () => {
    const { db, app } = setup();
    const approver = login(db, 'APPROVER', PDT);
    await request(app).get('/api/admin/organizations').set(approver.auth).expect(403);
    await request(app).post('/api/organizations').set(approver.auth).send(unit()).expect(403);
    await request(app).patch(`/api/organizations/${CNTT}`).set(approver.auth).send({ active: false }).expect(403);
    await request(app).delete(`/api/organizations/${CNTT}`).set(approver.auth).expect(403);
  });

  test('dữ liệu sai hoặc tên trùng (không phân biệt hoa thường) trả VALIDATION_ERROR', async () => {
    const { app, admin } = setup();
    const bad = await request(app).post('/api/organizations').set(admin.auth).send({ name: ' ', type: 'KHAC', managesSchedule: 'x', active: 1 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d) => d.field).sort()).toEqual(['active', 'managesSchedule', 'name', 'type']);
    const dup = await request(app).post('/api/organizations').set(admin.auth).send(unit({ name: 'phòng đào tạo' }));
    expect(dup.status).toBe(400);
    expect(dup.body.error.details).toEqual([{ field: 'name', message: 'Tên đơn vị đã tồn tại.' }]);
    await request(app).patch('/api/organizations/khong-co').set(admin.auth).send({ active: false }).expect(404);
  });

  test('xóa được đơn vị chưa dùng; đơn vị đã có người dùng hoặc phiếu thì phải ngừng hoạt động thay vì xóa', async () => {
    const { db, app, admin } = setup();
    const id = (await request(app).post('/api/organizations').set(admin.auth).send(unit())).body.organization.id;
    await request(app).delete(`/api/organizations/${id}`).set(admin.auth).expect(204);
    expect(db.audit.some((a) => a.action === 'ORGANIZATION_DELETED' && a.entityId === id)).toBe(true);
    const used = await request(app).delete(`/api/organizations/${CNTT}`).set(admin.auth);
    expect(used.status).toBe(409);
    expect(used.body.error.code).toBe('ORGANIZATION_IN_USE');
  });

  test('đơn vị đã dùng không đổi được loại; không ngừng được đơn vị cơ sở vật chất cuối cùng hay đơn vị đang nhận quy tắc duyệt bật', async () => {
    const { app, admin } = setup();
    const type = await request(app).patch(`/api/organizations/${CNTT}`).set(admin.auth).send({ type: 'APPROVAL_UNIT' });
    expect(type.status).toBe(400);
    expect(type.body.error.details[0].field).toBe('type');
    const lastFacility = await request(app).patch(`/api/organizations/${CSVC}`).set(admin.auth).send({ active: false });
    expect(lastFacility.status).toBe(400);
    expect(lastFacility.body.error.details[0].field).toBe('active');
    const ruleTarget = await request(app).patch(`/api/organizations/${TT}`).set(admin.auth).send({ active: false });
    expect(ruleTarget.status).toBe(400);
    expect(ruleTarget.body.error.details[0].message).toMatch('quy tắc duyệt');
    // Ban Giám hiệu cũng đang nhận quy tắc từ 200 người.
    await request(app).patch(`/api/organizations/${BGH}`).set(admin.auth).send({ active: false }).expect(400);
  });

  test('quyền nhập lịch học theo cờ "quản lý lịch học" của đơn vị, không theo tên: đổi tên vẫn giữ quyền, bật cờ cho đơn vị khác thì có quyền', async () => {
    const { db, app, admin } = setup();
    const pdt = login(db, 'APPROVER', PDT);
    const tt = login(db, 'APPROVER', TT);
    await request(app).patch(`/api/organizations/${PDT}`).set(admin.auth).send({ name: 'Phòng Đào tạo và Khảo thí' }).expect(200);
    await request(app).get('/api/class-schedule/imports').set(pdt.auth).expect(200);
    await request(app).get('/api/class-schedule/imports').set(tt.auth).expect(403);
    await request(app).patch(`/api/organizations/${TT}`).set(admin.auth).send({ managesSchedule: true }).expect(200);
    await request(app).get('/api/class-schedule/imports').set(tt.auth).expect(200);
    const me = await request(app).get('/api/auth/me').set(tt.auth);
    expect(me.body.user.organization.managesSchedule).toBe(true);
  });

  test('đơn vị ngừng hoạt động thì người duyệt của đơn vị mất quyền lịch học dù cờ còn bật', async () => {
    const { db, app, admin } = setup();
    const tt = login(db, 'APPROVER', TT);
    await request(app).patch(`/api/organizations/${TT}`).set(admin.auth).send({ managesSchedule: true }).expect(200);
    await request(app).get('/api/class-schedule/imports').set(tt.auth).expect(200);
    db.rules.forEach((r) => { if (r.targetOrgId === TT) r.active = false; });
    await request(app).patch(`/api/organizations/${TT}`).set(admin.auth).send({ active: false }).expect(200);
    await request(app).get('/api/class-schedule/imports').set(tt.auth).expect(403);
  });

  test('sửa đơn vị đọc lại dữ liệu sau khi giữ khóa: thay đổi của quản trị viên khác vừa lưu không bị ghi đè, nhật ký đúng giá trị trước', async () => {
    const { db, app, admin } = setup();
    const id = (await request(app).post('/api/organizations').set(admin.auth).send(unit())).body.organization.id;
    // Giả lập quản trị viên khác đổi tên đúng lúc yêu cầu này đang chờ khóa.
    const tx = db.organizationTx;
    db.organizationTx = async function (fn) {
      await db.updateOrganization(id, { name: 'Khoa Luật Quốc tế' }, () => ({ action: 'ORGANIZATION_UPDATED', entityType: 'organization', entityId: id }));
      db.organizationTx = tx;
      return tx.call(this, fn);
    };
    const res = await request(app).patch(`/api/organizations/${id}`).set(admin.auth).send({ managesSchedule: true });
    expect(res.body.organization).toMatchObject({ name: 'Khoa Luật Quốc tế', managesSchedule: true });
    expect(db.audit.filter((a) => a.entityId === id).pop().before).toMatchObject({ name: 'Khoa Luật Quốc tế', managesSchedule: false });
  });
});
