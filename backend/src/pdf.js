const path = require('path');
const PDFDocument = require('pdfkit');
const { parts } = require('./timeVN');

// Biểu mẫu bám theo mẫu "Phiếu đề xuất sử dụng phòng" của trường.
// Roboto được nhúng để hiển thị đủ dấu tiếng Việt giống nhau ở máy local và Render.
const FONT_DIR = path.join(path.dirname(require.resolve('roboto-fontface/package.json')), 'fonts', 'roboto');
const FONT = path.join(FONT_DIR, 'Roboto-Regular.woff');
const FONT_BOLD = path.join(FONT_DIR, 'Roboto-Bold.woff');
const FONT_ITALIC = path.join(FONT_DIR, 'Roboto-RegularItalic.woff');
const LOGO = path.join(__dirname, 'assets', 'vlu-mark.png');

const RED = '#D7193F';
const DARK = '#111111';
const ITEM = {
  PROJECTOR: 'Máy chiếu',
  MICROPHONE: 'Micro',
  AUDIO: 'Âm thanh',
  AIR_CONDITIONER: 'Máy lạnh',
};

// Tập trung toàn bộ số đo tại đây để dễ căn lại biểu mẫu mà không phải tìm số rải rác.
const PAGE = {
  size: 'LETTER',
  margins: { top: 30, bottom: 10, left: 72, right: 72 },
  left: 74,
  right: 539,
  contentLeft: 72,
  contentWidth: 468,
};

const POS = {
  header: {
    logo: { x: 73, y: 29, width: 40, height: 46 },
    school: { x: 119, universityY: 40, nameY: 49 },
    ref: { x: 420, y: 32, width: 130, height: 40, labelX: 428, labelY: 49 },
    titleY: 84,
    recipientY: 114,
  },
  fields: { firstY: 140, rowHeight: 21, dottedY: 230 },
  proposal: { titleY: 250, itemX: 143, firstY: 250, rowHeight: 24, otherY: 298, otherDottedStart: 245, otherDottedY: 311 },
  equipment: { titleY: 324, itemY: 323, otherY: 345, dottedY: 356 },
  // Chừa khoảng trống phía dưới mỗi nhãn để người phụ trách ký xác nhận.
  signature: { dateY: 370, titleY: 385, subtitleY: 402, leftX: 90, leftWidth: 150, rightX: 300, rightWidth: 240 },
  approval: { titleY: 470, unitY: 483, activityY: 542, dottedY: [578, 600], boardY: 618, boardSubtitleY: 632 },
  footer: { dividerY: 713, titleY: 718, noteStartY: 728 },
};

const EQUIPMENT_OPTIONS = [
  ['AUDIO', 165],
  ['PROJECTOR', 225],
  ['AIR_CONDITIONER', 315],
  ['MICROPHONE', 410],
];

const FOOTNOTES = [
  'Hoạt động từ 7 giờ đến 18 giờ do Phòng Đào tạo xác nhận và hoạt động sau 18 giờ do Trung tâm Hỗ trợ sinh viên xác nhận.',
  'Hoạt động từ 200 người trở lên phải có văn bản phê duyệt của Ban Giám hiệu trước khi trình.',
  'Các đơn vị gửi đề xuất về Trung tâm Hỗ trợ sinh viên. Trung tâm Hỗ trợ sinh viên xác nhận và (hoặc) chuyển tiếp đến đơn vị bố trí Phòng. Đơn vị đề xuất gửi phiếu này cho phòng thiết bị, bảo vệ và các đơn vị khác theo yêu cầu (nếu có) trước 01 ngày kể từ ngày sử dụng.',
  'Các hoạt động kết thúc và lấy xe ra về trước 21 giờ 30 phút trong ngày.',
];

const p2 = (value) => String(value).padStart(2, '0');

function formatDate(iso) {
  const value = parts(new Date(iso));
  return `${p2(value.d)}/${p2(value.m)}/${value.y}`;
}

function formatTime(iso) {
  const value = parts(new Date(iso));
  return `${p2(value.h)}:${p2(value.mi)}`;
}

function dotted(doc, x1, y, x2) {
  doc
    .save()
    .strokeColor(DARK)
    .lineWidth(0.45)
    .dash(1.1, { space: 1.8 })
    .moveTo(x1, y)
    .lineTo(x2, y)
    .stroke()
    .undash()
    .restore();
}

function box(doc, x, y, checked = false) {
  doc.save().lineWidth(0.65).strokeColor(DARK).rect(x, y, 10, 10).stroke();
  if (checked) {
    doc
      .strokeColor(RED)
      .lineWidth(1.1)
      .moveTo(x + 2, y + 5)
      .lineTo(x + 4.2, y + 8)
      .lineTo(x + 8.2, y + 2)
      .stroke();
  }
  doc.restore();
}

