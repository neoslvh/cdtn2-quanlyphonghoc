import dayjs from 'dayjs';
import { describe, expect, test } from 'vitest';
import { END_TIMES, START_TIMES, joinSlot, nearestSlot, splitSlot, withStart } from './slots';

const at = (hhmm) => dayjs(`2026-12-10T${hhmm}:00`);
const show = ([a, b]) => `${a.format('DD HH:mm')}-${b.format('DD HH:mm')}`;

describe('khung giờ gần nhất hôm nay', () => {
  test.each([
    ['08:07', '10 08:15-10 10:15'],
    ['08:15', '10 08:15-10 10:15'],
    ['05:30', '10 07:00-10 09:00'],
    ['20:10', '10 20:15-10 21:30'],
    ['21:05', '11 07:00-11 09:00'],
    ['23:40', '11 07:00-11 09:00'],
  ])('lúc %s là %s', (now, expected) => {
    expect(show(nearestSlot(at(now)))).toBe(expected);
  });
});

describe('ô ngày và hai ô giờ', () => {
  test('giờ bắt đầu 07:00 đến 21:15, giờ kết thúc 07:15 đến 21:30, bước 15 phút', () => {
    expect(START_TIMES[0]).toBe('07:00');
    expect(START_TIMES.at(-1)).toBe('21:15');
    expect(END_TIMES[0]).toBe('07:15');
    expect(END_TIMES.at(-1)).toBe('21:30');
    expect(START_TIMES).toHaveLength(58);
  });

  test('ghép ngày và giờ thành khoảng, thiếu ô nào thì null', () => {
    const d = dayjs('2026-12-10');
    expect(show(joinSlot({ date: d, start: '08:15', end: '10:00' }))).toBe('10 08:15-10 10:00');
    expect(joinSlot({ date: d, start: '08:15', end: null })).toBeNull();
    expect(joinSlot({ date: null, start: '08:15', end: '10:00' })).toBeNull();
  });

  test('tách khoảng thành ngày và giờ, không có khoảng thì để trống', () => {
    const s = splitSlot([at('13:30'), at('15:00')]);
    expect([s.date.format('DD/MM'), s.start, s.end]).toEqual(['10/12', '13:30', '15:00']);
    expect(splitSlot(null)).toEqual({ date: null, start: null, end: null });
  });

  test('chọn giờ bắt đầu mà giờ kết thúc trống hoặc không sau giờ bắt đầu thì kết thúc là 2 giờ sau, tối đa 21:30', () => {
    expect(withStart({ date: null, start: null, end: null }, '08:00').end).toBe('10:00');
    expect(withStart({ date: null, start: '07:00', end: '09:00' }, '09:00').end).toBe('11:00');
    expect(withStart({ date: null, start: '07:00', end: '12:00' }, '09:00').end).toBe('12:00');
    expect(withStart({ date: null, start: null, end: null }, '20:45').end).toBe('21:30');
  });
});
