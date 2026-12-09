const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../src/app');

const ORG = { id: 'org-1', name: 'Khoa Công nghệ thông tin', type: 'REQUESTER_UNIT', active: true };
const APPROVAL_ORG = { id: 'org-2', name: 'Phòng Đào tạo', type: 'APPROVAL_UNIT', active: true };

function fakeDb() {
  const orgs = [ORG, APPROVAL_ORG];
  const users = [];
  const withOrg = (u) => u && { ...u, organization: orgs.find((o) => o.id === u.organizationId) };
  return {
    users,
    countRooms: async () => 0,
    listOrganizations: async ({ all }) => orgs.filter((o) => o.active && (all || o.type === 'REQUESTER_UNIT')),
    findOrganization: async (id) => orgs.find((o) => o.id === id) || null,
    findUserByEmail: async (email) => withOrg(users.find((u) => u.email === email)) || null,
    findUserById: async (id) => withOrg(users.find((u) => u.id === id)) || null,
    createUser: async (data) => {
      const u = { id: `u-${users.length + 1}`, mustChangePassword: false, ...data };
      users.push(u);
      return u;
    },
    listUsers: async () => users.map(withOrg),
    updateUser: async (id, data) => {
      const u = users.find((x) => x.id === id);
      if (!u) return null;
      Object.assign(u, data);
      return withOrg(u);
    },
  };
}

// Đăng ký tự do đóng (mặc định), tài khoản do ADMIN cấp.
async function setup(opts = {}) {
  const db = fakeDb();
  const app = createApp({ db, bcryptRounds: 4, ...opts });
  const addUser = async (over) =>
    db.createUser({
      organizationId: ORG.id,
      fullName: 'Nguyễn Văn A',
      email: 'a@vlu.edu.vn',
      passwordHash: await bcrypt.hash('Matkhau123', 4),
      role: 'REQUESTER',
      status: 'ACTIVE',
      ...over,
    });
  const login = (email, password = 'Matkhau123') => request(app).post('/api/auth/login').send({ email, password });
  await addUser({ email: 'admin@vlu.edu.vn', role: 'ADMIN' });
  const token = (await login('admin@vlu.edu.vn')).body.token;
  return { db, app, addUser, login, token };
}

const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const newUser = { fullName: ' Phạm Văn D ', email: 'D@vlu.edu.vn', organizationId: APPROVAL_ORG.id, role: 'APPROVER' };

test('mặc định đóng đăng ký tự do', async () => {
  const { app } = await setup();
  const body = { fullName: 'Trần B', email: 'b@vlu.edu.vn', password: 'Matkhau123', organizationId: ORG.id };
  expect((await request(app).post('/api/auth/register').send(body)).status).toBe(404);
  expect((await request(app).get('/api/organizations')).status).toBe(401);
  expect((await request(app).get('/api/auth/config')).body).toEqual({ selfRegistration: false });
});

test('admin tạo tài khoản: ACTIVE, mật khẩu tạm đạt quy tắc, đăng nhập được và bị bắt đổi mật khẩu', async () => {
  const { app, token, login } = await setup();
  const res = await request(app).post('/api/users').set(bearer(token)).send(newUser);
  expect(res.status).toBe(201);
  expect(res.body.user).toMatchObject({ email: 'd@vlu.edu.vn', fullName: 'Phạm Văn D', role: 'APPROVER', status: 'ACTIVE', mustChangePassword: true, organization: { id: APPROVAL_ORG.id } });
  expect(res.body.temporaryPassword).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{12}$/);
  expect(JSON.stringify(res.body.user)).not.toMatch(/hash/i);
  const l = await login('d@vlu.edu.vn', res.body.temporaryPassword);
  expect(l.status).toBe(200);
  expect(l.body.user.mustChangePassword).toBe(true);
});

test('tạo tài khoản: chỉ ADMIN, kiểm tra dữ liệu, chống trùng email', async () => {
  const { app, token, addUser, login } = await setup();
  await addUser({ email: 'u@vlu.edu.vn' });
  const user = (await login('u@vlu.edu.vn')).body.token;
  expect((await request(app).post('/api/users').set(bearer(user)).send(newUser)).status).toBe(403);
  expect((await request(app).post('/api/users').send(newUser)).status).toBe(401);
  const bad = await request(app).post('/api/users').set(bearer(token)).send({ fullName: 'A', email: 'x', role: 'ROOT', organizationId: '' });
  expect(bad.body.error.details.map((d) => d.field).sort()).toEqual(['email', 'fullName', 'organizationId', 'role']);
  expect((await request(app).post('/api/users').set(bearer(token)).send({ ...newUser, organizationId: 'khong-co' })).status).toBe(400);
  await request(app).post('/api/users').set(bearer(token)).send(newUser);
  expect((await request(app).post('/api/users').set(bearer(token)).send(newUser)).status).toBe(409);
});

