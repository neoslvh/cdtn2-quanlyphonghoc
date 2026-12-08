import { execSync } from 'node:child_process';
import { APIRequestContext, expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, approveAll, cleanupCreated, createRequest, loginAs, roomQrToken, runTag } from './support';

// L3: phiếu đã duyệt xong hiện rõ cho người đăng ký, có lối check-in ngay ở Trang chủ và đầu trang chi tiết,
// không phải mở thông báo hay cuộn tìm khối Sử dụng phòng. Phòng G.04.01 không bộ test nào khác đặt.
const ROOM = 'G.04.01';
const PSQL = process.env.E2E_PSQL;
const sql = (q: string) => execSync(`${PSQL} -c "${q}"`);
const auth = async (request: APIRequestContext, email: string) => ({ Authorization: `Bearer ${await apiToken(request, email)}` });

async function approved(request: APIRequestContext) {
  const r = await createRequest(request, { purpose: `Đã duyệt ${runTag()}`, daysAhead: 150 + Math.floor(Math.random() * 1200), hour: 7 + Math.floor(Math.random() * 12), room: ROOM });
  await approveAll(request, r.id, ACCOUNTS.facility.email);
  return r;
}
const handover = async (request: APIRequestContext, id: string) =>
  expect((await request.post(`/api/requests/${id}/handover`, { headers: await auth(request, ACCOUNTS.facility.email), data: {} })).status()).toBe(200);

test.describe('L3 phiếu đã duyệt và lối check-in', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('chi tiết phiếu đã duyệt báo rõ bước tiếp theo, có nút check-in ở đầu trang sau khi bàn giao', async ({ page, request }) => {
    const r = await approved(request);
    await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
    const banner = page.getByRole('alert').filter({ hasText: 'Phiếu đã được duyệt' });
    await expect(banner).toContainText('Chờ nhân viên cơ sở vật chất bàn giao phòng');
    await expect(banner.getByRole('button', { name: 'Check-in' })).toHaveCount(0);

    await handover(request, r.id);
    await page.reload();
    await banner.getByRole('button', { name: 'Check-in' }).click();
    await expect(page.getByLabel('Mã QR phòng')).toBeFocused();
  });

  test('Trang chủ liệt kê phòng sắp dùng, bấm Check-in mở đúng phiếu và check-in được', async ({ page, request }) => {
    test.skip(!PSQL, 'Cần E2E_PSQL để dời giờ phiếu về hiện tại trong cơ sở dữ liệu kiểm thử');
    const r = await approved(request);
    const window = "start_at = now() + interval '5 minutes', end_at = now() + interval '65 minutes'";
    sql(`UPDATE usage_request SET ${window} WHERE id = '${r.id}'; UPDATE room_booking SET ${window} WHERE request_id = '${r.id}';`);
    try {
      await loginAs(page, request, ACCOUNTS.requester.email, '/');
      const card = page.locator('.upcoming-card').filter({ hasText: r.code });
      await expect(card).toContainText(ROOM);
      await expect(card).toContainText('Chờ bàn giao phòng');

      await handover(request, r.id);
      await page.reload();
      await card.getByRole('button', { name: 'Check-in' }).click();
      await expect(page).toHaveURL(new RegExp(`/requests/${r.id}`));
      const input = page.getByLabel('Mã QR phòng');
      await expect(input).toBeFocused();
      const rooms = (await (await request.get('/api/rooms', { headers: await auth(request, ACCOUNTS.requester.email) })).json()).items;
      await input.fill(await roomQrToken(request, rooms.find((x: { code: string }) => x.code === ROOM).id));
      await page.getByRole('button', { name: 'Xác nhận check-in' }).click();
      await expect(page.getByText(/^Đã check-in lúc /)).toBeVisible();

      await page.goto('/');
      await expect(card).toContainText('Đã check-in');
      await expect(card.getByRole('button', { name: 'Check-in' })).toHaveCount(0);
    } finally {
      const back = `start_at = '${r.startAt}', end_at = '${r.endAt}'`;
      sql(`UPDATE room_booking SET ${back} WHERE request_id = '${r.id}'; UPDATE usage_request SET ${back} WHERE id = '${r.id}';`);
    }
  });
});