function labeledLine(doc, y, number, label, value) {
  const labelText = `${number}. ${label}: `;
  const valueText = value || '';

  doc.font('r').fontSize(9.5).fillColor(DARK);
  const labelWidth = doc.widthOfString(labelText);
  doc.font('b');
  const valueWidth = doc.widthOfString(valueText);
  const valueX = PAGE.left + labelWidth;
  const dottedStart = Math.min(Math.max(valueX + valueWidth + 5, PAGE.left + 132), PAGE.right - 12);

  doc.font('r').text(labelText, PAGE.left, y, { lineBreak: false });
  doc.font('b').text(valueText, valueX, y, { lineBreak: false });
  dotted(doc, dottedStart, y + 13, PAGE.right);
}

function proposalLine(doc, y, label, selected, room, campus) {
  const { itemX: x } = POS.proposal;
  const inputX = x + 77;
  const campusX = inputX + 132;

  doc.font('r').fontSize(9.4).fillColor(DARK).text(`- ${label}`, x, y);
  doc.save().lineWidth(0.55).rect(inputX, y - 2, 62, 20).stroke().restore();
  if (selected) doc.font('b').fontSize(8.2).text(room, inputX + 3, y + 4, { width: 56, align: 'center', lineBreak: false });

  doc.font('r').fontSize(9.4).text('tại cơ sở', inputX + 82, y);
  doc.save().lineWidth(0.55).rect(campusX, y - 2, 62, 20).stroke().restore();
  if (selected) doc.font('b').fontSize(8.2).text(campus, campusX + 3, y + 4, { width: 56, align: 'center', lineBreak: false });
}

