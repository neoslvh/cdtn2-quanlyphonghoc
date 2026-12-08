import { execSync } from 'node:child_process';
import { APIRequestContext, expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, approveAll, cleanupCreated, createApprover, createRequest, handOverAndCheckin, loginAs, runTag } from './support';

const handover = async (request: APIRequestContext, id: string) =>
  expect((await request.post(`/api/requests/${id}/handover`, { headers: auth(await apiToken(request, ACCOUNTS.facility.email)), data: {} })).status()).toBe(200);

// E2E-15: mã QR (SCRUM-10), check-in (SCRUM-23), báo hỏng (SCRUM-24) trên hệ thống thật.
// Dùng phòng C.03.02 vì các bộ test khác không đặt phòng này; thiết bị bị báo hỏng không tự trở lại Tốt khi chưa có bảo trì (SCRUM-25).
const ROOM = 'C.03.02';
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
// Lệnh psql tới cơ sở dữ liệu kiểm thử, ví dụ `docker exec qlphong-test-db psql -U qlphong -d qlphong`. Chỉ dùng để dời giờ
// phiếu về hiện tại (phiếu thật phải gửi trước ba ngày làm việc) và trả thiết bị về Tốt sau khi thử.
const PSQL = process.env.E2E_PSQL;
const sql = (q: string) => execSync(`${PSQL} -c "${q}"`);

async function roomOf(request: APIRequestContext, code: string) {
  const h = auth(await apiToken(request, ACCOUNTS.requester.email));
  const rooms = (await (await request.get('/api/rooms', { headers: h })).json()).items;
  const id = rooms.find((r: { code: string }) => r.code === code).id;
  return (await (await request.get(`/api/rooms/${id}`, { headers: h })).json()).room;
}
// Mã token in dưới hình QR (dòng chữ thứ hai trong ảnh SVG).
async function roomToken(request: APIRequestContext, roomId: string) {
  const svg = await (await request.get(`/api/rooms/${roomId}/qr`, { headers: auth(await apiToken(request, ACCOUNTS.facility.email)) })).text();
  return { svg, token: /<text[^>]*>[^<]*<\/text><text[^>]*>([^<]+)<\/text>/.exec(svg)![1] };
}
async function approvedRequest(request: APIRequestContext) {
  const facility = await createApprover(request, 'Phòng Quản trị cơ sở vật chất');
  const r = await createRequest(request, { purpose: `QR ${runTag()}`, daysAhead: 150 + Math.floor(Math.random() * 1200), hour: 7 + Math.floor(Math.random() * 12), room: ROOM });
  await approveAll(request, r.id, facility);
  return r;
}

