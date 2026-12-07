const path = require('path');
const { ApiError } = require('../errors');
const { isUuid, validation } = require('../http');
const { LATEST_END_MINUTES, addWorkdays, fmtVN, minutesOfDay, sameDay } = require('../timeVN');
const { checkRequestBody } = require('../validators/request');
const { requestPdf } = require('../pdf');
const { buildChain } = require('../approvalChain');

// Tầng service: quy tắc nghiệp vụ của phiếu đề xuất sử dụng phòng (FR-07, FR-08, FR-09). Không biết gì về HTTP hay SQL.
// repo, availability, storage và clock được truyền qua constructor nên kiểm thử được mà không cần cơ sở dữ liệu hay đồng hồ thật.

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const FILE_EXTENSIONS = ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg'];
const MAX_ATTACHMENTS = 5;
const LEAD_WORKDAYS = 3;

const EQUIPMENT_LABELS = {
  PROJECTOR: 'Máy chiếu',
  MICROPHONE: 'Micro',
  AUDIO: 'Âm thanh',
  AIR_CONDITIONER: 'Máy lạnh',
};

// Chữ ký đầu tệp theo từng định dạng, để tệp đổi đuôi (ví dụ .exe đổi thành .pdf) bị từ chối.
const SIGNATURES = {
  '.pdf': [[0x25, 0x50, 0x44, 0x46]],
  '.png': [[0x89, 0x50, 0x4e, 0x47]],
  '.jpg': [[0xff, 0xd8, 0xff]],
  '.jpeg': [[0xff, 0xd8, 0xff]],
  '.docx': [[0x50, 0x4b, 0x03, 0x04]],
  '.doc': [[0xd0, 0xcf, 0x11, 0xe0]],
};
const matchesSignature = (ext, buf) => (SIGNATURES[ext] || []).some((sig) => buf.length >= sig.length && sig.every((b, i) => buf[i] === b));

const reqCode = (no) => `REQ-${String(no).padStart(3, '0')}`;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Không tìm thấy yêu cầu.');

// Đối tượng trả về cho giao diện. steps là tiến độ duyệt, đã có khi phiếu được gửi.
const toRequest = (r) => ({
  id: r.id,
  code: reqCode(r.requestNo),
  status: r.status,
  requesterName: r.requesterName,
  organizationId: r.organizationId,
  organizationName: r.organizationName,
  room: {
    id: r.room.id,
    code: r.room.code,
    name: r.room.name,
    capacity: r.room.capacity,
    roomType: r.room.roomType || null,
    building: r.room.building ? { code: r.room.building.code, name: r.room.building.name, campus: r.room.building.campus || null } : null,
  },
  purpose: r.purpose,
  startAt: r.startAt.toISOString(),
  endAt: r.endAt.toISOString(),
  participantCount: r.participantCount,
  equipment: r.equipment,
  attachments: r.attachments.map((a) => ({ id: a.id, fileName: a.fileName })),
  // decisionReason và decidedAt để người đăng ký thấy lý do, thời điểm của từng cấp (WF-05, FR-15).
  steps: r.steps.map((s) => ({ order: s.stepNo, organizationName: s.organizationName, status: s.status, decisionReason: s.decisionReason || null, decidedAt: s.decidedAt ? s.decidedAt.toISOString() : null })),
  createdAt: r.createdAt.toISOString(),
  submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
  cancelReason: r.cancelReason || null,
  // FR-18: thời điểm check-in tại phòng (SCRUM-23).
  checkin: r.checkin ? { checkedInAt: r.checkin.checkedInAt.toISOString(), result: r.checkin.result } : null,
  // FR-17: biên bản bàn giao, nhận trả kèm danh sách thiết bị và tình trạng trước, sau sử dụng (SCRUM-22).
  handover: r.handover
    ? {
        handedOverAt: r.handover.handedOverAt.toISOString(),
        handedOverBy: r.handover.handedBy.fullName,
        conditionNote: r.handover.conditionNote || null,
        items: r.handover.handoverItems || [],
        returnedAt: r.handover.returnedAt ? r.handover.returnedAt.toISOString() : null,
        returnedBy: r.handover.returner ? r.handover.returner.fullName : null,
        returnNote: r.handover.returnNote || null,
        returnItems: r.handover.returnItems || null,
      }
    : null,
});


