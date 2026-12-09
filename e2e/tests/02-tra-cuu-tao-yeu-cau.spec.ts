import { expect, test } from '@playwright/test';
import { ACCOUNTS, dmy, loginAs, pickRange, pickTime, stamp, workdaysAhead } from './support';

// FR-06, FR-07, FR-08: tra cứu phòng trống, lập phiếu, gửi và các lỗi nghiệp vụ hiện đúng trên giao diện.
test.describe('E2E-03 tra cứu phòng trống (PB-06)', () => {
  test('nhập khung giờ và số người, kết quả chỉ có phòng đủ sức chứa và trạng thái Còn trống', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/rooms/search');
    const d = workdaysAhead(30);
    await pickRange(page, stamp(d, 8), stamp(d, 10));
    await page.getByPlaceholder('80').fill('100');
    await page.getByRole('button', { name: 'Tìm phòng' }).click();
    await expect(page.getByRole('heading', { name: /Phòng còn trống/ })).toBeVisible();
    const rows = page.locator('.ant-table-tbody tr.ant-table-row');
    await expect(rows.first()).toBeVisible();
    // Với 100 người chỉ còn A.10.02 (100 chỗ) và các hội trường, phòng 80 chỗ và 45 chỗ bị loại.
    await expect(page.locator('.ant-table-tbody')).not.toContainText('A.10.01');
    await expect(page.locator('.ant-table-tbody')).not.toContainText('B.05.04');
    await expect(page.locator('.ant-table-tbody')).toContainText('C.03.01');
    await expect(rows.first()).toContainText('Còn trống');
  });

  test('mở trang là thấy mọi phòng đang dùng được; loại phòng và từ khóa lọc ngay không cần chọn giờ', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/rooms/search');
    await expect(page.getByRole('heading', { name: /Phòng đang dùng được \(\d+\)/ })).toBeVisible();
    const rows = page.locator('.ant-table-tbody tr.ant-table-row');
    await expect(rows).toHaveCount(10);
    await page.locator('.ant-form-item').filter({ hasText: 'Loại phòng' }).locator('.ant-select').click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Hội trường' }).click();
    // Dữ liệu mẫu có năm hội trường: Trịnh Công Sơn, N2T1, D.03.01, B.09.01 và C.03.01.
    await expect(rows).toHaveCount(5);
    await page.getByLabel('Mã hoặc tên phòng').fill('trịnh công');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('A.01.01');
  });

  test('khung giờ gần nhất điền sẵn ngày giờ và chỉ còn phòng trống; giờ kết thúc tự đặt và không quá 21:30', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/rooms/search');
    await page.getByRole('button', { name: 'Khung giờ gần nhất' }).click();
    await expect(page.getByPlaceholder('Ngày sử dụng')).not.toHaveValue('');
    await expect(page.getByRole('heading', { name: /Phòng còn trống \(\d+\)/ })).toBeVisible();
    // Chọn giờ bắt đầu thì giờ kết thúc tự là 2 giờ sau, nhưng không vượt 21:30; danh sách giờ kết thúc dừng ở 21:30.
    await pickTime(page, 'Giờ bắt đầu', '20:00');
    const [, end] = await page.locator('.slot-picker .ant-select').all();
    await expect(end).toContainText('21:30');
    await page.getByRole('combobox', { name: 'Giờ kết thúc' }).click();
    await page.keyboard.type('21:45');
    await expect(page.locator('.ant-select-dropdown:visible .ant-select-item-option')).toHaveCount(0);
  });

  test('xóa lọc làm sạch form và quay về mọi phòng', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/rooms/search');
    const d = workdaysAhead(30);
    await pickRange(page, stamp(d, 8), stamp(d, 10));
    await page.getByPlaceholder('80').fill('30');
    await expect(page.getByRole('heading', { name: /Phòng còn trống/ })).toBeVisible();
    await page.getByRole('button', { name: 'Xóa lọc' }).click();
    await expect(page.getByRole('heading', { name: /Phòng đang dùng được/ })).toBeVisible();
    await expect(page.getByPlaceholder('80')).toHaveValue('');
  });
});

