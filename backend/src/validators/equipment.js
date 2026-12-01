const { isUuid, validation } = require('../http');
const { EQUIPMENT_TYPES } = require('./availability');

// Tình trạng thiết bị (FR-04): Tốt, Hỏng, Đang bảo trì. Chỉ thiết bị Tốt được tính là khả dụng khi tra cứu và lập phiếu.
const EQUIPMENT_STATUSES = ['GOOD', 'BROKEN', 'MAINTENANCE'];

/** Kiểm tra dữ liệu thêm, sửa thiết bị. Trả { assetCode, name, equipmentType, status, roomId } hoặc ném VALIDATION_ERROR. */
function checkEquipment(b) {
  const body = b || {};
  const details = [];
  const assetCode = typeof body.assetCode === 'string' ? body.assetCode.trim() : '';
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!assetCode) details.push({ field: 'assetCode', message: 'Nhập mã tài sản.' });
  else if (assetCode.length > 50) details.push({ field: 'assetCode', message: 'Mã tài sản tối đa 50 ký tự.' });
  if (!name) details.push({ field: 'name', message: 'Nhập tên thiết bị.' });
  else if (name.length > 150) details.push({ field: 'name', message: 'Tên thiết bị tối đa 150 ký tự.' });
  if (!EQUIPMENT_TYPES.includes(body.equipmentType)) details.push({ field: 'equipmentType', message: 'Chọn loại thiết bị.' });
  if (!EQUIPMENT_STATUSES.includes(body.status)) details.push({ field: 'status', message: 'Chọn tình trạng.' });
  const roomId = body.roomId === undefined || body.roomId === null || body.roomId === '' ? null : body.roomId;
  if (roomId !== null && !isUuid(roomId)) details.push({ field: 'roomId', message: 'Phòng không tồn tại.' });
  if (details.length) throw validation(details);
  return { assetCode, name, equipmentType: body.equipmentType, status: body.status, roomId };
}

/** Bộ lọc danh sách thiết bị. Ném VALIDATION_ERROR khi loại, tình trạng hoặc phòng sai định dạng. */
function checkEquipmentFilter(q) {
  const details = [];
  if (q.equipmentType && !EQUIPMENT_TYPES.includes(q.equipmentType)) details.push({ field: 'equipmentType', message: 'Loại thiết bị không hợp lệ.' });
  if (q.status && !EQUIPMENT_STATUSES.includes(q.status)) details.push({ field: 'status', message: 'Tình trạng không hợp lệ.' });
  if (q.roomId && !isUuid(q.roomId)) details.push({ field: 'roomId', message: 'Phòng không hợp lệ.' });
  if (details.length) throw validation(details);
}

module.exports = { EQUIPMENT_STATUSES, checkEquipment, checkEquipmentFilter };
