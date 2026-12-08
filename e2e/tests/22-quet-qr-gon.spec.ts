import { APIRequestContext, expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, approveAll, cleanupCreated, createRequest, loginAs, runTag } from './support';

// U2: khối check-in không còn ô chọn camera. Máy có camera thì nút Quét QR đứng trước ô nhập mã;
// máy không có camera thì chỉ có ô nhập mã in dưới hình QR, kèm lời nhắc.
const ROOM = 'G.04.01';

async function handedOver(request: APIRequestContext) {
  const r = await createRequest(request, { purpose: `QR gọn ${runTag()}`, daysAhead: 150 + Math.floor(Math.random() * 1200), hour: 7 + Math.floor(Math.random() * 12), room: ROOM });
  await approveAll(request, r.id, ACCOUNTS.facility.email);
  const res = await request.post(`/api/requests/${r.id}/handover`, { headers: { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.facility.email)}` }, data: {} });
  expect(res.status()).toBe(200);
  return r;
}

test.describe('U2 quét QR gọn', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('máy không có camera: không có nút Quét QR, ô nhập mã hiện ngay kèm lời nhắc', async ({ page, request }) => {
    const r = await handedOver(request);
    await page.addInitScript(() => Object.defineProperty(navigator, 'mediaDevices', { value: undefined }));
    await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
    await expect(page.getByLabel('Mã QR phòng')).toBeVisible();
    await expect(page.getByText('Máy này không có camera')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Quét QR' })).toHaveCount(0);
  });

  test('máy có camera: nút Quét QR đứng trước ô nhập mã; khung quét không có ô chọn camera', async ({ page, request }) => {
    const r = await handedOver(request);
    // Giả một camera; mở camera bị từ chối để khung quét hiện lời nhắc thay vì hình.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        value: {
          enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'cam', label: 'Camera sau', groupId: '' }],
          getUserMedia: async () => { throw new DOMException('denied', 'NotAllowedError'); },
        },
      });
    });
    await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
    const scan = page.getByRole('button', { name: 'Quét QR' });
    const input = page.getByLabel('Mã QR phòng');
    await expect(scan).toBeVisible();
    const [s, i] = [await scan.boundingBox(), await input.boundingBox()];
    expect(s!.y).toBeLessThan(i!.y);

    await scan.click();
    const modal = page.locator('.ant-modal');
    await expect(modal.getByText('Chưa được cấp quyền dùng camera')).toBeVisible();
    await expect(modal.getByRole('combobox')).toHaveCount(0);
    await modal.getByRole('button', { name: 'Nhập mã' }).click();
    await expect(modal).toBeHidden();
    await expect(input).toBeFocused();
  });
});
