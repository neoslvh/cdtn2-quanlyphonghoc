const { ApiError } = require('../errors');
const { isUuid } = require('../http');

// Tầng service: thông báo của chính người dùng (FR-14). Mỗi người chỉ thấy và đánh dấu thông báo của mình.
const toNotification = (n) => ({
  id: n.id,
  requestId: n.requestId,
  title: n.title,
  message: n.message,
  read: Boolean(n.readAt),
  createdAt: n.createdAt.toISOString(),
});

const EMAIL_BATCH = 50;
// Thư lỗi đủ số lần này thì thôi gửi (ví dụ địa chỉ email sai), để không chiếm chỗ của thông báo mới trong mỗi lượt quét.
const EMAIL_MAX_ATTEMPTS = 8;

/**
 * Gửi email cho các thông báo chưa gửi (FR-14): tiêu đề là tiêu đề thông báo, nội dung kèm đường dẫn tới phiếu nếu có appUrl.
 * Lỗi gửi một thư chỉ ghi log và để lần quét sau thử lại, tối đa EMAIL_MAX_ATTEMPTS lần; các thư khác vẫn gửi. Trả số thư đã gửi.
 */
async function sendPendingEmails(repo, mailer, { appUrl, clock = () => new Date(), log = console } = {}) {
  let sent = 0;
  for (const n of await repo.listUnsentEmails(EMAIL_BATCH, EMAIL_MAX_ATTEMPTS, clock())) {
    const link = appUrl && n.requestId ? `\n\nXem chi tiết: ${appUrl.replace(/\/$/, '')}/requests/${n.requestId}` : '';
    try {
      await mailer.send({ to: n.user.email, subject: n.title, text: `${n.message}${link}` });
    } catch (err) {
      log.error(`Gửi email thông báo ${n.id} lỗi:`, err.message);
      // Chờ 1, 2, 4... phút rồi mới gửi lại, để máy gửi thư sập ngắn hạn không đốt hết số lần thử.
      const next = new Date(clock().getTime() + 2 ** n.emailAttempts * 60 * 1000);
      // Lỗi ghi số lần thử chỉ ghi nhật ký, không làm dừng các thư còn lại trong lượt quét.
      await repo.markEmailFailed(n.id, next).catch((e) => log.error(`Ghi lần gửi lỗi của thông báo ${n.id} lỗi:`, e.message));
      continue;
    }
    if (await repo.markEmailed(n.id, clock())) sent++;
  }
  return sent;
}

function createNotificationService(repo) {
  return {
    /** Danh sách thông báo của người dùng, mới nhất trước, kèm số thông báo chưa đọc. Nhận unread='true' để chỉ lấy chưa đọc. */
    async list(user, { unread }, paging) {
      const { items, total, unread: unreadCount } = await repo.listNotifications({ userId: user.id, unread: unread === 'true', ...paging });
      return { items: items.map(toNotification), total, unread: unreadCount };
    },

    /** Đánh dấu một thông báo đã đọc. Thông báo của người khác trả NOT_FOUND. */
    async markRead(user, id) {
      const n = isUuid(id) ? await repo.markNotificationRead(user.id, id) : null;
      if (!n) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy thông báo.');
      return toNotification(n);
    },

    async markAllRead(user) {
      return { updated: await repo.markAllNotificationsRead(user.id) };
    },
  };
}

module.exports = { createNotificationService, toNotification, sendPendingEmails };
