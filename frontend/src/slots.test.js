import dayjs from 'dayjs';
import { describe, expect, test } from 'vitest';
import { nearestSlot } from './slots';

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
