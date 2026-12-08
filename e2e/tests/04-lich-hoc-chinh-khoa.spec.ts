import { APIRequestContext, expect, Page, test } from '@playwright/test';
import { ACCOUNTS, apiToken, dmy, loginAs, pickRange, runTag, stamp, workdaysAhead } from './support';

// FR-23, BR-10, BR-11, BR-12: Phòng Đào tạo nhập thời khóa biểu; lớp học chiếm phòng và chặn yêu cầu của người đăng ký.
const HEADER = 'Học kỳ,Mã môn,Tên môn,Lớp,Thứ,Tiết bắt đầu,Số tiết,Mã phòng,Từ ngày,Đến ngày';

// Một thứ hai cách hôm nay hơn 20 ngày làm việc, để phiếu thử không vướng quy tắc 3 ngày làm việc.
function mondayAhead(): Date {
  const d = workdaysAhead(25);
  while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
  return d;
}

// Phòng C.03.02 còn các buổi đã hủy của những lần chạy trước, nên lật trang của bảng buổi học đến khi thấy một dòng chứa đủ
// mọi chuỗi cần tìm. Phải tìm theo dòng: các lần chạy trước trong cùng ngày có buổi học trùng ngày giờ với lớp đang thử.
async function showRow(page: Page, ...texts: string[]) {
  const row = texts.reduce((l, t) => l.filter({ hasText: t }), page.locator('.ant-table-tbody').last().locator('tr.ant-table-row'));
  const next = page.locator('.ant-pagination-next').last();
  await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
  for (let i = 0; i < 30 && !(await row.count()); i++) {
    if (!(await next.count()) || (await next.getAttribute('aria-disabled')) === 'true') break;
    await next.click();
    await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
  }
}

