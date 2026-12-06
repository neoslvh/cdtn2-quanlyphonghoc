const path = require('path');
const { ApiError } = require('../errors');
const { isUuid, validation } = require('../http');
const { qrSvg, tokenOf } = require('../qr');
const { fmtVN } = require('../timeVN');
const { matchesSignature, reqCode, toRequest } = require('./requestService');

// Tầng service: mã QR (FR-05, SCRUM-10), check-in (FR-18, SCRUM-23), báo hỏng (FR-19, SCRUM-24).

// Check-in sớm nhất 15 phút trước giờ bắt đầu để kịp nhận phòng, muộn nhất đến giờ kết thúc.
const CHECKIN_EARLY_MS = 15 * 60 * 1000;
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg'];
const MAX_DESCRIPTION = 2000;
const INCIDENT_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED'];
const MAX_NOTE = 1000;
// Ảnh chụp tình trạng một thiết bị tại thời điểm bàn giao hoặc nhận trả, lưu vào biên bản.
const snapshot = (e) => ({ assetCode: e.assetCode, name: e.name, equipmentType: e.equipmentType, status: e.status });
const noteOf = (v) => {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string' || v.trim().length > MAX_NOTE) throw validation([{ field: 'conditionNote', message: `Ghi chú tình trạng tối đa ${MAX_NOTE} ký tự.` }]);
  return v.trim() || null;
};

const toEquipment = (e) => ({ id: e.id, assetCode: e.assetCode, name: e.name, equipmentType: e.equipmentType, status: e.status, qrToken: e.qrToken, room: e.room ? { id: e.room.id, code: e.room.code } : null });
const toQrRoom = (r) => ({ id: r.id, code: r.code, name: r.name, roomType: r.roomType, capacity: r.capacity, status: r.status });
const toIncident = (i) => ({
  id: i.id,
  createdAt: i.createdAt.toISOString(),
  description: i.description,
  imageName: i.imageName || null,
  status: i.status,
  reporterName: i.reporter.fullName,
  request: { id: i.request.id, code: reqCode(i.request.requestNo) },
  room: { code: i.request.room.code },
  equipment: { id: i.equipment.id, assetCode: i.equipment.assetCode, name: i.equipment.name },
  ticket: i.ticket ? { id: i.ticket.id, status: i.ticket.status, note: i.ticket.note || null } : null,
});
const toTicket = (t) => ({ id: t.id, incidentId: t.incidentId, equipmentId: t.equipmentId, status: t.status, startedAt: t.startedAt ? t.startedAt.toISOString() : null, completedAt: t.completedAt ? t.completedAt.toISOString() : null, note: t.note || null });

const invalid = (message) => new ApiError(409, 'INVALID_STATE', message);
const notFound = (what) => new ApiError(404, 'NOT_FOUND', `Không tìm thấy ${what}.`);
// Quá giờ kết thúc bao lâu mà chưa nhận trả thì nhắc nhân viên cơ sở vật chất.
const RETURN_GRACE_MS = 15 * 60 * 1000;
const AFFECTED_TITLE = 'Phòng sắp sử dụng có thay đổi';

/**
 * Báo cho người đăng ký của các phiếu đã duyệt sắp dùng phòng khi phòng hoặc thiết bị trong phòng đổi tình trạng (FR-20).
 * what là câu mô tả thay đổi. Không tự hủy phiếu, Phòng Quản trị cơ sở vật chất liên hệ bố trí lại nếu cần.
 */
// Thông báo là phần phụ: lỗi gửi chỉ ghi log, không làm hỏng thao tác chính đã lưu (báo hỏng, sửa phòng, sửa thiết bị).
const notifyUpcoming = (repo, { roomId, now, excludeId, what }) =>
  repo
    .notifyUpcomingInRoom({
      roomId,
      now,
      excludeId,
      title: AFFECTED_TITLE,
      message: (r) => `${what} Yêu cầu ${reqCode(r.requestNo)} lúc ${fmtTime(r.startAt)} có thể bị ảnh hưởng, Phòng Quản trị cơ sở vật chất sẽ liên hệ nếu cần đổi phòng hoặc thiết bị.`,
    })
    .catch((err) => {
      console.error('Gửi thông báo phiếu sắp dùng phòng lỗi:', err.message);
      return 0;
    });

const fmtTime = fmtVN;

