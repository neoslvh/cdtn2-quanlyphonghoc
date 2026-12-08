const { PrismaClient } = require('@prisma/client');
const { createApp } = require('./app');
const { createDb } = require('./repositories');
const { createDiskStorage } = require('./storage');
const { createAvailabilityService } = require('./services/availabilityService');
const { createMailer } = require('./mailer');
const { createFacilityService } = require('./services/facilityService');
const { sendPendingEmails } = require('./services/notificationService');
const { createRequestService } = require('./services/requestService');

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 16) {
  console.error('Thiếu JWT_SECRET (tối thiểu 16 ký tự). Xem backend/.env.example.');
  process.exit(1);
}

const db = createDb(new PrismaClient());

// BR-07: mỗi phút tự hủy các yêu cầu chờ duyệt đã đến giờ bắt đầu. Lỗi một lần quét chỉ ghi log, lần sau quét lại.
const requests = createRequestService({ repo: db, availability: createAvailabilityService(db), storage: null });
const expire = () => requests.cancelOverdue().then((n) => n && console.log(`Đã tự hủy ${n} yêu cầu quá giờ chưa duyệt xong`)).catch((err) => console.error('Quét yêu cầu hết hạn lỗi:', err.message));
expire();
setInterval(expire, 60 * 1000).unref();

// Mỗi phút nhắc nhân viên cơ sở vật chất các phòng đã quá giờ kết thúc mà chưa nhận trả, mỗi phiếu một lần.
const facility = createFacilityService({ repo: db, storage: null });
const overdue = () => facility.notifyOverdueReturns().then((n) => n && console.log(`Đã nhắc ${n} phòng chưa nhận trả`)).catch((err) => console.error('Quét phòng chưa nhận trả lỗi:', err.message));
overdue();
setInterval(overdue, 60 * 1000).unref();

// FR-14: khi có SMTP_URL, mỗi phút gửi email cho các thông báo mới. Không cấu hình thì chỉ thông báo trên giao diện.
const mailer = createMailer();
const appUrl = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
if (mailer) {
  const mail = () => sendPendingEmails(db, mailer, { appUrl }).then((n) => n && console.log(`Đã gửi ${n} email thông báo`)).catch((err) => console.error('Gửi email thông báo lỗi:', err.message));
  mail();
  setInterval(mail, 60 * 1000).unref();
} else {
  console.log('Chưa cấu hình SMTP_URL: thông báo chỉ hiện trên hệ thống, không gửi email.');
}

const port = Number(process.env.PORT) || 3000;
// Mặc định đóng đăng ký tự do, tài khoản do quản trị viên cấp theo SRS (FR-01, US-17). Đặt ALLOW_SELF_REGISTRATION=true để mở.
createApp({ db, jwtSecret, allowRegistration: process.env.ALLOW_SELF_REGISTRATION === 'true', mailer, appUrl, storage: createDiskStorage(process.env.UPLOAD_DIR || './uploads') }).listen(port, () => {
  console.log(`API đang chạy tại http://localhost:${port}`);
});
