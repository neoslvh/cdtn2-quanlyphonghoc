import { expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, approveAll, cleanupCreated, createRequest, loginAs, runTag } from './support';

// Chi tiết phiếu đã bàn giao trên điện thoại: bảng Sử dụng phòng liệt kê mã tài sản dài, không có dấu cách
// (G.04.01-AIR_CONDITIONER-1), phải xuống dòng trong khung, không đẩy trang tràn ngang.
test.use({ viewport: { width: 375, height: 812 } });
test.afterAll(async ({ request }) => cleanupCreated(request));

test('điện thoại: chi tiết phiếu đã bàn giao không tràn ngang, thẻ thiết bị nằm trong khung', async ({ page, request }) => {
  const r = await createRequest(request, { purpose: `Di động ${runTag()}`, daysAhead: 150 + Math.floor(Math.random() * 1200), hour: 7 + Math.floor(Math.random() * 12), room: 'G.04.01' });
  await approveAll(request, r.id, ACCOUNTS.facility.email);
  const res = await request.post(`/api/requests/${r.id}/handover`, { headers: { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.facility.email)}` }, data: {} });
  expect(res.status()).toBe(200);
  await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
  const tag = page.locator('.ant-tag').filter({ hasText: 'G.04.01-AIR_CONDITIONER-1' });
  await expect(tag).toBeVisible();
  // Đo sau khi phông chữ web tải xong, vì phông thật rộng hơn phông dự phòng.
  await page.evaluate(() => document.fonts.ready);
  // Bảng và thẻ phải nằm gọn trong khung Sử dụng phòng, không bị khung cắt mất phần bên phải.
  const panel = (await page.locator('#su-dung-phong').boundingBox())!;
  const table = (await page.locator('#su-dung-phong .ant-descriptions-view').boundingBox())!;
  const box = (await tag.boundingBox())!;
  expect(table.x + table.width).toBeLessThanOrEqual(panel.x + panel.width);
  expect(box.x + box.width).toBeLessThanOrEqual(table.x + table.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
