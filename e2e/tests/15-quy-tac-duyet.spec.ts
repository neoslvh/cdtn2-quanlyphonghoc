import { APIRequestContext, expect, test } from '@playwright/test';
import { ACCOUNTS, apiToken, cleanupCreated, createRequest, loginAs, runTag } from './support';

// E2E-18: cấu hình quy tắc duyệt (SCRUM-21, TC-FR16-01, TC-FR16-02) và chuỗi duyệt theo quy tắc (SCRUM-17).
// Quy tắc là cấu hình chung của hệ thống nên mọi thay đổi trong bộ test được trả lại như cũ ở afterAll.
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
type Rule = { id: string; code: string; priority: number; active: boolean; condition: Record<string, unknown> };
let saved: Rule[] = [];
const rulesOf = async (request: APIRequestContext): Promise<Rule[]> =>
  (await (await request.get('/api/approval-rules', { headers: auth(await apiToken(request, ACCOUNTS.admin.email)) })).json()).items;
const farDay = () => 150 + Math.floor(Math.random() * 1200);

test.describe('E2E-18 quy tắc duyệt', () => {
  test.beforeAll(async ({ request }) => { saved = await rulesOf(request); });
  test.afterAll(async ({ request }) => {
    const headers = auth(await apiToken(request, ACCOUNTS.admin.email));
    for (const r of saved) await request.patch(`/api/approval-rules/${r.id}`, { headers, data: { priority: r.priority, active: r.active, condition: r.condition } });
    // Quy tắc thử thêm trong lần chạy này được tắt để không ảnh hưởng phiếu khác.
    for (const r of (await rulesOf(request)).filter((x) => x.code.startsWith('E2E_'))) await request.patch(`/api/approval-rules/${r.id}`, { headers, data: { active: false } });
    await cleanupCreated(request);
  });

  test('quản trị viên sửa ngưỡng Ban Giám hiệu trên giao diện; phiếu gửi sau áp dụng ngưỡng mới; nhật ký có thay đổi', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.admin.email, '/admin/approval-rules');
    await expect(page.getByText('Chức năng cấu hình quy tắc duyệt chưa có API ở máy chủ')).toHaveCount(0);
    const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: 'BGH_TU_200' });
    await expect(row).toContainText('từ 200 người');
    await row.getByRole('button', { name: 'Sửa' }).click();
    const modal = page.locator('.ant-modal');
    await modal.getByLabel('Từ số người').fill('100');
    await modal.getByRole('button', { name: 'Lưu' }).click();
    await expect(page.getByText('Đã cập nhật quy tắc')).toBeVisible();
    await expect(row).toContainText('từ 100 người');

    // Phiếu 120 người giờ cần văn bản Ban Giám hiệu.
    const r = await createRequest(request, { purpose: `Ngưỡng mới ${runTag()}`, daysAhead: farDay(), hour: 9, room: 'C.03.01', participantCount: 120, submit: false });
    const sent = await request.post(`/api/requests/${r.id}/submit`, { headers: auth(await apiToken(request, ACCOUNTS.requester.email)) });
    expect([sent.status(), (await sent.json()).error.message]).toEqual([422, 'Hoạt động từ 100 người trở lên cần đính kèm văn bản của Ban Giám hiệu.']);

    const bgh = (await rulesOf(request)).find((x) => x.code === 'BGH_TU_200')!;
    const log = await (await request.get(`/api/audit-logs?action=APPROVAL_RULE_UPDATED&entityId=${bgh.id}`, { headers: auth(await apiToken(request, ACCOUNTS.admin.email)) })).json();
    expect(log.items[0]).toMatchObject({ entityType: 'approval_rule', before: { condition: { minParticipants: 200 } }, after: { condition: { minParticipants: 100 } } });
  });

  test('tắt quy tắc buổi tối bằng công tắc: phiếu sau 18:00 không còn bước Trung tâm Hỗ trợ Sinh viên', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.admin.email, '/admin/approval-rules');
    await page.getByRole('switch', { name: 'Bật quy tắc TTHTSV_BUOI_TOI' }).click();
    await expect(page.getByRole('switch', { name: 'Bật quy tắc TTHTSV_BUOI_TOI' })).not.toBeChecked();
    // Danh sách tải lại sau khi bật tắt nên cảnh báo khoảng giờ không còn quy tắc khung giờ nào phủ hiện ngay.
    await expect(page.getByText('Chưa có quy tắc khung giờ nào phủ 18:00 đến 21:30')).toBeVisible();
    const r = await createRequest(request, { purpose: `Tắt buổi tối ${runTag()}`, daysAhead: farDay(), hour: 19, room: 'B.05.04' });
    expect(r.steps.map((s) => s.organizationName)).toEqual(['Phòng Quản trị cơ sở vật chất']);
  });

  test('thêm quy tắc mới; mã trùng báo lỗi ngay dưới ô nhập', async ({ page, request }) => {
    const code = `E2E_${runTag()}`;
    await loginAs(page, request, ACCOUNTS.admin.email, '/admin/approval-rules');
    for (const c of [code, code]) {
      await page.getByRole('button', { name: 'Thêm quy tắc' }).click();
      const modal = page.locator('.ant-modal');
      await modal.getByLabel('Mã quy tắc').fill(c);
      await modal.getByLabel('Tên quy tắc').fill('Quy tắc thử E2E');
      await modal.getByLabel('Đơn vị xử lý').click();
      await page.locator('.ant-select-item-option').filter({ hasText: 'Ban Giám hiệu' }).last().click();
      await modal.getByLabel('Từ số người').fill('4000');
      await modal.getByRole('button', { name: 'Lưu' }).click();
    }
    await expect(page.locator('.ant-modal').getByText('Mã quy tắc đã tồn tại.')).toBeVisible();
    await page.locator('.ant-modal').getByRole('button', { name: 'Hủy' }).click();
    await expect(page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: code })).toContainText('từ 4000 người');
  });

  test('BR-02: quản trị viên đổi số ngày làm việc phải gửi trước trên giao diện; phiếu gửi sau áp dụng giá trị mới', async ({ page, request }) => {
    const headers = auth(await apiToken(request, ACCOUNTS.admin.email));
    try {
      await loginAs(page, request, ACCOUNTS.admin.email, '/admin/approval-rules');
      const input = page.getByLabel('Số ngày làm việc phải gửi trước');
      await expect(input).toHaveValue('3');
      await input.fill('10');
      await page.locator('.panel').filter({ hasText: 'Thời hạn gửi yêu cầu' }).getByRole('button', { name: 'Lưu' }).click();
      await expect(page.getByText('Đã lưu: gửi yêu cầu trước ít nhất 10 ngày làm việc')).toBeVisible();
      const r = await createRequest(request, { purpose: `Thời hạn ${runTag()}`, daysAhead: 6, hour: 9, room: 'C.03.01', submit: false });
      const sent = await request.post(`/api/requests/${r.id}/submit`, { headers: auth(await apiToken(request, ACCOUNTS.requester.email)) });
      expect([sent.status(), (await sent.json()).error.message]).toEqual([422, 'Phải gửi yêu cầu trước giờ sử dụng ít nhất 10 ngày làm việc.']);
    } finally {
      await request.patch('/api/settings', { headers, data: { leadWorkdays: 3 } });
    }
  });
});