function requestPdf(request, now = new Date()) {
  const doc = new PDFDocument({
    // Mẫu gốc đang ở khổ Letter; giữ cùng khổ để căn đúng vị trí phần ký và lưu ý.
    size: PAGE.size,
    margins: PAGE.margins,
    info: {
      Title: `Phiếu đề xuất sử dụng phòng ${request.code}`,
      Author: 'Hệ thống quản lý phòng học và thiết bị',
    },
  });
  doc.registerFont('r', FONT);
  doc.registerFont('b', FONT_BOLD);
  doc.registerFont('i', FONT_ITALIC);

  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const done = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const { header, fields, proposal, equipment, signature, approval, footer } = POS;
  const building = request.room.building || {};
  const campus = building.campus || building.code || '';
  const roomType = request.room.roomType === 'HALL' ? 'Hội trường' : 'Phòng học';
  const requestedEquipment = new Map((request.equipment || []).map((item) => [item.itemType, item]));
  const otherEquipment = requestedEquipment.get('OTHER');
  const printed = parts(now);

  // Đầu phiếu: logo, nhận diện và Ref No. đúng vị trí tương đối của mẫu gốc.
  doc.image(LOGO, header.logo.x, header.logo.y, { fit: [header.logo.width, header.logo.height] });
  doc.font('b').fontSize(7).fillColor(RED).text('ĐẠI HỌC', header.school.x, header.school.universityY);
  doc.font('b').fontSize(14).text('VĂN LANG', header.school.x, header.school.nameY);
  doc.save().lineWidth(0.7).strokeColor(DARK).rect(header.ref.x, header.ref.y, header.ref.width, header.ref.height).stroke();
  doc.font('r').fontSize(8.5).fillColor(RED).text(`Ref No. ${request.code}`, header.ref.labelX, header.ref.labelY);
  doc.font('b').fontSize(14).fillColor(DARK).text('PHIẾU ĐỀ XUẤT SỬ DỤNG PHÒNG', PAGE.contentLeft, header.titleY, { width: PAGE.contentWidth, align: 'center' });
  const recipientLabel = 'Kính gửi:';
  const recipientUnit = ' PHÒNG ĐÀO TẠO/TRUNG TÂM HỖ TRỢ SINH VIÊN';
  doc.font('r').fontSize(9.8);
  const labelWidth = doc.widthOfString(recipientLabel);
  doc.font('b');
  const unitWidth = doc.widthOfString(recipientUnit);
  const recipientX = PAGE.contentLeft + (PAGE.contentWidth - labelWidth - unitWidth) / 2;
  doc.font('r').text(recipientLabel, recipientX, header.recipientY, { underline: true, lineBreak: false });
  doc.font('b').text(recipientUnit, recipientX + labelWidth, header.recipientY, { lineBreak: false });

  labeledLine(doc, fields.firstY, 1, 'Đơn vị đăng ký sử dụng', request.organizationName);
  labeledLine(doc, fields.firstY + fields.rowHeight, 2, 'Thời gian sử dụng', `Từ ${formatTime(request.startAt)} giờ ngày ${formatDate(request.startAt)} đến ${formatTime(request.endAt)} giờ ngày ${formatDate(request.endAt)}`);
  labeledLine(doc, fields.firstY + fields.rowHeight * 2, 3, 'Số lượng người tham dự', String(request.participantCount));
  labeledLine(doc, fields.firstY + fields.rowHeight * 3, 4, 'Mục đích sử dụng', request.purpose);
  dotted(doc, PAGE.left, fields.dottedY, PAGE.right);

  doc.font('r').fontSize(9.5).text('5. Đề xuất', PAGE.left, proposal.titleY);
  proposalLine(doc, proposal.firstY, 'Phòng học', roomType === 'Phòng học', roomType === 'Phòng học' ? request.room.code : '', campus);
  proposalLine(doc, proposal.firstY + proposal.rowHeight, 'Hội trường', roomType === 'Hội trường', roomType === 'Hội trường' ? request.room.code : '', campus);
  doc.font('r').fontSize(9.4).text('- Khác (nếu có):', proposal.itemX, proposal.otherY);
  dotted(doc, proposal.otherDottedStart, proposal.otherDottedY, PAGE.right);

  doc.font('r').fontSize(9.5).text('6. Đề xuất khác:', PAGE.left, equipment.titleY);
  EQUIPMENT_OPTIONS.forEach(([type, x]) => {
    const item = requestedEquipment.get(type);
    const label = type === 'MICROPHONE'
      ? `Micro (số lượng): ${item?.quantity || ''}`
      : `${ITEM[type]}${item?.quantity > 1 ? ` (${item.quantity})` : ''}`;
    box(doc, x, equipment.itemY, Boolean(item));
    doc.font('r').fontSize(type === 'MICROPHONE' ? 8.2 : 9.2).text(label, x + 15, equipment.itemY - 1, { lineBreak: false });
    if (type === 'MICROPHONE') {
      dotted(doc, Math.min(x + 19 + doc.widthOfString(label), PAGE.right - 8), equipment.itemY + 10, PAGE.right);
    }
  });
  box(doc, 170, equipment.otherY, Boolean(otherEquipment));
  doc.font('r').fontSize(9.2).text(`Khác (nếu có): ${otherEquipment?.otherDescription || ''}`, 185, equipment.otherY - 1, { lineBreak: false });
  dotted(doc, otherEquipment ? 295 : 268, equipment.dottedY, PAGE.right);

  doc.font('i').fontSize(9.2).text(`TP. Hồ Chí Minh, ngày ${p2(printed.d)} tháng ${p2(printed.m)} năm ${printed.y}`, signature.rightX, signature.dateY, { width: signature.rightWidth, align: 'center' });
  doc.font('b').fontSize(9.4).text('TRƯỞNG ĐƠN VỊ', signature.leftX, signature.titleY, { width: signature.leftWidth, align: 'center' });
  doc.font('r').fontSize(8.5).text('(Ký và ghi họ tên)', signature.leftX, signature.subtitleY, { width: signature.leftWidth, align: 'center' });
  doc.font('b').fontSize(9.4).text('NGƯỜI ĐỀ XUẤT', signature.rightX, signature.titleY, { width: signature.rightWidth, align: 'center' });
  doc.font('r').fontSize(8).text('(Ký và ghi họ tên và số điện thoại liên lạc)', signature.rightX, signature.subtitleY, { width: signature.rightWidth, align: 'center', lineBreak: false });

  // Phần này để trống cho chữ ký/xác nhận thực tế, đúng với mẫu hành chính.
  doc.font('b').fontSize(10).text('XÁC NHẬN MỤC ĐÍCH SỬ DỤNG', PAGE.contentLeft, approval.titleY, { width: PAGE.contentWidth, align: 'center' });
  doc.text('PHÒNG ĐÀO TẠO/TRUNG TÂM HỖ TRỢ SINH VIÊN', PAGE.contentLeft, approval.unitY, { width: PAGE.contentWidth, align: 'center' });
  doc.font('b').fontSize(10).text('HOẠT ĐỘNG TRÊN ĐƯỢC BỐ TRÍ:', PAGE.contentLeft, approval.activityY, { width: PAGE.contentWidth, align: 'center' });
  approval.dottedY.forEach((y) => dotted(doc, PAGE.left, y, PAGE.right));
  doc.font('b').fontSize(10).text('BAN GIÁM HIỆU', PAGE.contentLeft, approval.boardY, { width: PAGE.contentWidth, align: 'center' });

  doc.save().lineWidth(0.5).strokeColor(DARK).moveTo(PAGE.left, footer.dividerY).lineTo(PAGE.right, footer.dividerY).stroke().restore();
  doc.font('r').fontSize(7.5).text('Lưu ý:', PAGE.left, footer.titleY, { underline: true });
  let noteY = footer.noteStartY;
  FOOTNOTES.forEach((note, index) => {
    const text = `${index + 1}. ${note}`;
    doc.font('r').fontSize(6.2).text(text, PAGE.left, noteY, { width: PAGE.right - PAGE.left, lineGap: 0.5 });
    noteY += doc.heightOfString(text, { width: PAGE.right - PAGE.left, lineGap: 0.5 }) + 1;
  });

  doc.end();
  return done;
}

module.exports = { requestPdf };