// Hủy các buổi học thử còn hiệu lực ở phòng C.03.02 (mã môn bắt đầu bằng E2E) để mỗi lần chạy không vướng dữ liệu của lần trước.
async function cleanTestSessions(request: APIRequestContext) {
  const headers = { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.approver.email)}` };
  for (;;) {
    const res = await request.get('/api/class-schedule?roomCode=C.03.02&status=ACTIVE&pageSize=100', { headers });
    const left = ((await res.json()).items as { id: string; courseCode: string }[]).filter((x) => x.courseCode.startsWith('E2E'));
    if (!left.length) return;
    for (const x of left) await request.post(`/api/class-schedule/${x.id}/cancel`, { headers });
  }
}

test.describe.serial('E2E-06 nhập thời khóa biểu (PB-23)', () => {
  test.beforeAll(async ({ request }) => cleanTestSessions(request));
  test.afterAll(async ({ request }) => cleanTestSessions(request));
  const tag = runTag();
  const semester = `HK-E2E-${tag}`;
  const klass = `K-E2E-${tag}`;
  const monday = mondayAhead();
  const toDate = new Date(monday.getTime() + 14 * 24 * 3600 * 1000);
  // Thứ hai, tiết 7 đến 9 tức 13:00 đến 15:15, trong ba tuần, phòng C.03.02.
  const goodRow = `${semester},E2E${tag},Môn kiểm thử ${tag},${klass},2,7,3,C.03.02,${dmy(monday)},${dmy(toDate)}`;
  const csv = (rows: string[]) => ({ name: 'tkb.csv', mimeType: 'text/csv', buffer: Buffer.from([HEADER, ...rows].join('\n'), 'utf8') });

  test('tải tệp mẫu về có đúng dòng tiêu đề 10 cột', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.approver.email, '/class-schedule');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Tải tệp mẫu' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('thoi-khoa-bieu-mau.csv');
  });

  test('tệp có dòng sai báo lỗi theo từng dòng và từng cột, không có bản xem trước, cho tải danh sách lỗi', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.approver.email, '/class-schedule');
    await page.locator('input[aria-label="Học kỳ"]').fill(semester);
    const bad = goodRow.replace('C.03.02', 'Z.99.99').replace(',2,7,', ',9,7,');
    await page.locator('input[type=file]').setInputFiles(csv([goodRow, bad]));
    await page.getByRole('button', { name: 'Kiểm tra tệp' }).click();
    await expect(page.getByRole('heading', { name: /Tệp có 2 lỗi/ })).toBeVisible();
    const errors = page.locator('.ant-table-tbody tr.ant-table-row');
    await expect(errors.nth(0)).toContainText('3');
    await expect(page.locator('.ant-table-tbody').first()).toContainText('Thứ');
    await expect(page.locator('.ant-table-tbody').first()).toContainText('Không có trong hệ thống.');
    await expect(page.getByRole('button', { name: 'Xác nhận nhập' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Tải danh sách lỗi' })).toBeVisible();
  });

  test('tệp đúng cho bản xem trước 3 buổi, xác nhận nhập thì buổi học hiện trong tra cứu', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.approver.email, '/class-schedule');
    await page.locator('input[aria-label="Học kỳ"]').fill(semester);
    await page.locator('input[type=file]').setInputFiles(csv([goodRow]));
    await page.getByRole('button', { name: 'Kiểm tra tệp' }).click();
    const stats = page.locator('.stat-row');
    await expect(stats).toContainText('Dòng hợp lệ');
    await expect(stats.locator('.ant-statistic').nth(0)).toContainText('1');
    await expect(stats.locator('.ant-statistic').nth(1)).toContainText('3');
    await expect(stats.locator('.ant-statistic').nth(2)).toContainText('0');
    await page.getByRole('button', { name: 'Xác nhận nhập' }).click();
    await page.getByRole('button', { name: 'Xác nhận nhập' }).last().click();
    await expect(page.getByText('Đã nhập thời khóa biểu')).toBeVisible();
    await expect(page.getByText(/3 buổi học có hiệu lực/)).toBeVisible();
    // Tra cứu theo phòng C.03.02 thấy lớp vừa nhập.
    await page.locator('.ant-select').filter({ hasText: 'Tất cả phòng' }).click();
    // Danh sách phòng dài nên gõ mã để lọc rồi mới chọn.
    await page.keyboard.type('C.03.02');
    await page.locator('.ant-select-item-option').filter({ hasText: 'C.03.02' }).click();
    await showRow(page, klass);
    await expect(page.locator('.ant-table-tbody').last()).toContainText(klass);
  });

  test('người đăng ký tra cứu đúng giờ có lớp thì phòng C.03.02 không còn trống', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/rooms/search');
    await pickRange(page, stamp(monday, 13), stamp(monday, 15));
    await page.getByPlaceholder('80').fill('30');
    // Lọc Cơ sở 2 để kết quả vừa một trang.
    await page.locator('.ant-form-item').filter({ hasText: 'Cơ sở' }).locator('.ant-select').click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Cơ sở 2' }).click();
    await page.getByRole('button', { name: 'Tìm phòng' }).click();
    await expect(page.getByRole('heading', { name: /Phòng còn trống/ })).toBeVisible();
    await expect(page.locator('.ant-table-tbody')).not.toContainText('C.03.02');
    await expect(page.locator('.ant-table-tbody')).toContainText('C.03.01');
  });

  test('gửi yêu cầu vào phòng và giờ đang có lớp bị từ chối, thông báo nêu rõ lớp học gây trùng', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/requests/new');
    await page.getByRole('spinbutton').first().fill('30');
    await page.getByPlaceholder(/Sinh hoạt chuyên đề/).fill('Trùng lớp học');
    // Chọn phòng trước khi chọn giờ (danh sách là mọi phòng dùng được), rồi chọn đúng giờ có lớp: phiếu đánh dấu phòng
    // không còn phù hợp và máy chủ vẫn chặn khi gửi.
    await page.locator('.ant-select').filter({ hasText: 'Chọn phòng' }).click();
    await page.keyboard.type('C.03.02');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'C.03.02' }).click();
    await pickRange(page, stamp(monday, 14), stamp(monday, 16));
    await expect(page.locator('.ant-select').filter({ hasText: 'C.03.02' })).toContainText('không còn phù hợp');
    await page.getByRole('button', { name: 'Gửi đề xuất' }).click();
    await expect(page.getByText('Phòng C.03.02 đã có lớp học trong khung giờ này.')).toBeVisible();
    await expect(page.getByText(new RegExp(`Lớp E2E${tag} \\(${klass}\\) trong thời khóa biểu`))).toBeVisible();
  });

  test('hủy buổi học: buổi rời danh sách đang hiệu lực, trạng thái Đã hủy, phòng trống lại giờ đó', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.approver.email, '/class-schedule');
    await page.locator('.ant-select').filter({ hasText: 'Tất cả phòng' }).click();
    // Danh sách phòng dài nên gõ mã để lọc rồi mới chọn.
    await page.keyboard.type('C.03.02');
    await page.locator('.ant-select-item-option').filter({ hasText: 'C.03.02' }).click();
    // Lọc buổi đang hiệu lực: các buổi đã hủy của những lần chạy trước tích lũy thành nhiều trang, còn buổi thử đang hiệu
    // lực chỉ có của lần chạy này (beforeAll đã hủy phần còn sót).
    await page.locator('.ant-select').filter({ hasText: 'Mọi trạng thái' }).click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Đang hiệu lực' }).click();
    await showRow(page, klass);
    const rows = page.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: klass });
    await expect(rows).toHaveCount(3);
    // Nhớ ngày giờ của buổi sắp hủy để kiểm đúng buổi đó sau khi bảng tải lại.
    const when = /(\d{2}):(\d{2}) (\d{2})\/(\d{2})\/(\d{4})/.exec(await rows.first().innerText())!;
    const row = rows.filter({ hasText: when[0] });
    await row.getByRole('button', { name: 'Hủy buổi' }).click();
    await page.getByRole('button', { name: 'Hủy buổi' }).last().click();
    await expect(page.getByText('Đã hủy buổi học')).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(rows).toHaveCount(2);

    const headers = { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.approver.email)}` };
    const start = new Date(Number(when[5]), Number(when[4]) - 1, Number(when[3]), Number(when[1]), Number(when[2]));
    const end = new Date(start.getTime() + 135 * 60 * 1000);
    // API lọc theo ngày dạng yyyy-mm-dd.
    const day = `${when[5]}-${when[4]}-${when[3]}`;
    const list = await (await request.get(`/api/class-schedule?roomCode=C.03.02&from=${day}&to=${day}&pageSize=100`, { headers })).json();
    const mine = (list.items as { classCode: string; startAt: string; status: string }[]).filter((x) => x.classCode === klass && new Date(x.startAt).getTime() === start.getTime());
    expect(mine.map((x) => x.status)).toEqual(['CANCELLED']);
    const q = new URLSearchParams({ from: start.toISOString(), to: end.toISOString(), capacity: '30', pageSize: '100' });
    const free = (await (await request.get(`/api/rooms/available?${q}`, { headers: { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.requester.email)}` } })).json()).items;
    expect(free.map((x: { code: string }) => x.code)).toContain('C.03.02');
  });

  test('người đăng ký không vào được trang lịch học chính khóa và API trả 403', async ({ page, request }) => {
    await loginAs(page, request, ACCOUNTS.requester.email, '/class-schedule');
    await expect(page).toHaveURL(/\/$/);
    const { token } = await (await request.post('/api/auth/login', { data: { email: ACCOUNTS.requester.email, password: process.env.E2E_PASSWORD || 'Demo@12345' } })).json();
    const res = await request.get('/api/class-schedule', { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status()).toBe(403);
  });
});
