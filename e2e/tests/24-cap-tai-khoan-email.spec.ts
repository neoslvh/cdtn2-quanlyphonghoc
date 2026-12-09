import { expect, test } from '@playwright/test';
import { ACCOUNTS, PASSWORD, cleanupCreated, loginAs, runTag } from './support';

// Cấp tài khoản: máy chủ gửi mật khẩu tạm qua email cho người được cấp. Máy chủ E2E không cấu hình thư nên hộp thoại
// báo chưa gửi được và vẫn hiện mật khẩu để quản trị viên tự chuyển; người dùng đăng nhập bằng mật khẩu tạm rồi bị bắt đổi.
test('quản trị viên cấp tài khoản trên giao diện: báo trạng thái gửi email, người dùng đăng nhập và phải đổi mật khẩu', async ({ page, request }) => {
  const email = `email${runTag().toLowerCase()}@vlu.edu.vn`;
  await loginAs(page, request, ACCOUNTS.admin.email, '/admin/users');
  await page.getByRole('button', { name: 'Thêm tài khoản' }).click();
  const form = page.locator('.ant-modal').filter({ hasText: 'Thêm tài khoản' });
  await form.getByLabel('Họ và tên').fill('Người Thử Email');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Đơn vị').click();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Khoa Công nghệ thông tin' }).click();
  await form.getByLabel('Vai trò').click();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Người đăng ký' }).click();
  await form.getByRole('button', { name: 'Tạo tài khoản' }).click();

  const dialog = page.locator('.ant-modal-confirm');
  await expect(dialog).toContainText('Chưa gửi được email, hãy tự chuyển mật khẩu tạm');
  await expect(dialog).toContainText(email);
  const temp = (await dialog.locator('code').innerText()).trim();
  expect(temp).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{12}$/);
  await dialog.getByRole('button', { name: 'Đã sao chép' }).click();

  const res = await request.post('/api/auth/login', { data: { email, password: temp } });
  const body = await res.json();
  expect(body.user.mustChangePassword).toBe(true);
  // Dọn: đổi mật khẩu cho token dùng được rồi khóa tài khoản qua cleanupCreated.
  await request.post('/api/auth/change-password', { headers: { Authorization: `Bearer ${body.token}` }, data: { currentPassword: temp, newPassword: PASSWORD } });
  await cleanupCreated(request, [body.user.id]);
});
