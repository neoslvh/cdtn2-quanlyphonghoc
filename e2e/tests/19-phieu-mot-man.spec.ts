import { expect, test } from '@playwright/test';
import { ACCOUNTS, approveAll, cleanupCreated, createRequest, loginAs, pickRange, runTag, stamp, workdaysAhead } from './support';

// E2E-21: tạo phiếu trên một màn, chọn phòng ngay trong phiếu theo giờ, số người, cơ sở và loại phòng.
test.describe('E2E-21 phiếu đề xuất một màn', () => {
  test.afterAll(async ({ request }) => cleanupCreated(request));

  test('danh sách phòng trong phiếu chỉ gồm phòng còn trống và đủ chỗ, lọc theo cơ sở; phòng đã được duyệt cùng giờ không còn; gửi được ngay', async ({ page, request }) => {
    const days = 150 + Math.floor(Math.random() * 1200);
    const d = workdaysAhead(days);
    // Hội trường C.03.01 đã được duyệt cho phiếu khác lúc 08:00 đến 09:00.
    const taken = await createRequest(request, { purpose: `Chiếm phòng ${runTag()}`, daysAhead: days, hour: 8, room: 'C.03.01' });
    await approveAll(request, taken.id, ACCOUNTS.facility.email);

    await loginAs(page, request, ACCOUNTS.requester.email, '/requests/new');
    await expect(page.getByRole('button', { name: 'Tra cứu phòng trống' })).toHaveCount(0);
    await expect(page.getByText('Chọn thời gian sử dụng để chỉ hiện phòng còn trống')).toBeVisible();
    await pickRange(page, stamp(d, 8), stamp(d, 9));
    await page.getByRole('spinbutton').first().fill('100');
    await page.locator('.ant-form-item').filter({ hasText: /^Cơ sở/ }).locator('.ant-select').click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Cơ sở 2' }).click();
    // Cơ sở 2 chỉ có C.03.01 đủ 100 chỗ nhưng đã bận nên không còn phòng nào.
    await expect(page.getByText('0 phòng còn trống trong khung giờ đã chọn')).toBeVisible();

    await pickRange(page, stamp(d, 10), stamp(d, 11));
    await expect(page.getByText('1 phòng còn trống trong khung giờ đã chọn')).toBeVisible();
    await page.locator('.ant-select').filter({ hasText: 'Chọn phòng' }).click();
    const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
    await expect(options).toHaveCount(1);
    await expect(options).toContainText('C.03.01');
    await options.click();
    await page.getByPlaceholder(/Sinh hoạt chuyên đề/).fill(`Phiếu một màn ${runTag()}`);
    await page.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await expect(page.getByText(/Đã gửi yêu cầu REQ-\d+/)).toBeVisible();
    await page.getByRole('button', { name: 'Tạo phiếu khác' }).click();
    await expect(page.getByPlaceholder(/Sinh hoạt chuyên đề/)).toHaveValue('');
  });
});
