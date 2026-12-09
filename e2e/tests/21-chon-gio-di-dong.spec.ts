import { expect, test } from '@playwright/test';
import { ACCOUNTS, loginAs } from './support';

// U1: trên điện thoại, khung giờ chọn bằng một ô ngày (lịch, không bật bàn phím) và hai ô giờ bước 15 phút.
test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

test('điện thoại: chạm chọn ngày trên lịch và giờ trong danh sách, không tràn ngang, ra phòng còn trống', async ({ page, request }) => {
  await loginAs(page, request, ACCOUNTS.requester.email, '/rooms/search');
  const date = page.getByPlaceholder('Ngày sử dụng');
  await expect(date).toHaveAttribute('readonly', '');
  await date.tap();
  // Ngày 15 tháng sau luôn ở tương lai.
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth() + 1, 15);
  const p2 = (n: number) => String(n).padStart(2, '0');
  await page.locator('.ant-picker-header-next-btn:visible').tap();
  await page.locator(`.ant-picker-cell[title="${day.getFullYear()}-${p2(day.getMonth() + 1)}-15"]`).tap();
  await expect(date).toHaveValue(`15/${p2(day.getMonth() + 1)}/${day.getFullYear()}`);

  await page.getByRole('combobox', { name: 'Giờ bắt đầu' }).tap();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: '08:00' }).tap();
  await expect(page.locator('.slot-picker .ant-select').nth(1)).toContainText('10:00');
  await expect(page.getByRole('heading', { name: /Phòng còn trống \(\d+\)/ })).toBeVisible();
  // Giờ kết thúc không chọn được trước giờ bắt đầu.
  await page.getByRole('combobox', { name: 'Giờ kết thúc' }).tap();
  // Danh sách ảo cuộn tới giờ đang chọn; cuộn lên đầu để thấy các mốc sớm.
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await options.first().hover();
  await page.mouse.wheel(0, -2000);
  await expect(options.and(page.locator('.ant-select-item-option-disabled')).first()).toContainText('07:15');

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