function createFacilityService({ repo, storage, clock = () => new Date() }) {
  // Phiếu của chính người đăng ký. Phiếu của người khác báo không tìm thấy để không lộ phiếu tồn tại.
  async function owned(user, id) {
    const r = isUuid(id) ? await repo.findRequest(id) : null;
    if (!r || r.requesterId !== user.id) throw notFound('yêu cầu');
    return r;
  }

  return {
    /** Ảnh QR của phòng, nội dung là đường dẫn {base}/qr/{token} để quét bằng camera là mở trang thông tin. */
    async roomQr(id, base) {
      const r = isUuid(id) ? await repo.findRoomQr(id) : null;
      if (!r) throw notFound('phòng');
      return qrSvg(`${base}/qr/${encodeURIComponent(r.qrToken)}`, r.code, r.qrToken);
    },

    async equipmentQr(id, base) {
      const e = isUuid(id) ? await repo.findEquipment(id) : null;
      if (!e) throw notFound('thiết bị');
      return qrSvg(`${base}/qr/${encodeURIComponent(e.qrToken)}`, e.assetCode, e.qrToken);
    },

    /** Thông tin tài nguyên ứng với mã QR, kể cả khi phòng ngừng sử dụng hay thiết bị hỏng (trạng thái trả đúng như hiện tại). */
    async resolveQr(raw) {
      const token = tokenOf(raw);
      const t = token ? await repo.findQrTarget(token) : null;
      if (!t) throw notFound('mã QR');
      return t.type === 'ROOM' ? { type: 'ROOM', room: toQrRoom(t.room) } : { type: 'EQUIPMENT', equipment: toEquipment(t.equipment) };
    },

    /** Thiết bị của một phòng, cho ô chọn thiết bị khi báo hỏng. */
    async roomEquipment(roomId) {
      return (await repo.listRoomEquipment(roomId)).map(toEquipment);
    },

    /**
     * Check-in bằng mã QR dán tại phòng. Chỉ phiếu đã duyệt của chính người đăng ký, đúng phòng, trong khung giờ
     * từ 15 phút trước giờ bắt đầu đến giờ kết thúc, mỗi phiếu một lần.
     * Lỗi: VALIDATION_ERROR, NOT_FOUND, INVALID_STATE (kèm lý do sai phòng, sai giờ, đã check-in).
     */
    async checkin(user, id, body) {
      const token = tokenOf((body || {}).qrToken);
      if (!token) throw validation([{ field: 'qrToken', message: 'Quét hoặc nhập mã QR dán tại phòng.' }]);
      const r = await owned(user, id);
      if (r.status !== 'APPROVED') throw invalid('Chỉ check-in được yêu cầu đã duyệt.');
      if (r.checkin) throw invalid('Yêu cầu này đã check-in.');
      // Thứ tự sử dụng phòng: bàn giao, check-in, (báo hỏng nếu có), nhận trả.
      if (!r.handover) throw invalid('Phòng chưa được bàn giao. Liên hệ nhân viên cơ sở vật chất nhận phòng rồi check-in.');
      if (r.handover.returnedAt) throw invalid('Phòng đã nhận trả nên không check-in được nữa.');
      const t = await repo.findQrTarget(token);
      if (!t || t.type !== 'ROOM' || t.room.id !== r.room.id) throw invalid(`Mã QR không phải của phòng ${r.room.code}.`);
      const now = clock();
      if (now.getTime() < r.startAt.getTime() - CHECKIN_EARLY_MS || now > r.endAt) {
        throw invalid(`Chỉ check-in được từ ${fmtTime(new Date(r.startAt.getTime() - CHECKIN_EARLY_MS))} đến ${fmtTime(r.endAt)}.`);
      }
      if (!(await repo.createCheckin({ requestId: r.id, userId: user.id, roomId: r.room.id, now }))) throw invalid('Yêu cầu này đã check-in.');
      return toRequest(await repo.findRequest(r.id));
    },

    /**
     * Báo hỏng thiết bị trong phòng của phiếu đã duyệt, trong thời gian dùng phòng: mô tả bắt buộc, ảnh PNG hoặc JPG
     * tùy chọn (tối đa 5 MB). Chỉ thiết bị đang Tốt; thiết bị chuyển BROKEN.
     * Lỗi: VALIDATION_ERROR, NOT_FOUND, INVALID_STATE, UNSUPPORTED_FILE_TYPE.
     */
    async reportIncident(user, body, file) {
      const b = body || {};
      const description = typeof b.description === 'string' ? b.description.trim() : '';
      const details = [];
      if (!isUuid(b.requestId)) details.push({ field: 'requestId', message: 'Chọn yêu cầu đang sử dụng phòng.' });
      if (!isUuid(b.equipmentId)) details.push({ field: 'equipmentId', message: 'Chọn thiết bị bị hỏng.' });
      if (!description) details.push({ field: 'description', message: 'Mô tả tình trạng hỏng.' });
      else if (description.length > MAX_DESCRIPTION) details.push({ field: 'description', message: `Mô tả tối đa ${MAX_DESCRIPTION} ký tự.` });
      if (details.length) throw validation(details);
      let ext = '';
      if (file) {
        ext = path.extname(file.originalname || '').toLowerCase();
        if (!IMAGE_EXTENSIONS.includes(ext) || !matchesSignature(ext, file.buffer)) throw new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'Ảnh minh chứng chỉ nhận PNG hoặc JPG.');
      }
      const r = await owned(user, b.requestId);
      if (r.status !== 'APPROVED') throw invalid('Chỉ báo hỏng trong yêu cầu đã duyệt.');
      // Báo hỏng sau khi đã check-in tại phòng và trước khi nhận trả, để biết thiết bị hỏng trong lượt dùng nào.
      if (!r.checkin) throw invalid('Cần check-in tại phòng trước khi báo hỏng thiết bị.');
      if (r.handover && r.handover.returnedAt) throw invalid('Phòng đã nhận trả nên không báo hỏng được nữa.');
      // Báo hỏng trong thời gian dùng phòng, cùng khung giờ với check-in.
      const now = clock();
      if (now.getTime() < r.startAt.getTime() - CHECKIN_EARLY_MS || now > r.endAt) {
        throw invalid(`Chỉ báo hỏng được trong thời gian sử dụng phòng, từ ${fmtTime(new Date(r.startAt.getTime() - CHECKIN_EARLY_MS))} đến ${fmtTime(r.endAt)}.`);
      }
      const e = await repo.findEquipment(b.equipmentId);
      if (!e || !e.room || e.room.id !== r.room.id) throw validation([{ field: 'equipmentId', message: `Thiết bị không thuộc phòng ${r.room.code}.` }]);
      // Thiết bị đã báo hỏng hoặc đang bảo trì thì không báo lại, tránh báo trùng và đổi sai trạng thái bảo trì.
      if (e.status !== 'GOOD') throw invalid(e.status === 'BROKEN' ? `Thiết bị ${e.assetCode} đã được báo hỏng và đang chờ xử lý.` : `Thiết bị ${e.assetCode} đang bảo trì.`);
      const imagePath = file ? await storage.save(file.buffer, ext) : null;
      let i;
      try {
        i = await repo.createIncident({ requestId: r.id, equipmentId: e.id, reportedBy: user.id, description, imagePath, imageName: file ? path.basename(file.originalname).slice(0, 255) : null, now });
        // null: thiết bị vừa bị người khác báo hỏng giữa lúc kiểm tra và lúc ghi.
        if (!i) throw invalid(`Thiết bị ${e.assetCode} đã được báo hỏng và đang chờ xử lý.`);
      } catch (err) {
        if (imagePath && storage.remove) await storage.remove(imagePath);
        throw err;
      }
      await notifyUpcoming(repo, { roomId: r.room.id, now, excludeId: r.id, what: `Thiết bị ${e.assetCode} (${e.name}) ở phòng ${r.room.code} vừa được báo hỏng.` });
      return toIncident(i);
    },

    /**
     * Bàn giao phòng cho phiếu đã duyệt (FR-17, SCRUM-22): lưu người, thời điểm, ghi chú và danh sách thiết bị của phòng
     * kèm tình trạng lúc bàn giao. Lỗi: NOT_FOUND, INVALID_STATE, VALIDATION_ERROR.
     */
    async handover(user, id, body) {
      const note = noteOf((body || {}).conditionNote);
      const r = isUuid(id) ? await repo.findRequest(id) : null;
      if (!r) throw notFound('yêu cầu');
      if (r.status !== 'APPROVED') throw invalid('Chỉ bàn giao yêu cầu đã duyệt.');
      if (r.handover) throw invalid('Yêu cầu này đã được bàn giao.');
      const now = clock();
      if (now > r.endAt) throw invalid('Đã quá giờ kết thúc sử dụng nên không bàn giao được.');
      const items = (await repo.listRoomEquipment(r.room.id)).map(snapshot);
      if (!(await repo.createHandover({ requestId: r.id, userId: user.id, now, note, items }))) throw invalid('Yêu cầu này đã được bàn giao.');
      return toRequest(await repo.findRequest(r.id));
    },

    /** Nhắc nhân viên cơ sở vật chất các phòng đã bàn giao, quá giờ kết thúc 15 phút mà chưa nhận trả. Gọi định kỳ từ server.js. */
    async notifyOverdueReturns() {
      const now = clock();
      const rows = await repo.notifyOverdueReturns({
        now,
        cutoff: new Date(now.getTime() - RETURN_GRACE_MS),
        title: 'Phòng chưa được nhận trả',
        message: (r) => `Yêu cầu ${reqCode(r.requestNo)} ở phòng ${r.roomCode} đã quá giờ kết thúc ${fmtTime(r.endAt)} nhưng chưa nhận trả phòng.`,
      });
      return rows.length;
    },

    /** Nhận trả phòng sau khi dùng: lưu người, thời điểm, ghi chú và tình trạng thiết bị lúc nhận trả. Lỗi: NOT_FOUND, INVALID_STATE, VALIDATION_ERROR. */
    async returnRoom(user, id, body) {
      const note = noteOf((body || {}).conditionNote);
      const r = isUuid(id) ? await repo.findRequest(id) : null;
      if (!r) throw notFound('yêu cầu');
      if (!r.handover) throw invalid('Yêu cầu chưa được bàn giao.');
      if (r.handover.returnedAt) throw invalid('Yêu cầu này đã nhận trả.');
      const items = (await repo.listRoomEquipment(r.room.id)).map(snapshot);
      if (!(await repo.returnHandover({ requestId: r.id, userId: user.id, now: clock(), note, items }))) throw invalid('Yêu cầu này đã nhận trả.');
      return toRequest(await repo.findRequest(r.id));
    },

    /**
     * Tạo phiếu bảo trì từ báo hỏng mới (FR-20, SCRUM-25): thiết bị chuyển Đang bảo trì, không còn khả dụng khi lập phiếu.
     * Lỗi: VALIDATION_ERROR, INVALID_STATE khi báo hỏng đã có phiếu hoặc đã xử lý.
     */
    async createTicket(user, body) {
      const b = body || {};
      const note = noteOf(b.note);
      const i = isUuid(b.incidentId) ? await repo.findIncident(b.incidentId) : null;
      if (!i) throw validation([{ field: 'incidentId', message: 'Báo hỏng không tồn tại.' }]);
      if (i.status !== 'OPEN') throw invalid('Báo hỏng này đã có phiếu bảo trì hoặc đã xử lý xong.');
      const t = await repo.createTicket({ incidentId: i.id, equipmentId: i.equipment.id, userId: user.id, note, now: clock() });
      if (!t) throw invalid('Báo hỏng này đã có phiếu bảo trì hoặc đã xử lý xong.');
      return toTicket(t);
    },

    /**
     * Cập nhật phiếu bảo trì: gửi { status: 'DONE' } để hoàn tất (thiết bị trở lại Tốt, báo hỏng Đã xử lý), hoặc chỉ { note }
     * để ghi chú tiến độ. Lỗi: NOT_FOUND, VALIDATION_ERROR, INVALID_STATE khi phiếu đã hoàn tất.
     */
    async updateTicket(user, id, body) {
      const b = body || {};
      const t = isUuid(id) ? await repo.findTicket(id) : null;
      if (!t) throw notFound('phiếu bảo trì');
      if (b.status !== undefined && b.status !== 'DONE') throw validation([{ field: 'status', message: 'Chỉ chuyển phiếu bảo trì sang Hoàn tất.' }]);
      const note = b.note === undefined ? undefined : noteOf(b.note);
      if (t.status === 'DONE') throw invalid('Phiếu bảo trì đã hoàn tất.');
      const done = b.status === 'DONE' ? await repo.completeTicket({ id: t.id, userId: user.id, note, now: clock() }) : await repo.updateTicketNote({ id: t.id, note: note ?? null });
      if (!done) throw invalid('Phiếu bảo trì đã hoàn tất.');
      return toTicket(done);
    },

    /** Danh sách báo hỏng cho nhân viên cơ sở vật chất. Lỗi: VALIDATION_ERROR khi trạng thái lọc sai. */
    async listIncidents({ status }, paging) {
      if (status && !INCIDENT_STATUSES.includes(status)) throw validation([{ field: 'status', message: 'Trạng thái không hợp lệ.' }]);
      const { items, total } = await repo.listIncidents({ status, ...paging });
      return { items: items.map(toIncident), total };
    },
  };
}

module.exports = { createFacilityService, toEquipment, notifyUpcoming };
