// FR-14: gửi email cho thông báo khi có cấu hình SMTP. Dùng bộ gửi giả nên không gửi thư thật.
const { createMailer } = require('../../src/mailer');
const { sendPendingEmails, retryDelayMs } = require('../../src/services/notificationService');
const { fakeDb, login } = require('../helpers');

const notify = (db, userId, over = {}) => {
  const n = { id: `n-${db.notifications.length + 1}`, userId, requestId: 'req-1', title: 'Yêu cầu sử dụng phòng đã được duyệt', message: 'Yêu cầu REQ-001 đã được duyệt.', readAt: null, emailedAt: null, createdAt: new Date(), ...over };
  db.notifications.push(n);
  return n;
};

describe('FR-14 gửi email thông báo', () => {
  test('không có SMTP_URL thì không tạo bộ gửi; có thì tạo', () => {
    expect(createMailer({})).toBeNull();
    expect(createMailer({ SMTP_URL: 'smtp://localhost:2525' })).toHaveProperty('send');
  });

  test('gửi mỗi thông báo một thư tới email người nhận, kèm đường dẫn tới phiếu; lần quét sau không gửi lại', async () => {
    const db = fakeDb();
    const sv = login(db, 'REQUESTER');
    notify(db, sv.user.id);
    notify(db, sv.user.id, { requestId: null, title: 'Thông báo chung', message: 'Nội dung' });
    const sent = [];
    const mailer = { send: async (m) => { sent.push(m); } };
    expect(await sendPendingEmails(db, mailer, { appUrl: 'https://qlphong.example/' })).toBe(2);
    expect(sent).toEqual([
      { to: sv.user.email, subject: 'Yêu cầu sử dụng phòng đã được duyệt', text: 'Yêu cầu REQ-001 đã được duyệt.\n\nXem chi tiết: https://qlphong.example/requests/req-1' },
      { to: sv.user.email, subject: 'Thông báo chung', text: 'Nội dung' },
    ]);
    expect(db.notifications.every((n) => n.emailedAt)).toBe(true);
    expect(await sendPendingEmails(db, mailer, {})).toBe(0);
  });

  test('thư lỗi thì để lần sau gửi lại, thư khác vẫn gửi; tài khoản bị khóa không nhận email', async () => {
    const db = fakeDb();
    const a = login(db, 'REQUESTER');
    const b = login(db, 'REQUESTER');
    const locked = login(db, 'REQUESTER');
    locked.user.status = 'LOCKED';
    const fail = notify(db, a.user.id);
    notify(db, b.user.id);
    notify(db, locked.user.id);
    const log = { error: jest.fn() };
    const mailer = { send: async (m) => { if (m.to === a.user.email) throw new Error('Hộp thư đầy'); } };
    expect(await sendPendingEmails(db, mailer, { log })).toBe(1);
    expect(log.error).toHaveBeenCalledWith(`Gửi email thông báo ${fail.id} lỗi:`, 'Hộp thư đầy');
    expect(fail.emailedAt).toBeNull();
    expect(db.notifications.find((n) => n.userId === locked.user.id).emailedAt).toBeNull();
    const ok = { send: async () => {} };
    const later = new Date(Date.now() + 60 * 1000);
    expect(await sendPendingEmails(db, ok, { log, clock: () => later })).toBe(1);
    expect(fail.emailedAt).not.toBeNull();
  });

  test('thư lỗi 8 lần thì thôi gửi, 50 thư lỗi không chặn thông báo mới phía sau', async () => {
    const db = fakeDb();
    const bad = login(db, 'REQUESTER');
    const good = login(db, 'REQUESTER');
    for (let i = 0; i < 50; i++) notify(db, bad.user.id);
    const fresh = notify(db, good.user.id);
    const tries = { bad: 0 };
    const mailer = { send: async (m) => { if (m.to === bad.user.email) { tries.bad++; throw new Error('Địa chỉ không tồn tại'); } } };
    const log = { error: () => {} };
    const t0 = Date.now();
    // Mỗi lượt quét cách nhau 3 giờ, đủ lâu hơn mọi khoảng chờ giữa hai lần thử.
    for (let sweep = 0; sweep < 10; sweep++) await sendPendingEmails(db, mailer, { log, clock: () => new Date(t0 + sweep * 3 * 3600 * 1000) });
    expect(fresh.emailedAt).not.toBeNull();
    expect(tries.bad).toBe(50 * 8);
  });

  test('thư lỗi được gửi lại sau khoảng chờ tăng dần 1, 2, 4 phút, để máy gửi thư sập ngắn hạn không làm mất thư', async () => {
    const db = fakeDb();
    const sv = login(db, 'REQUESTER');
    const n = notify(db, sv.user.id);
    let down = true;
    let tries = 0;
    const mailer = { send: async () => { tries++; if (down) throw new Error('Máy gửi thư không phản hồi'); } };
    const log = { error: () => {} };
    const t0 = Date.now();
    const at = (min) => ({ log, clock: () => new Date(t0 + min * 60 * 1000) });
    await sendPendingEmails(db, mailer, at(0));
    await sendPendingEmails(db, mailer, at(0.5));
    expect(tries).toBe(1);
    await sendPendingEmails(db, mailer, at(1));
    expect(tries).toBe(2);
    await sendPendingEmails(db, mailer, at(2));
    expect(tries).toBe(2);
    down = false;
    await sendPendingEmails(db, mailer, at(3));
    expect([tries, n.emailedAt]).toEqual([3, new Date(t0 + 3 * 60 * 1000)]);
  });

  test('ghi số lần thử lỗi cũng không làm dừng lượt quét, các thư sau vẫn gửi', async () => {
    const db = fakeDb();
    const a = login(db, 'REQUESTER');
    const b = login(db, 'REQUESTER');
    notify(db, a.user.id);
    const second = notify(db, b.user.id);
    db.markEmailFailed = async () => { throw new Error('Mất kết nối cơ sở dữ liệu'); };
    const log = { error: jest.fn() };
    const mailer = { send: async (m) => { if (m.to === a.user.email) throw new Error('Hộp thư đầy'); } };
    expect(await sendPendingEmails(db, mailer, { log })).toBe(1);
    expect(second.emailedAt).not.toBeNull();
    expect(log.error).toHaveBeenCalledTimes(2);
  });

  test('khoảng chờ gửi lại gấp đôi sau mỗi lần lỗi nhưng không quá 1 giờ', () => {
    expect([0, 1, 2, 5, 6, 7, 20].map(retryDelayMs)).toEqual([1, 2, 4, 32, 60, 60, 60].map((m) => m * 60 * 1000));
  });
});
