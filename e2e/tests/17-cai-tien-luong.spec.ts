import { execSync } from 'node:child_process';
import { APIRequestContext, expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, approveAll, cleanupCreated, createApprover, createRequest, loginAs, runTag } from './support';

// E2E-20: các điểm chỉnh luồng đợt B. Cảnh báo phiếu chờ duyệt tranh cùng phòng (điểm 1), nhắc phòng quá giờ chưa nhận
// trả (điểm 4), báo phiếu đã duyệt sắp dùng khi thiết bị trong phòng hỏng (điểm 5).
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const PSQL = process.env.E2E_PSQL;
const sql = (q: string) => execSync(`${PSQL} -c "${q}"`);
const farDay = () => 150 + Math.floor(Math.random() * 1200);

async function roomOf(request: APIRequestContext, code: string) {
  const h = auth(await apiToken(request, ACCOUNTS.requester.email));
  const id = (await (await request.get('/api/rooms', { headers: h })).json()).items.find((r: { code: string }) => r.code === code).id;
  return (await (await request.get(`/api/rooms/${id}`, { headers: h })).json()).room;
}

test.describe('E2E-20 chỉnh luồng đợt B', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('gửi phiếu trùng phòng, trùng giờ với phiếu đang chờ duyệt: vẫn gửi được, có cảnh báo; người duyệt cũng thấy cảnh báo', async ({ page, request }) => {
    const day = farDay();
    const first = await createRequest(request, { purpose: `Tranh phòng A ${runTag()}`, daysAhead: day, hour: 9, room: 'D.02.01' });
    const second = await createRequest(request, { purpose: `Tranh phòng B ${runTag()}`, daysAhead: day, hour: 9, room: 'D.02.01', submit: false });

    await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${second.id}/edit`);
    await page.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await expect(page.getByText(`Đã gửi yêu cầu ${second.code}`)).toBeVisible();
    const warn = page.locator('.ant-alert-warning').filter({ hasText: 'đang chờ duyệt cùng phòng' });
    await expect(warn).toContainText('Có 1 yêu cầu khác đang chờ duyệt cùng phòng, trùng khung giờ');
    await expect(warn).toContainText(first.code);

    await loginAs(page, request, ACCOUNTS.approver.email, `/requests/${first.id}`);
    const seen = page.locator('.ant-alert-warning').filter({ hasText: 'đang chờ duyệt cùng phòng' });
    await expect(seen).toContainText(second.code);
    await expect(seen).toContainText('Yêu cầu nào được duyệt xong bước cuối trước sẽ giữ phòng');
  });

  test('thiết bị trong phòng chuyển Hỏng: người đăng ký của phiếu đã duyệt sắp dùng phòng nhận thông báo', async ({ page, request }) => {
    const facility = await createApprover(request, 'Phòng Quản trị cơ sở vật chất');
    const r = await createRequest(request, { purpose: `Thiết bị hỏng ${runTag()}`, daysAhead: farDay(), hour: 8, room: 'B.05.04' });
    await approveAll(request, r.id, facility);
    const eq = (await roomOf(request, 'B.05.04')).equipmentItems.find((e: { equipmentType: string }) => e.equipmentType === 'PROJECTOR');
    const staff = auth(await apiToken(request, ACCOUNTS.facility.email));
    const body = (status: string) => ({ assetCode: eq.assetCode, name: eq.name, equipmentType: eq.equipmentType, status, roomId: eq.room.id });
    try {
      expect((await request.patch(`/api/equipment/${eq.id}`, { headers: staff, data: body('BROKEN') })).status()).toBe(200);
      await loginAs(page, request, ACCOUNTS.requester.email, '/notifications');
      const item = page.locator('.notice').filter({ hasText: r.code }).first();
      await expect(item).toContainText('Phòng sắp sử dụng có thay đổi');
      await expect(item).toContainText(`Thiết bị ${eq.assetCode}`);
      await expect(item).toContainText('có thể bị ảnh hưởng');
    } finally {
      await request.patch(`/api/equipment/${eq.id}`, { headers: staff, data: body('GOOD') });
    }
  });

  test('phòng đã bàn giao quá giờ kết thúc mà chưa nhận trả: nhân viên cơ sở vật chất nhận nhắc một lần', async ({ page, request }) => {
    test.skip(!PSQL, 'Cần E2E_PSQL để dời giờ phiếu về hiện tại trong cơ sở dữ liệu kiểm thử');
    test.setTimeout(150_000);
    const facility = await createApprover(request, 'Phòng Quản trị cơ sở vật chất');
    const r = await createRequest(request, { purpose: `Chưa trả ${runTag()}`, daysAhead: farDay(), hour: 8, room: 'A.10.02' });
    await approveAll(request, r.id, facility);
    const staff = auth(await apiToken(request, ACCOUNTS.facility.email));
    const move = (w: string) => sql(`UPDATE usage_request SET ${w} WHERE id = '${r.id}'; UPDATE room_booking SET ${w} WHERE request_id = '${r.id}';`);
    try {
      move("start_at = now() + interval '5 minutes', end_at = now() + interval '65 minutes'");
      expect((await request.post(`/api/requests/${r.id}/handover`, { headers: staff, data: {} })).status()).toBe(200);
      // Dời giờ kết thúc về 20 phút trước: máy chủ quét mỗi phút nên chờ tối đa hơn một phút.
      move("start_at = now() - interval '80 minutes', end_at = now() - interval '20 minutes'");
      const reminders = async () =>
        (await (await request.get('/api/notifications?pageSize=50', { headers: staff })).json()).items.filter((n: { requestId: string; title: string }) => n.requestId === r.id && n.title === 'Phòng chưa được nhận trả').length;
      await expect.poll(reminders, { timeout: 90_000, intervals: [5_000] }).toBe(1);

      await loginAs(page, request, ACCOUNTS.facility.email, '/notifications');
      const item = page.locator('.notice').filter({ hasText: r.code }).first();
      await expect(item).toContainText('Phòng chưa được nhận trả');
      await expect(item).toContainText('chưa nhận trả phòng');
      // Lần quét sau không nhắc lại.
      await page.waitForTimeout(65_000);
      expect(await reminders()).toBe(1);
    } finally {
      await request.post(`/api/requests/${r.id}/return`, { headers: staff, data: {} });
      const back = `start_at = '${r.startAt}', end_at = '${r.endAt}'`;
      move(back);
    }
  });
});

// E2E-21: hủy yêu cầu đã duyệt trước giờ bắt đầu (điểm 2): bắt buộc lý do, trả phòng, báo Phòng Quản trị cơ sở vật chất.
test.describe('E2E-21 hủy yêu cầu đã duyệt', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('người đăng ký hủy phiếu đã duyệt: phải nhập lý do, hủy xong phòng trống lại, nhân viên cơ sở vật chất nhận thông báo', async ({ page, request }) => {
    const facility = await createApprover(request, 'Phòng Quản trị cơ sở vật chất');
    const r = await createRequest(request, { purpose: `Hủy đã duyệt ${runTag()}`, daysAhead: farDay(), hour: 10, room: 'C.03.01' });
    await approveAll(request, r.id, facility);
    const free = async () => {
      const q = new URLSearchParams({ from: r.startAt, to: r.endAt, capacity: '30', pageSize: '100' });
      const items = (await (await request.get(`/api/rooms/available?${q}`, { headers: auth(await apiToken(request, ACCOUNTS.requester.email)) })).json()).items;
      return items.some((x: { code: string }) => x.code === 'C.03.01');
    };
    expect(await free()).toBe(false);

    await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
    await page.getByRole('button', { name: 'Hủy yêu cầu' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('phòng được trả lại lịch trống');
    await dialog.getByRole('button', { name: 'Hủy yêu cầu' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Nhập lý do hủy yêu cầu đã duyệt');
    await dialog.getByLabel('Lý do hủy').fill('Hoãn hoạt động sang học kỳ sau');
    await dialog.getByRole('button', { name: 'Hủy yêu cầu' }).click();
    await expect(page.getByText(`Đã hủy yêu cầu ${r.code}`)).toBeVisible();
    await expect(page.getByText('Lý do hủy: Hoãn hoạt động sang học kỳ sau')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hủy yêu cầu' })).toHaveCount(0);
    expect(await free()).toBe(true);

    await loginAs(page, request, ACCOUNTS.facility.email, '/notifications');
    const item = page.locator('.notice').filter({ hasText: r.code }).first();
    await expect(item).toContainText('Yêu cầu đã duyệt bị hủy');
    await expect(item).toContainText('Lý do: Hoãn hoạt động sang học kỳ sau');
  });
});
