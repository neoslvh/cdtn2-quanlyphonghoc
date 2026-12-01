import { expect, Page, test } from '@playwright/test';
import { ACCOUNTS, approveAll, cleanupCreated, createApprover, createRequest, loginAs, runTag } from './support';

// E2E-17: quản lý thiết bị (SCRUM-9, TC-FR04-01, TC-FR04-02) và lịch phòng (SCRUM-16, TC-FR11-01, TC-FR11-02).
// Thiết bị thử gắn vào kho (không phòng) để không đổi số thiết bị khả dụng của phòng mà các bộ test khác dùng.
async function fillEquipment(page: Page, v: { code: string; name: string; type: string; status?: string }) {
  const modal = page.locator('.ant-modal');
  await modal.getByLabel('Mã tài sản').fill(v.code);
  await modal.getByLabel('Tên thiết bị').fill(v.name);
  await modal.getByLabel('Loại').click();
  await page.locator('.ant-select-item-option').filter({ hasText: v.type }).last().click();
  if (v.status) {
    await modal.getByLabel('Tình trạng').click();
    await page.locator('.ant-select-item-option').filter({ hasText: v.status }).last().click();
  }
  await modal.getByRole('button', { name: 'Lưu' }).click();
}

test.describe('E2E-17 thiết bị và lịch phòng', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('thêm thiết bị, mã trùng bị chặn, đổi tình trạng sang Hỏng, xem mã QR', async ({ page, request }) => {
    const code = `E2E-${runTag()}`;
    await loginAs(page, request, ACCOUNTS.facility.email, '/equipment');
    await expect(page.getByText('Chức năng quản lý thiết bị chưa có API ở máy chủ')).toHaveCount(0);
    await page.getByRole('button', { name: 'Thêm thiết bị' }).click();
    await fillEquipment(page, { code, name: 'Micro thử E2E', type: 'Micro' });
    await expect(page.getByText('Đã thêm thiết bị')).toBeVisible();

    await page.getByRole('button', { name: 'Thêm thiết bị' }).click();
    await fillEquipment(page, { code: code.toLowerCase(), name: 'Trùng mã', type: 'Micro' });
    await expect(page.locator('.ant-modal').getByText('Mã tài sản đã tồn tại.')).toBeVisible();
    await page.locator('.ant-modal').getByRole('button', { name: 'Hủy' }).click();

    await page.getByLabel('Tìm thiết bị').fill(code);
    await page.getByLabel('Tìm thiết bị').press('Enter');
    const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: code });
    await expect(row).toContainText('Kho');
    await expect(row).toContainText('Tốt');
    await row.getByRole('button', { name: 'Sửa' }).click();
    const modal = page.locator('.ant-modal');
    await modal.getByLabel('Tình trạng').click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Hỏng' }).last().click();
    await modal.getByRole('button', { name: 'Lưu' }).click();
    await expect(page.getByText('Đã cập nhật thiết bị')).toBeVisible();
    await expect(row).toContainText('Hỏng');

    await row.getByRole('button', { name: 'Xem QR' }).click();
    await expect(page.locator('img.qr-image')).toBeVisible();
  });

  test('lịch phòng theo tuần và theo ngày hiện lượt đặt đã duyệt; chuyển tuần, chuyển ngày được', async ({ page, request }) => {
    const facility = await createApprover(request, 'Phòng Quản trị cơ sở vật chất');
    // Lượt đặt đã duyệt của các lần chạy trước không hủy được, nên thử ngày và giờ khác khi bị trùng.
    let r: Awaited<ReturnType<typeof createRequest>> | undefined;
    for (let i = 0; !r && i < 8; i++) {
      r = await createRequest(request, { purpose: `Lịch phòng ${runTag()}`, daysAhead: 8 + Math.floor(Math.random() * 12), hour: 7 + Math.floor(Math.random() * 12), room: 'A.10.02' }).catch((e) => {
        if (!String(e).includes('ROOM_CONFLICT')) throw e;
        return undefined;
      });
    }
    if (!r) throw new Error('Không tìm được khung giờ trống cho phòng A.10.02');
    await approveAll(request, r.id, facility);
    const start = new Date(r.startAt);

    await loginAs(page, request, ACCOUNTS.facility.email, '/rooms');
    await page.getByPlaceholder('Tìm theo mã hoặc tên phòng').fill('A.10.02');
    await page.getByPlaceholder('Tìm theo mã hoặc tên phòng').press('Enter');
    await page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: 'A.10.02' }).getByRole('button', { name: 'Lịch' }).click();
    const drawer = page.locator('.ant-drawer');
    // Lật tuần tới khi gặp tuần chứa phiếu (phiếu cách hôm nay 8 ngày làm việc).
    await expect(async () => {
      if (await drawer.getByText(r.code).count()) return;
      await drawer.getByRole('button', { name: 'Tuần sau' }).click();
      await expect(drawer.getByText(r.code)).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 20_000 });
    await expect(drawer.locator('li').filter({ hasText: r.code })).toContainText('Đã duyệt');

    await drawer.getByText('Theo ngày').click();
    const p2 = (n: number) => String(n).padStart(2, '0');
    const dayLabel = `${p2(start.getDate())}/${p2(start.getMonth() + 1)}/${start.getFullYear()}`;
    // Về hôm nay rồi bấm Ngày sau đúng số ngày tới ngày của phiếu.
    await drawer.getByRole('button', { name: 'Về hôm nay' }).click();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(start);
    target.setHours(0, 0, 0, 0);
    for (let i = Math.round((target.getTime() - today.getTime()) / 86_400_000); i > 0; i--) await drawer.getByRole('button', { name: 'Ngày sau' }).click();
    await expect(drawer.locator('.week-nav b')).toHaveText(dayLabel);
    await expect(drawer.getByText(r.code)).toBeVisible();
    await drawer.getByRole('button', { name: 'Ngày sau' }).click();
    await expect(drawer.getByText(r.code)).toHaveCount(0);
  });

  test('người đăng ký không vào được trang Thiết bị', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/equipment');
    await expect(page).toHaveURL(/\/$/);
  });
});