function createRequestService({ repo, availability, storage, clock = () => new Date() }) {
  // Phiếu của chính người dùng. Người khác vào phiếu không thuộc mình thì báo không tìm thấy để không lộ phiếu tồn tại.
  async function owned(user, id) {
    const r = isUuid(id) ? await repo.findRequest(id) : null;
    if (!r || r.requesterId !== user.id) throw notFound();
    return r;
  }

  // Phiếu đang chờ duyệt kèm competing: phiếu khác đang chờ duyệt cùng phòng, giao khung giờ (phiếu chờ duyệt chưa giữ phòng).
  async function withCompeting(r) {
    if (r.status !== 'PENDING') return toRequest(r);
    const rows = await repo.listCompetingRequests({ id: r.id, roomId: r.room.id, startAt: r.startAt, endAt: r.endAt });
    return { ...toRequest(r), competing: rows.map((c) => ({ id: c.id, code: reqCode(c.requestNo), startAt: c.startAt.toISOString(), endAt: c.endAt.toISOString() })) };
  }

  async function checkRefs(user, data) {
    const room = await repo.findRoom(data.roomId);
    if (!room) throw validation([{ field: 'roomId', message: 'Phòng không tồn tại.' }]);
    const org = await repo.findOrganization(data.organizationId);
    if (!org || !org.active || org.type !== 'REQUESTER_UNIT') throw validation([{ field: 'organizationId', message: 'Đơn vị đăng ký không hợp lệ.' }]);

    const details = [];
    for (const [index, item] of data.equipment.entries()) {
      // Thiết bị "Khác" không phải tài sản đã gắn với phòng nên chỉ cần validator kiểm tra mô tả.
      if (item.itemType === 'OTHER') continue;
      const available = room.equipment?.[item.itemType] || 0;
      const label = EQUIPMENT_LABELS[item.itemType] || 'loại thiết bị này';
      if (!available) {
        details.push({ field: `equipment.${index}.itemType`, message: `Phòng ${room.code} không có ${label} khả dụng.` });
      } else if (item.quantity > available) {
        details.push({ field: `equipment.${index}.quantity`, message: `${label} tại phòng ${room.code} chỉ có ${available} thiết bị.` });
      }
    }
    if (details.length) throw validation(details);
  }

  return {
    /** Tạo phiếu ở trạng thái nháp, chỉ kiểm tra định dạng và phòng, đơn vị có thật. */
    async create(user, body) {
      const data = checkRequestBody(body);
      await checkRefs(user, data);
      const created = await repo.createRequest({ ...data, requesterId: user.id }, (r) => ({ userId: user.id, action: 'REQUEST_CREATED', entityType: 'usage_request', entityId: r.id, after: { roomId: data.roomId, startAt: data.startAt, endAt: data.endAt, participantCount: data.participantCount } }));
      return toRequest(created);
    },

    /** Sửa phiếu khi còn là nháp. Lỗi: NOT_FOUND, INVALID_STATE khi đã gửi. */
    async update(user, id, body) {
      const current = await owned(user, id);
      if (current.status !== 'DRAFT') throw new ApiError(409, 'INVALID_STATE', 'Chỉ sửa được yêu cầu đang ở trạng thái nháp.');
      const data = checkRequestBody(body);
      await checkRefs(user, data);
      const updated = await repo.updateRequest(id, data, { userId: user.id, action: 'REQUEST_UPDATED', entityType: 'usage_request', entityId: id, before: { roomId: current.room.id, startAt: current.startAt, endAt: current.endAt, participantCount: current.participantCount }, after: { roomId: data.roomId, startAt: data.startAt, endAt: data.endAt, participantCount: data.participantCount } });
      // null nghĩa là phiếu vừa được gửi hoặc hủy giữa hai bước.
      if (!updated) throw new ApiError(409, 'INVALID_STATE', 'Chỉ sửa được yêu cầu đang ở trạng thái nháp.');
      return toRequest(updated);
    },

    /**
     * Xem một phiếu. Người đăng ký chỉ xem phiếu của mình, ADMIN và FACILITY_STAFF xem mọi phiếu.
     * Phiếu cần duyệt của APPROVER do bước duyệt ở Sprint 3 bổ sung.
     */
    async get(user, id) {
      const r = isUuid(id) ? await repo.findRequest(id) : null;
      const canSeeAll = ['ADMIN', 'FACILITY_STAFF'].includes(user.role);
      // Người duyệt xem được phiếu có bước của đơn vị mình (đang chờ, đã xử lý hay đã hủy theo).
      const viaOrg = user.role === 'APPROVER' && r && r.steps.some((s) => s.approverOrgId === user.organizationId);
      if (!r || (!canSeeAll && !viaOrg && r.requesterId !== user.id)) throw notFound();
      return withCompeting(r);
    },

    /**
     * Phiếu PDF để mang theo khi nhận phòng (FR-15, SCRUM-20). Cùng quyền xem với get; chỉ khi đã duyệt hoàn tất.
     * Trả { fileName, buffer }. Lỗi: NOT_FOUND, INVALID_STATE.
     */
    async pdf(user, id) {
      const r = await this.get(user, id);
      if (r.status !== 'APPROVED') throw new ApiError(409, 'INVALID_STATE', 'Chỉ xuất phiếu PDF khi yêu cầu đã được duyệt hoàn tất.');
      return { fileName: `${r.code}.pdf`, buffer: await requestPdf(r, clock()) };
    },

    /** Danh sách phiếu: người đăng ký thấy của mình, ADMIN và FACILITY_STAFF (để bàn giao) thấy tất cả. Trả { items, total }. */
    async list(user, { status }, paging) {
      const all = ['ADMIN', 'FACILITY_STAFF'].includes(user.role);
      const { items, total } = await repo.listRequests({ requesterId: all ? undefined : user.id, status, ...paging });
      return { items: items.map(toRequest), total };
    },

    /**
     * Đính kèm tệp (kế hoạch, văn bản của Ban Giám hiệu). Tối đa 5 MB, chỉ nhận PDF, Word, ảnh.
     * Lỗi: FILE_TOO_LARGE (413), UNSUPPORTED_FILE_TYPE (415), INVALID_STATE khi phiếu đã gửi.
     */
    async attach(user, id, file) {
      const r = await owned(user, id);
      if (r.status !== 'DRAFT') throw new ApiError(409, 'INVALID_STATE', 'Chỉ đính kèm được vào yêu cầu đang ở trạng thái nháp.');
      if (!file) throw validation([{ field: 'file', message: 'Chọn tệp đính kèm.' }]);
      if (r.attachments.length >= MAX_ATTACHMENTS) throw validation([{ field: 'file', message: `Mỗi yêu cầu tối đa ${MAX_ATTACHMENTS} tệp đính kèm.` }]);
      if (file.size > MAX_FILE_BYTES) throw new ApiError(413, 'FILE_TOO_LARGE', 'Tệp vượt quá giới hạn 5 MB.');
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!FILE_EXTENSIONS.includes(ext)) throw new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'Chỉ nhận tệp PDF, Word hoặc ảnh.');
      if (!matchesSignature(ext, file.buffer)) throw new ApiError(415, 'UNSUPPORTED_FILE_TYPE', 'Nội dung tệp không đúng với định dạng của tên tệp.');
      const filePath = await storage.save(file.buffer, ext);
      try {
        await repo.addAttachment(id, { type: 'ATTACHMENT', filePath, fileName: path.basename(file.originalname).slice(0, 255), uploadedBy: user.id });
      } catch (err) {
        // Lưu bản ghi lỗi thì xóa tệp vừa ghi, không để tệp mồ côi trên đĩa.
        await storage.remove(filePath).catch(() => {});
        throw err;
      }
      return toRequest(await repo.findRequest(id));
    },

    /**
     * Gửi yêu cầu: kiểm tra lần lượt các điều kiện của bảng 1.7 (API Contract), điều kiện nào sai thì dừng và
     * phiếu giữ nguyên ở nháp. Hợp lệ thì chuyển PENDING và sinh các bước duyệt trong một giao dịch.
     * Lỗi: LEAD_TIME_VIOLATION, AFTER_HOURS_LIMIT, ROOM_UNAVAILABLE, CAPACITY_EXCEEDED, ATTACHMENT_REQUIRED, ROOM_CONFLICT, INVALID_STATE.
     */
    async submit(user, id) {
      const r = await owned(user, id);
      if (r.status !== 'DRAFT') throw new ApiError(409, 'INVALID_STATE', 'Chỉ gửi được yêu cầu đang ở trạng thái nháp.');
      const now = clock();
      const room = r.room;
      // BR-02: gửi trước giờ sử dụng ít nhất 3 ngày làm việc.
      if (r.startAt < addWorkdays(now, LEAD_WORKDAYS)) throw new ApiError(422, 'LEAD_TIME_VIOLATION', 'Phải gửi yêu cầu trước giờ sử dụng ít nhất 3 ngày làm việc.');
      // BR-09: kết thúc cùng ngày và không muộn hơn 21:30.
      if (!sameDay(r.startAt, r.endAt) || minutesOfDay(r.endAt) > LATEST_END_MINUTES) throw new ApiError(422, 'AFTER_HOURS_LIMIT', 'Thời gian kết thúc không được muộn hơn 21:30 cùng ngày.');
      // BR-08: phòng phải đang AVAILABLE.
      if (room.status !== 'AVAILABLE') throw new ApiError(409, 'ROOM_UNAVAILABLE', `Phòng ${room.code} hiện không khả dụng.`);
      if (r.participantCount > room.capacity) throw new ApiError(422, 'CAPACITY_EXCEEDED', `Số người tham dự vượt sức chứa của phòng ${room.code} (${room.capacity} chỗ).`);
      // FR-12: chuỗi duyệt sinh từ các quy tắc đang bật (BR-03 đến BR-06), đơn vị quản lý phòng luôn là bước cuối.
      const facility = await repo.findFacilityUnit();
      if (!facility) throw new ApiError(500, 'INTERNAL_ERROR', 'Chưa cấu hình đơn vị quản lý phòng.');
      const { matched, orgs } = buildChain(await repo.listApprovalRules(), r, facility);
      // BR-05: phiếu cần Ban Giám hiệu phê duyệt phải kèm văn bản của Ban Giám hiệu; ngưỡng lấy từ quy tắc nên đổi cùng cấu hình.
      const bgh = matched.find((x) => x.targetOrg.name === 'Ban Giám hiệu');
      if (bgh && !r.attachments.length) {
        throw new ApiError(422, 'ATTACHMENT_REQUIRED', bgh.condition.minParticipants ? `Hoạt động từ ${bgh.condition.minParticipants} người trở lên cần đính kèm văn bản của Ban Giám hiệu.` : 'Hoạt động cần Ban Giám hiệu phê duyệt nên phải đính kèm văn bản của Ban Giám hiệu.');
      }
      // BR-10 và BR-01: không giao với buổi học ACTIVE hay lượt đặt ACTIVE.
      const conflicts = await availability.conflictDetails(room.id, r.startAt, r.endAt);
      if (conflicts.length) {
        const what = conflicts[0].source === 'CLASS_SCHEDULE' ? 'lớp học' : 'lượt đặt được duyệt';
        throw new ApiError(409, 'ROOM_CONFLICT', `Phòng ${room.code} đã có ${what} trong khung giờ này.`, conflicts);
      }
      const steps = orgs.map((o, i) => ({ stepNo: i + 1, approverOrgId: o.id, status: i === 0 ? 'PENDING' : 'WAITING' }));
      const submitted = await repo.submitRequest(id, steps, now, { userId: user.id, action: 'REQUEST_SUBMITTED', entityType: 'usage_request', entityId: id, before: { status: 'DRAFT' }, after: { status: 'PENDING' } });
      // null nghĩa là có yêu cầu khác gửi hoặc hủy phiếu này trước.
      if (!submitted) throw new ApiError(409, 'INVALID_STATE', 'Yêu cầu đã được gửi hoặc hủy.');
      // Không chặn: phiếu chờ duyệt chưa giữ phòng, chỉ báo cho người gửi biết có phiếu khác đang tranh cùng khung giờ.
      return withCompeting(submitted);
    },

    /**
     * BR-07: phiếu đang chờ duyệt đã đến giờ bắt đầu thì hết hạn. Gọi định kỳ từ server.js.
     * Trả số phiếu vừa chuyển EXPIRED.
     */
    async expireOverdue() {
      const done = await repo.expireOverdue(clock(), (r) => `Yêu cầu ${reqCode(r.requestNo)} dùng phòng ${r.room.code} đã đến giờ bắt đầu mà chưa được duyệt xong nên đã hết hạn.`);
      return done.length;
    },

    /** Hủy phiếu nháp hoặc đang chờ duyệt (FR-09). Lỗi: NOT_FOUND, INVALID_STATE. */
    /**
     * Người đăng ký hủy phiếu của mình: nháp, đang chờ duyệt, hoặc đã duyệt nhưng chưa tới giờ bắt đầu và chưa bàn giao.
     * Hủy phiếu đã duyệt bắt buộc có lý do, trả phòng về lịch trống và báo Phòng Quản trị cơ sở vật chất.
     * Lỗi: NOT_FOUND, VALIDATION_ERROR, INVALID_STATE.
     */
    async cancel(user, id, reason) {
      const before = await owned(user, id);
      const given = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
      const now = clock();
      let notice = null;
      if (before.status === 'APPROVED') {
        if (before.handover) throw new ApiError(409, 'INVALID_STATE', 'Phòng đã được bàn giao nên không hủy được yêu cầu.');
        if (now >= before.startAt) throw new ApiError(409, 'INVALID_STATE', 'Chỉ hủy được yêu cầu đã duyệt trước giờ bắt đầu sử dụng.');
        if (!given) throw validation([{ field: 'reason', message: 'Nhập lý do hủy yêu cầu đã duyệt.' }]);
        notice = { title: 'Yêu cầu đã duyệt bị hủy', message: `Người đăng ký đã hủy yêu cầu ${reqCode(before.requestNo)} dùng phòng ${before.room.code} lúc ${fmtVN(before.startAt)}. Lý do: ${given}. Phòng đã trống lại khung giờ này.` };
      }
      const text = given || 'Người đăng ký hủy yêu cầu';
      const cancelled = await repo.cancelRequest(id, text, now, { userId: user.id, action: 'REQUEST_CANCELLED', entityType: 'usage_request', entityId: id, before: { status: before.status }, after: { status: 'CANCELLED', cancelReason: text } }, notice);
      if (!cancelled) throw new ApiError(409, 'INVALID_STATE', 'Yêu cầu không còn hủy được.');
      return toRequest(cancelled);
    },
  };
}

module.exports = { createRequestService, toRequest, reqCode, matchesSignature, MAX_FILE_BYTES };
