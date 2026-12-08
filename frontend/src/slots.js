import dayjs from 'dayjs';

/**
 * Khung giờ gần nhất trong ngày: từ mốc 15 phút kế tiếp, dài 2 giờ, không quá 21:30. Trước 07:00 thì lấy 07:00 đến 09:00;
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