test.describe('E2E-15 mã QR, check-in, báo hỏng', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('TC-FR05 nhân viên xem và in được mã QR phòng; quét mã mở đúng trang thông tin phòng', async ({ page, request }) => {
    const room = await roomOf(request, ROOM);
    const { svg, token } = await roomToken(request, room.id);
    expect(svg).toContain(`>${ROOM}</text>`);
    await loginAs(page, request, ACCOUNTS.facility.email, '/rooms');
    await page.getByPlaceholder('Tìm theo mã hoặc tên phòng').fill(ROOM);
    await page.getByPlaceholder('Tìm theo mã hoặc tên phòng').press('Enter');
    const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: ROOM });
    await row.getByRole('button', { name: 'QR' }).click();
    await expect(page.locator('img.qr-image')).toBeVisible();
    expect(await page.locator('img.qr-image').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
    await expect(page.getByRole('button', { name: 'In mã QR' })).toBeEnabled();

    await loginAs(page, request, ACCOUNTS.requester.email, `/qr/${token}`);
    await expect(page.getByRole('heading', { name: `Phòng ${ROOM}` })).toBeVisible();
    await expect(page.getByText('Sức chứa')).toBeVisible();
    await page.goto('/qr/khong-ton-tai');
    await expect(page.getByText('Mã QR không hợp lệ')).toBeVisible();
  });

  test('TC-FR18 check-in sai phòng hoặc sai giờ bị từ chối ngay trên trang chi tiết phiếu', async ({ page, request }) => {
    const r = await approvedRequest(request);
    const room = await roomOf(request, ROOM);
    const other = await roomOf(request, 'D.02.01');
    await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
    // Thứ tự sử dụng phòng: chưa bàn giao thì chưa check-in được.
    await expect(page.getByText('Phòng chưa được bàn giao')).toBeVisible();
    await expect(page.getByLabel('Mã QR phòng')).toHaveCount(0);
    await handover(request, r.id);
    await page.reload();
    const input = page.getByLabel('Mã QR phòng');
    await input.fill((await roomToken(request, other.id)).token);
    await page.getByRole('button', { name: 'Xác nhận check-in' }).click();
    await expect(page.getByText(`Mã QR không phải của phòng ${ROOM}.`)).toBeVisible();
    // Quét bằng camera ra đường dẫn đầy đủ; máy chủ lấy token ở cuối đường dẫn. Phiếu ở xa trong tương lai nên sai giờ.
    await input.fill(`https://qlphong.test/qr/${(await roomToken(request, room.id)).token}`);
    await page.getByRole('button', { name: 'Xác nhận check-in' }).click();
    await expect(page.getByText(/^Chỉ check-in được từ \d{2}:\d{2} \d{2}\/\d{2}\/\d{4} đến \d{2}:\d{2} \d{2}\/\d{2}\/\d{4}\.$/)).toBeVisible();
    await expect(page.getByText('Chưa check-in')).toBeVisible();
  });

  // Báo hỏng chỉ sau khi đã check-in (thứ tự sử dụng phòng). Phiếu E2E ở xa trong tương lai nên chưa check-in được:
  // kiểm không có nút báo hỏng, API chặn và thiết bị giữ nguyên. Ca gửi thành công nằm ở test cần E2E_PSQL bên dưới.
  test('TC-FR19 báo hỏng: chưa check-in thì không có nút báo hỏng, máy chủ chặn, thiết bị giữ nguyên', async ({ page, request }) => {
    const r = await approvedRequest(request);
    await handover(request, r.id);
    const room = await roomOf(request, ROOM);
    const eq = room.equipmentItems.find((e: { equipmentType: string; status: string }) => e.equipmentType === 'MICROPHONE');
    await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
    await expect(page.getByLabel('Mã QR phòng')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Báo hỏng thiết bị' })).toHaveCount(0);
    const sent = await request.post('/api/incidents', { headers: auth(await apiToken(request, ACCOUNTS.requester.email)), multipart: { requestId: r.id, equipmentId: eq.id, description: `Micro rè ${runTag()}` } });
    expect([sent.status(), (await sent.json()).error.message]).toEqual([409, 'Cần check-in tại phòng trước khi báo hỏng thiết bị.']);
    const after = await roomOf(request, ROOM);
    expect(after.equipmentItems.find((e: { id: string }) => e.id === eq.id).status).toBe(eq.status);
  });

  test('TC-FR18-01, TC-FR19-02 trong giờ dùng phòng: check-in thành công, báo hỏng kèm ảnh, nhân viên thấy trong danh sách', async ({ page, request }) => {
    test.skip(!PSQL, 'Cần E2E_PSQL để dời giờ phiếu về hiện tại trong cơ sở dữ liệu kiểm thử');
    const r = await approvedRequest(request);
    const room = await roomOf(request, ROOM);
    const eq = room.equipmentItems.find((e: { equipmentType: string }) => e.equipmentType === 'AIR_CONDITIONER');
    const desc = `Máy lạnh không mát ${runTag()}`;
    const window = "start_at = now() + interval '5 minutes', end_at = now() + interval '65 minutes'";
    sql(`UPDATE usage_request SET ${window} WHERE id = '${r.id}'; UPDATE room_booking SET ${window} WHERE request_id = '${r.id}'; UPDATE equipment SET status = 'GOOD' WHERE id = '${eq.id}';`);
    try {
      await handover(request, r.id);
      await loginAs(page, request, ACCOUNTS.requester.email, `/requests/${r.id}`);
      await page.getByLabel('Mã QR phòng').fill(`https://qlphong.test/qr/${(await roomToken(request, room.id)).token}`);
      await page.getByRole('button', { name: 'Xác nhận check-in' }).click();
      await expect(page.getByText(/^Đã check-in lúc /)).toBeVisible();

      await page.getByRole('button', { name: 'Báo hỏng thiết bị' }).click();
      const modal = page.locator('.ant-modal');
      await modal.getByRole('button', { name: 'Gửi báo hỏng' }).click();
      await expect(modal.getByText('Chọn thiết bị bị hỏng')).toBeVisible();
      await expect(modal.getByText('Mô tả tình trạng hỏng')).toBeVisible();
      await modal.locator('.ant-select').click();
      await page.locator('.ant-select-item-option').filter({ hasText: eq.assetCode }).click();
      await modal.getByPlaceholder(/Máy chiếu không lên hình/).fill(desc);
      await modal.locator('input[type=file]').setInputFiles({ name: 'may-lanh.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]) });
      await modal.getByRole('button', { name: 'Gửi báo hỏng' }).click();
      await expect(page.getByText('Đã gửi báo hỏng, nhân viên cơ sở vật chất sẽ xử lý')).toBeVisible();
      expect((await roomOf(request, ROOM)).equipmentItems.find((e: { id: string }) => e.id === eq.id).status).toBe('BROKEN');

      await loginAs(page, request, ACCOUNTS.facility.email, '/facility');
      await page.getByRole('tab', { name: 'Báo hỏng và bảo trì' }).click();
      const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: desc });
      await expect(row).toContainText(eq.assetCode);
      await expect(row).toContainText(ROOM);
      await expect(row).toContainText(r.code);
    } finally {
      // Trả phiếu về giờ cũ để lần chạy sau không trùng lượt đặt; chưa có phiếu bảo trì (SCRUM-25) nên đưa thiết bị về Tốt bằng SQL.
      const back = `start_at = '${r.startAt}', end_at = '${r.endAt}'`;
      sql(`UPDATE room_booking SET ${back} WHERE request_id = '${r.id}'; UPDATE usage_request SET ${back} WHERE id = '${r.id}'; UPDATE equipment SET status = 'GOOD' WHERE id = '${eq.id}';`);
    }
  });

  test('SRS mục 3.3: đang dùng phòng thì quét mã QR trên thiết bị có nút Báo hỏng thiết bị này, thiết bị được chọn sẵn', async ({ page, request }) => {
    test.skip(!PSQL, 'Cần E2E_PSQL để dời giờ phiếu về hiện tại trong cơ sở dữ liệu kiểm thử');
    const r = await approvedRequest(request);
    const room = await roomOf(request, ROOM);
    const eq = room.equipmentItems.find((e: { equipmentType: string }) => e.equipmentType === 'MICROPHONE');
    const desc = `Micro rè khi quét QR ${runTag()}`;
    const window = "start_at = now() + interval '5 minutes', end_at = now() + interval '65 minutes'";
    sql(`UPDATE usage_request SET ${window} WHERE id = '${r.id}'; UPDATE room_booking SET ${window} WHERE request_id = '${r.id}'; UPDATE equipment SET status = 'GOOD' WHERE id = '${eq.id}';`);
    try {
      // Chưa check-in thì trang mã QR thiết bị chỉ có hướng dẫn, chưa có nút báo hỏng.
      await loginAs(page, request, ACCOUNTS.requester.email, `/qr/${eq.qrToken}`);
      await expect(page.getByText('Báo hỏng được khi đang dùng phòng của thiết bị này')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Báo hỏng thiết bị này' })).toHaveCount(0);

      await handOverAndCheckin(request, r.id, room.id);
      await page.reload();
      await page.getByRole('button', { name: 'Báo hỏng thiết bị này' }).click();
      const modal = page.locator('.ant-modal');
      await expect(modal.locator('.ant-select')).toContainText(eq.assetCode);
      await modal.getByPlaceholder(/Máy chiếu không lên hình/).fill(desc);
      await modal.getByRole('button', { name: 'Gửi báo hỏng' }).click();
      await expect(page.getByText('Đã gửi báo hỏng, nhân viên cơ sở vật chất sẽ xử lý')).toBeVisible();
      expect((await roomOf(request, ROOM)).equipmentItems.find((e: { id: string }) => e.id === eq.id).status).toBe('BROKEN');
    } finally {
      await request.post(`/api/requests/${r.id}/return`, { headers: auth(await apiToken(request, ACCOUNTS.facility.email)), data: {} });
      const back = `start_at = '${r.startAt}', end_at = '${r.endAt}'`;
      sql(`UPDATE room_booking SET ${back} WHERE request_id = '${r.id}'; UPDATE usage_request SET ${back} WHERE id = '${r.id}'; UPDATE equipment SET status = 'GOOD' WHERE id = '${eq.id}';`);
    }
  });
});
