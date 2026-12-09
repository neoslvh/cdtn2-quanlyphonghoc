const { minutesOfDay } = require('./timeVN');

// Sinh chuỗi duyệt từ quy tắc (FR-12, BR-03 đến BR-05, SCRUM-17).
// Một quy tắc khớp khi phiếu thỏa mọi điều kiện có trong quy tắc:
// - Khung giờ xét theo giờ kết thúc của hoạt động, nằm trong (timeFrom, timeTo]. Vì vậy hoạt động có phần nào sau 18:00
//   (ví dụ 17:00 đến 19:00) khớp quy tắc 18:00 đến 21:30 chứ không khớp quy tắc 07:00 đến 18:00.
// - minParticipants: số người tham dự từ ngưỡng này trở lên.
const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

function matches(rule, request) {
  const c = rule.condition || {};
  if (c.timeFrom || c.timeTo) {
    const end = minutesOfDay(request.endAt);
    const from = c.timeFrom ? toMinutes(c.timeFrom) : 0;
    const to = c.timeTo ? toMinutes(c.timeTo) : 24 * 60;
    if (!(end > from && end <= to)) return false;
  }
  if (c.minParticipants && request.participantCount < c.minParticipants) return false;
  return true;
}

/**
 * Các quy tắc đang bật khớp với phiếu, xếp theo ưu tiên tăng dần, và chuỗi đơn vị duyệt tương ứng (mỗi đơn vị một lần).
 * Đơn vị quản lý phòng (facility) luôn là bước cuối để bố trí phòng.
 * Trả { matched, orgs } với orgs là danh sách { id, name } theo thứ tự duyệt.
 */
function buildChain(rules, request, facility) {
  const matched = rules.filter((r) => r.active && matches(r, request)).sort((a, b) => a.priority - b.priority || a.code.localeCompare(b.code));
  const orgs = [];
  for (const r of matched) if (r.targetOrg.id !== facility.id && !orgs.some((o) => o.id === r.targetOrg.id)) orgs.push(r.targetOrg);
  orgs.push(facility);
  return { matched, orgs };
}

// Khung giờ kết thúc của hoạt động mà quy tắc khung giờ phải phủ (BR-03, BR-04): sau 07:00 đến 21:30.
const DAY_FROM = 7 * 60;
const DAY_TO = 21 * 60 + 30;
const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Các khoảng giờ kết thúc trong (07:00, 21:30] không có quy tắc khung giờ đang bật nào phủ (FR-16). Phiếu kết thúc trong
 * khoảng này chỉ còn bước của đơn vị quản lý phòng. Quy tắc có thêm điều kiện số người không tính là phủ vì không áp dụng
 * cho mọi phiếu. Trả [{ from, to }] dạng HH:mm.
 */
function uncoveredWindows(rules) {
  const spans = rules
    .filter((r) => r.active && (r.condition.timeFrom || r.condition.timeTo) && !r.condition.minParticipants)
    .map((r) => [Math.max(DAY_FROM, r.condition.timeFrom ? toMinutes(r.condition.timeFrom) : 0), Math.min(DAY_TO, r.condition.timeTo ? toMinutes(r.condition.timeTo) : 24 * 60)])
    .filter(([a, b]) => a < b)
    .sort((x, y) => x[0] - y[0]);
  const gaps = [];
  let at = DAY_FROM;
  for (const [a, b] of spans) {
    if (a > at) gaps.push({ from: toHHMM(at), to: toHHMM(a) });
    at = Math.max(at, b);
  }
  if (at < DAY_TO) gaps.push({ from: toHHMM(at), to: toHHMM(DAY_TO) });
  return gaps;
}

module.exports = { buildChain, matches, uncoveredWindows };
