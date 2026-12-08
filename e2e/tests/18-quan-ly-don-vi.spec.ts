import { expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, loginAs, runTag } from './support';

// E2E-20: quản trị viên quản lý danh mục đơn vị (thêm, sửa, ngừng hoạt động, xóa đơn vị chưa dùng).
test.describe('E2E-20 quản lý đơn vị', () => {
  test('thêm đơn vị trên giao diện, đơn vị hiện trong biểu mẫu; ngừng hoạt động thì ẩn khỏi biểu mẫu; xóa được khi chưa dùng', async ({ page, request }) => {
    const name = `Khoa Thử ${runTag()}`;
    await loginAs(page, request, ACCOUNTS.admin.email, '/admin/organizations');
    await page.getByRole('button', { name: 'Thêm đơn vị' }).click();
    const modal = page.locator('.ant-modal');
    await modal.getByLabel('Tên đơn vị').fill(name);
    await modal.getByRole('button', { name: 'Lưu' }).click();
    const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: name });
    await expect(row).toContainText('Đơn vị đăng ký');
    await expect(row).toContainText('Hoạt động');

    const headers = { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.requester.email)}` };
    const listed = async () => (await (await request.get('/api/organizations', { headers })).json()).items.some((o: { name: string }) => o.name === name);
    expect(await listed()).toBe(true);

    await row.getByRole('button', { name: 'Ngừng hoạt động' }).click();
    // Chờ nút đổi thành Mở lại, tức là máy chủ đã lưu.
    await expect(row.getByRole('button', { name: 'Mở lại' })).toBeVisible();
    expect(await listed()).toBe(false);

    await row.getByRole('button', { name: 'Xóa' }).click();
    await page.locator('.ant-popconfirm').getByRole('button', { name: 'Xóa' }).click();
    await expect(row).toHaveCount(0);
  });

  test('đơn vị đã có người dùng không có nút xóa và không đổi được loại', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.admin.email, '/admin/organizations');
    const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: 'Phòng Đào tạo' });
    await expect(row).toContainText('Quản lý lịch học');
    await expect(row.getByRole('button', { name: 'Xóa' })).toHaveCount(0);
    await row.getByRole('button', { name: 'Sửa' }).click();
    await expect(page.locator('.ant-modal .ant-select-disabled')).toHaveCount(1);
  });
});
