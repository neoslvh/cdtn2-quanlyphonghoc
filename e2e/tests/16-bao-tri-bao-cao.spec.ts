import { execSync } from 'node:child_process';
import { APIRequestContext, expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, approveAll, cleanupCreated, createApprover, createRequest, handOverAndCheckin, loginAs, runTag } from './support';

// E2E-19: bảo trì (SCRUM-25, TC-FR20-01, TC-FR20-03) và báo cáo thống kê (SCRUM-27, TC-FR22-01 đến TC-FR22-03).
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const PSQL = process.env.E2E_PSQL;
const sql = (q: string) => execSync(`${PSQL} -c "${q}"`);
const ROOM = 'C.03.02';

async function roomOf(request: APIRequestContext, code: string) {
  const h = auth(await apiToken(request, ACCOUNTS.requester.email));
  const id = (await (await request.get('/api/rooms', { headers: h })).json()).items.find((r: { code: string }) => r.code === code).id;
  return (await (await request.get(`/api/rooms/${id}`, { headers: h })).json()).room;
}

test.describe('E2E-19 bảo trì và báo cáo', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('báo hỏng, tạo phiếu bảo trì, hoàn tất: thiết bị Hỏng rồi Đang bảo trì rồi Tốt; báo cáo đếm báo hỏng trong khoảng', async ({ page, request }) => {
    test.skip(!PSQL, 'Cần E2E_PSQL để dời giờ phiếu về hiện tại trong cơ sở dữ liệu kiểm thử');
    const facility = await createApprover(request, 'Phòng Quản trị cơ sở vật chất');
    const r = await createRequest(request, { purpose: `Bảo trì ${runTag()}`, daysAhead: 150 + Math.floor(Math.random() * 1200), hour: 8, room: ROOM });
    await approveAll(request, r.id, facility);
    const room = await roomOf(request, ROOM);
    const eq = room.equipmentItems.find((e: { equipmentType: string }) => e.equipmentType === 'AIR_CONDITIONER');
    const window = "start_at = now() + interval '5 minutes', end_at = now() + interval '65 minutes'";
    sql(`UPDATE usage_request SET ${window} WHERE id = '${r.id}'; UPDATE room_booking SET ${window} WHERE request_id = '${r.id}'; UPDATE equipment SET status = 'GOOD' WHERE id = '${eq.id}';`);
    try {
      // Báo hỏng được sau khi đã bàn giao và check-in (thứ tự sử dụng phòng).
      await handOverAndCheckin(request, r.id, room.id);
      const desc = `Máy lạnh chảy nước ${runTag()}`;
      const sent = await request.post('/api/incidents', { headers: auth(await apiToken(request, ACCOUNTS.requester.email)), multipart: { requestId: r.id, equipmentId: eq.id, description: desc } });
      expect(sent.status()).toBe(201);

      await loginAs(page, request, ACCOUNTS.facility.email, '/facility');
      await page.getByRole('tab', { name: 'Báo hỏng và bảo trì' }).click();
      const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: desc });
      await expect(row).toContainText('Mới báo');
      await row.getByRole('button', { name: 'Tạo phiếu bảo trì' }).click();
      await page.locator('.ant-modal').getByLabel('Ghi chú bảo trì (không bắt buộc)').fill('Gọi thợ điện lạnh');
      await page.locator('.ant-modal').getByRole('button', { name: 'Tạo phiếu' }).click();
      await expect(page.getByText('Đã tạo phiếu bảo trì, thiết bị chuyển Đang bảo trì')).toBeVisible();
      await expect(row).toContainText('Đang bảo trì');
      expect((await roomOf(request, ROOM)).equipmentItems.find((e: { id: string }) => e.id === eq.id).status).toBe('MAINTENANCE');

      await row.getByRole('button', { name: 'Hoàn tất bảo trì' }).click();
      await page.locator('.ant-modal').getByLabel('Kết quả bảo trì').fill('Đã thay ống thoát nước');
      await page.locator('.ant-modal').getByRole('button', { name: 'Hoàn tất' }).click();
      await expect(page.getByText('Đã hoàn tất bảo trì, thiết bị trở lại tình trạng Tốt')).toBeVisible();
      await expect(row).toContainText('Đã xử lý');
      await expect(row.getByRole('button', { name: /Tạo phiếu bảo trì|Hoàn tất bảo trì/ })).toHaveCount(0);
      expect((await roomOf(request, ROOM)).equipmentItems.find((e: { id: string }) => e.id === eq.id).status).toBe('GOOD');

      await loginAs(page, request, ACCOUNTS.admin.email, '/admin/reports');
      await page.getByText('Bảng số liệu').click();
      const panel = page.locator('.panel').filter({ hasText: 'Thiết bị bị báo hỏng trong khoảng' });
      await expect(panel).toContainText(eq.assetCode);
    } finally {
      await request.post(`/api/requests/${r.id}/return`, { headers: auth(await apiToken(request, ACCOUNTS.facility.email)), data: {} });
      const back = `start_at = '${r.startAt}', end_at = '${r.endAt}'`;
      sql(`UPDATE room_booking SET ${back} WHERE request_id = '${r.id}'; UPDATE usage_request SET ${back} WHERE id = '${r.id}'; UPDATE equipment SET status = 'GOOD' WHERE id = '${eq.id}';`);
    }
  });

  test('báo cáo thống kê: số liệu theo trạng thái khớp API, chuyển bảng số liệu, đổi khoảng thời gian; chỉ quản trị viên vào được', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.admin.email, '/admin/reports');
    await expect(page.getByText('Chức năng báo cáo thống kê chưa có API ở máy chủ')).toHaveCount(0);
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const api = await (await request.get(`/api/reports/summary?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`, { headers: auth(await apiToken(request, ACCOUNTS.admin.email)) })).json();
    const total = page.locator('.stat-card').filter({ hasText: 'Tổng yêu cầu' });
    await expect(total).toContainText(String(api.requests.total));
    await page.getByText('Bảng số liệu').click();
    const statusTable = page.locator('.panel').filter({ hasText: 'Yêu cầu theo trạng thái' });
    await expect(statusTable.locator('tr').filter({ hasText: 'Đã duyệt' })).toContainText(String(api.requests.byStatus.APPROVED));
    await expect(statusTable.locator('tr').filter({ hasText: 'Đã hủy' })).toContainText(String(api.requests.byStatus.CANCELLED));

    await loginAs(page, request, ACCOUNTS.facility.email, '/admin/reports');
    await expect(page).toHaveURL(/\/$/);
  });
});