test('tài khoản bị bắt đổi mật khẩu chỉ gọi được me, logout và change-password', async () => {
  const { app, token, login } = await setup();
  const { temporaryPassword } = (await request(app).post('/api/users').set(bearer(token)).send(newUser)).body;
  const t = (await login('d@vlu.edu.vn', temporaryPassword)).body.token;
  expect((await request(app).get('/api/auth/me').set(bearer(t))).status).toBe(200);
  const blocked = await request(app).get('/api/users').set(bearer(t));
  expect(blocked.status).toBe(403);
  expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
  expect((await request(app).post('/api/auth/logout').set(bearer(t))).status).toBe(204);
});

test('đổi mật khẩu: từ chối sai mật khẩu cũ, mật khẩu yếu, trùng mật khẩu cũ; thành công thì gỡ cờ và dùng mật khẩu mới', async () => {
  const { app, token, login } = await setup();
  const { temporaryPassword } = (await request(app).post('/api/users').set(bearer(token)).send(newUser)).body;
  const t = (await login('d@vlu.edu.vn', temporaryPassword)).body.token;
  const change = (body) => request(app).post('/api/auth/change-password').set(bearer(t)).send(body);
  expect((await change({ currentPassword: 'sai-roi-nhe1', newPassword: 'MatKhauMoi99' })).status).toBe(400);
  expect((await change({ currentPassword: temporaryPassword, newPassword: 'ngan' })).status).toBe(400);
  expect((await change({ currentPassword: temporaryPassword, newPassword: temporaryPassword })).status).toBe(400);
  const ok = await change({ currentPassword: temporaryPassword, newPassword: 'MatKhauMoi99' });
  expect(ok.status).toBe(200);
  expect(ok.body.user.mustChangePassword).toBe(false);
  expect((await request(app).get('/api/organizations?scope=all').set(bearer(ok.body.token))).status).toBe(200); // token mới hết bị chặn
  expect((await login('d@vlu.edu.vn', temporaryPassword)).status).toBe(401);
  expect((await login('d@vlu.edu.vn', 'MatKhauMoi99')).body.user.mustChangePassword).toBe(false);
});

test('admin đặt lại mật khẩu: mật khẩu cũ mất hiệu lực, người dùng bị bắt đổi lại', async () => {
  const { app, token, addUser, login } = await setup();
  const u = await addUser({ email: 'u@vlu.edu.vn' });
  const res = await request(app).patch(`/api/users/${u.id}`).set(bearer(token)).send({ resetPassword: true });
  expect(res.status).toBe(200);
  expect(res.body.user.mustChangePassword).toBe(true);
  expect((await login('u@vlu.edu.vn')).status).toBe(401);
  expect((await login('u@vlu.edu.vn', res.body.temporaryPassword)).body.user.mustChangePassword).toBe(true);
});

test('mật khẩu tạm hết hạn sau 72 giờ; đã đổi mật khẩu thì không còn hạn', async () => {
  const { app, db, token, login } = await setup();
  const res = await request(app).post('/api/users').set(bearer(token)).send(newUser);
  const u = db.users.find((x) => x.id === res.body.user.id);
  const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000);
  u.passwordChangedAt = hoursAgo(71);
  expect((await login('d@vlu.edu.vn', res.body.temporaryPassword)).status).toBe(200);
  u.passwordChangedAt = hoursAgo(73);
  const expired = await login('d@vlu.edu.vn', res.body.temporaryPassword);
  expect(expired.status).toBe(403);
  expect(expired.body.error.code).toBe('TEMP_PASSWORD_EXPIRED');
  expect((await login('d@vlu.edu.vn', 'SaiMatKhau1')).status).toBe(401);
  Object.assign(u, { mustChangePassword: false, passwordHash: await bcrypt.hash('Matkhau123', 4) });
  expect((await login('d@vlu.edu.vn')).status).toBe(200);
});

test('mật khẩu tạm do đặt lại cũng hết hạn sau 72 giờ; tài khoản cũ chưa có mốc thì tính từ ngày tạo', async () => {
  const { app, token, addUser, login } = await setup();
  const u = await addUser({ email: 'u@vlu.edu.vn' });
  const res = await request(app).patch(`/api/users/${u.id}`).set(bearer(token)).send({ resetPassword: true });
  u.passwordChangedAt = new Date(Date.now() - 73 * 3600 * 1000);
  expect((await login('u@vlu.edu.vn', res.body.temporaryPassword)).body.error.code).toBe('TEMP_PASSWORD_EXPIRED');
  await addUser({ email: 'cu@vlu.edu.vn', mustChangePassword: true, createdAt: new Date(Date.now() - 73 * 3600 * 1000) });
  expect((await login('cu@vlu.edu.vn')).body.error.code).toBe('TEMP_PASSWORD_EXPIRED');
  await addUser({ email: 'moi@vlu.edu.vn', mustChangePassword: true, createdAt: new Date() });
  expect((await login('moi@vlu.edu.vn')).status).toBe(200);
});

