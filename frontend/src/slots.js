import dayjs from 'dayjs';

/**
 * Khung giờ gần nhất: từ mốc 15 phút kế tiếp, dài 2 giờ, không quá 21:30. Trước 07:00 thì lấy 07:00 đến 09:00;
 * còn dưới 30 phút trước 21:30 thì lấy 07:00 đến 09:00 ngày mai.
 */
export function nearestSlot(now = dayjs()) {
  const open = now.startOf('day').hour(7);
  const close = now.startOf('day').hour(21).minute(30);
  let start = now.startOf('minute').add((15 - (now.minute() % 15)) % 15, 'minute');
  if (start.isBefore(open)) start = open;
  if (close.diff(start, 'minute') < 30) start = open.add(1, 'day');
  const end = start.add(2, 'hour');
  const dayClose = start.startOf('day').hour(21).minute(30);
  return [start, end.isAfter(dayClose) ? dayClose : end];
}

// Mốc giờ cho ô chọn giờ, bước 15 phút trong khung 07:00 đến 21:30 (BR về giờ sử dụng phòng).
const p2 = (n) => String(n).padStart(2, '0');
const TIMES = Array.from({ length: 59 }, (_, i) => `${p2(7 + Math.floor(i / 4))}:${p2((i % 4) * 15)}`);
export const START_TIMES = TIMES.slice(0, -1);
export const END_TIMES = TIMES.slice(1);

const EMPTY = { date: null, start: null, end: null };
const at = (date, hhmm) => date.startOf('day').hour(+hhmm.slice(0, 2)).minute(+hhmm.slice(3));

/** Ghép ngày, giờ bắt đầu, giờ kết thúc thành [bắt đầu, kết thúc]; thiếu ô nào thì null. */
export function joinSlot({ date, start, end }) {
  return date && start && end ? [at(date, start), at(date, end)] : null;
}

/** Tách [bắt đầu, kết thúc] thành ngày và hai giờ dạng HH:mm. */
export function splitSlot(range) {
  if (!range?.[0] || !range?.[1]) return EMPTY;
  return { date: range[0].startOf('day'), start: range[0].format('HH:mm'), end: range[1].format('HH:mm') };
}

/** Đổi giờ bắt đầu; giờ kết thúc trống hoặc không còn sau giờ bắt đầu thì đặt 2 giờ sau, tối đa 21:30. */
export function withStart(parts, start) {
  if (parts.end && parts.end > start) return { ...parts, start };
  const end = dayjs(`2000-01-01T${start}`).add(2, 'hour').format('HH:mm');
  return { ...parts, start, end: end > '21:30' || end < start ? '21:30' : end };
}