test.describe('E2E-04 tạo và gửi yêu cầu (PB-07)', () => {
  test('chọn phòng từ kết quả tra cứu, điền mục đích, gửi, nhận mã yêu cầu và tiến độ duyệt', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/rooms/search');
    const d = workdaysAhead(20);
    await pickRange(page, stamp(d, 14), stamp(d, 16));
    // Từ 90 người kết quả vừa một trang, D.02.01 (90 chỗ) chắc chắn hiện.
    await page.getByPlaceholder('80').fill('90');
    await page.getByRole('button', { name: 'Tìm phòng' }).click();
    const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: 'D.02.01' });
    await row.getByRole('button', { name: 'Chọn' }).click();
    await expect(page).toHaveURL(/\/requests\/new$/);
    // Phiếu được điền sẵn phòng, giờ và số người từ kết quả tra cứu.
    await expect(page.locator('.ant-select-content').filter({ hasText: 'D.02.01' })).toBeVisible();
    await expect(page.getByPlaceholder('Ngày sử dụng')).toHaveValue(dmy(d));
    await expect(page.locator('.slot-picker .ant-select').first()).toContainText('14:00');
    await page.getByPlaceholder(/Sinh hoạt chuyên đề/).fill('Sinh hoạt chuyên đề kiểm thử tự động');
    // Chọn phòng thì form tự điền sẵn các loại thiết bị phòng đang có, người dùng chỉ chỉnh số lượng.
    await expect(page.locator('.ant-select-content').filter({ hasText: /Micro \(có \d+\)/ })).toBeVisible();
    await page.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await expect(page.getByText(/Đã gửi yêu cầu REQ-\d+/)).toBeVisible();
    await expect(page.getByText('Đang duyệt')).toBeVisible();
    // Phòng Đào tạo là bước đầu, Phòng Quản trị cơ sở vật chất là bước cuối vì dưới 200 người không cần Ban Giám hiệu.
    await expect(page.locator('.ant-steps')).toContainText('Phòng Đào tạo');
    await expect(page.locator('.ant-steps')).toContainText('Phòng Quản trị cơ sở vật chất');
    await expect(page.locator('.ant-steps')).not.toContainText('Ban Giám hiệu');
  });

  test('gửi sát giờ sử dụng bị từ chối với thông báo ba ngày làm việc, phiếu vẫn ở nháp', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/requests/new');
    const d = workdaysAhead(1);
    await pickRange(page, stamp(d, 8), stamp(d, 10));
    await page.getByRole('spinbutton').first().fill('30');
    await page.getByPlaceholder(/Sinh hoạt chuyên đề/).fill('Gửi sát giờ');
    await page.locator('.ant-select').filter({ hasText: 'Chọn phòng' }).click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'A.10.01' }).click();
    await page.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await expect(page.getByText('Phải gửi yêu cầu trước giờ sử dụng ít nhất 3 ngày làm việc.')).toBeVisible();
    await expect(page.getByText(/Đã gửi yêu cầu/)).toHaveCount(0);
  });

  test('hoạt động từ 200 người mà chưa đính kèm văn bản Ban Giám hiệu thì bị từ chối', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/requests/new');
    const d = workdaysAhead(25);
    await pickRange(page, stamp(d, 8), stamp(d, 10));
    await page.getByRole('spinbutton').first().fill('220');
    await page.getByPlaceholder(/Sinh hoạt chuyên đề/).fill('Hội thảo lớn');
    await page.locator('.ant-select').filter({ hasText: 'Chọn phòng' }).click();
    // Danh sách phòng dài nên gõ mã để lọc rồi mới chọn.
    await page.keyboard.type('C.03.01');
    await page.locator('.ant-select-item-option').filter({ hasText: 'C.03.01' }).click();
    await page.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await expect(page.getByText('Hoạt động từ 200 người trở lên cần đính kèm văn bản của Ban Giám hiệu.')).toBeVisible();
  });

  test('số người vượt sức chứa phòng hiện cảnh báo ngay khi nhập và bị máy chủ từ chối khi gửi', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/requests/new');
    const d = workdaysAhead(25);
    await pickRange(page, stamp(d, 8), stamp(d, 10));
    await page.getByPlaceholder(/Sinh hoạt chuyên đề/).fill('Quá sức chứa');
    await page.locator('.ant-select').filter({ hasText: 'Chọn phòng' }).click();
    // Danh sách phòng dài nên gõ mã để lọc rồi mới chọn.
    await page.keyboard.type('B.05.04');
    await page.locator('.ant-select-item-option').filter({ hasText: 'B.05.04' }).click();
    await page.getByRole('spinbutton').first().fill('90');
    await expect(page.getByText(/vượt sức chứa của phòng B\.05\.04/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await expect(page.getByText(/Số người tham dự vượt sức chứa của phòng B\.05\.04 \(45 chỗ\)/)).toBeVisible();
  });

  test('chỉ người đăng ký mới có trang tạo yêu cầu', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.approver.email, '/requests/new');
    await expect(page).toHaveURL(/\/$/);
  });
});
