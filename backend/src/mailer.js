const nodemailer = require('nodemailer');

/**
 * Bộ gửi email cho thông báo (FR-14). Cấu hình bằng SMTP_URL (ví dụ smtps://tai-khoan:mat-khau@smtp.example.com:465)
 * và MAIL_FROM (địa chỉ người gửi). Thiếu SMTP_URL thì trả null: hệ thống chỉ thông báo trên giao diện, không gửi email.
 */
function createMailer(env = process.env) {
  if (!env.SMTP_URL) return null;
  // Thời gian chờ đặt ngay ở kết nối, ngắn hơn mức chờ của API, để kết nối treo bị đóng hẳn thay vì gửi muộn sau khi API đã trả lời.
  const transport = nodemailer.createTransport(env.SMTP_URL, { connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000 });
  const from = env.MAIL_FROM || 'Hệ thống quản lý phòng học <no-reply@qlphong.local>';
  return { send: ({ to, subject, text }) => transport.sendMail({ from, to, subject, text }) };
}

module.exports = { createMailer };
