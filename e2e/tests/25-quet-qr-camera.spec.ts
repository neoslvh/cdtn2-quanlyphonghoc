import { APIRequestContext, expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, approveAll, cleanupCreated, createRequest, loginAs, runTag } from './support';

// Lỗi khung quét đen: camera bật nhưng hình không hiện trong khung vì ZXing gắn luồng vào thẻ video ẩn.
// Dùng camera giả của Chrome để kiểm khung xem trước thật sự nhận luồng hình.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }, permissions: ['camera'] });

async function handedOver(request: APIRequestContext) {
  const r = await createRequest(request, { purpose: `QR camera ${runTag()}`, daysAhead: 150 + Math.floor(Math.random() * 1200), hour: 7 + Math.floor(Math.random() * 12), room: 'G.04.01' });
  await approveAll(request, r.id, ACCOUNTS.facility.email);
  const res = await request.post(`/api/requests/${r.id}/handover`, { headers: { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.facility.email)}` }, data: {} });
  expect(res.status()).toBe(200);
  return r;
}

test.afterAll(async ({ request }) => cleanupCreated(request));

test('khung quét QR hiện hình camera, đóng rồi mở lại vẫn hiện', async ({ page, request }) => {
  const r = await handedOver(request);
  await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
  const video = page.locator('.ant-modal .qr-video');
  const live = () => video.evaluate((v: HTMLVideoElement) => Boolean(v.srcObject) && v.videoWidth > 0 && !v.paused);
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Quét QR' }).click();
    await expect.poll(live).toBe(true);
    await page.locator('.ant-modal-close').click();
    await expect(page.locator('.ant-modal')).toBeHidden();
  }
});