test('admin tự đặt lại mật khẩu và sửa tên được, nhưng không tự khóa hoặc đổi vai trò mình', async () => {
  const { app, db, token } = await setup();
  const self = db.users[0].id;
  expect((await request(app).patch(`/api/users/${self}`).set(bearer(token)).send({ fullName: 'Tên Mới' })).body.user.fullName).toBe('Tên Mới');
  expect((await request(app).patch(`/api/users/${self}`).set(bearer(token)).send({ status: 'LOCKED' })).status).toBe(409);
  expect((await request(app).patch(`/api/users/${self}`).set(bearer(token)).send({ resetPassword: true })).status).toBe(200);
});

test('GET /api/organizations?scope=all trả mọi đơn vị cho người đã đăng nhập', async () => {
  const { app, token } = await setup();
  const res = await request(app).get('/api/organizations?scope=all').set(bearer(token));
  expect(res.body.items.map((o) => o.id).sort()).toEqual([ORG.id, APPROVAL_ORG.id]);
});

// Gửi mật khẩu tạm qua email cho người được cấp tài khoản hoặc được đặt lại mật khẩu. Thư gửi ngay, không lưu mật khẩu
// vào bảng thông báo. Gửi lỗi hoặc quá lâu thì tài khoản vẫn được tạo, emailSent = false để quản trị viên tự chuyển mật khẩu.
function fakeMailer(impl = async () => {}) {
  const sent = [];
  return { sent, send: async (m) => { sent.push(m); return impl(m); } };
}

describe('email mật khẩu tạm', () => {
  test('tạo tài khoản: gửi thư cho đúng người, kèm email đăng nhập, mật khẩu tạm, đường dẫn và lời nhắc đổi mật khẩu', async () => {
    const mailer = fakeMailer();
    const { app, token } = await setup({ mailer, appUrl: 'https://qlphong.example/' });
    const res = await request(app).post('/api/users').set(bearer(token)).send(newUser);
    expect([res.status, res.body.emailSent]).toEqual([201, true]);
    expect(mailer.sent).toHaveLength(1);
    const [m] = mailer.sent;
    expect(m.to).toBe('d@vlu.edu.vn');
    expect(m.subject).toBe('Tài khoản Hệ thống quản lý phòng học');
    expect(m.text).toContain('Phạm Văn D');
    expect(m.text).toContain('d@vlu.edu.vn');
    expect(m.text).toContain(res.body.temporaryPassword);
    expect(m.text).toContain('https://qlphong.example/login');
    expect(m.text).toContain('đổi mật khẩu');
  });

  test('gửi lỗi hoặc quá thời gian chờ: tài khoản vẫn được tạo, emailSent = false', async () => {
    const failing = await setup({ mailer: fakeMailer(async () => { throw new Error('SMTP từ chối'); }) });
    const res = await request(failing.app).post('/api/users').set(bearer(failing.token)).send(newUser);
    expect([res.status, res.body.emailSent, failing.db.users.length]).toEqual([201, false, 2]);
    expect(res.body.temporaryPassword).toBeTruthy();

    const slow = await setup({ mailer: fakeMailer(() => new Promise(() => {})), mailTimeoutMs: 50 });
    const r2 = await request(slow.app).post('/api/users').set(bearer(slow.token)).send(newUser);
    expect([r2.status, r2.body.emailSent]).toEqual([201, false]);
  });

  test('máy chủ chưa cấu hình thư: không gửi, emailSent = false', async () => {
    const { app, token } = await setup();
    const res = await request(app).post('/api/users').set(bearer(token)).send(newUser);
    expect([res.status, res.body.emailSent]).toEqual([201, false]);
  });

  test('đặt lại mật khẩu cũng gửi mật khẩu tạm mới; sửa tên, khóa tài khoản thì không gửi thư', async () => {
    const mailer = fakeMailer();
    const { app, token, addUser } = await setup({ mailer });
    const u = await addUser({ email: 'u@vlu.edu.vn' });
    expect((await request(app).patch(`/api/users/${u.id}`).set(bearer(token)).send({ fullName: 'Tên Khác' })).body.emailSent).toBeUndefined();
    const res = await request(app).patch(`/api/users/${u.id}`).set(bearer(token)).send({ resetPassword: true });
    expect([res.status, res.body.emailSent]).toEqual([200, true]);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toBe('u@vlu.edu.vn');
    expect(mailer.sent[0].subject).toBe('Đặt lại mật khẩu Hệ thống quản lý phòng học');
    expect(mailer.sent[0].text).toContain(res.body.temporaryPassword);
  });
});
