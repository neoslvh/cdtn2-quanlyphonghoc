import { APIRequestContext, Page } from '@playwright/test';

// Tài khoản mẫu do seed tạo, mật khẩu theo SEED_PASSWORD (mặc định của docker compose).
export const PASSWORD = process.env.E2E_PASSWORD || 'Demo@12345';
export const ACCOUNTS = {
  requester: { email: 'sv01@qlphong.local', role: 'Người đăng ký' },
  approver: { email: 'daotao@qlphong.local', role: 'Người duyệt' },
  facility: { email: 'csvc@qlphong.local', role: 'Nhân viên cơ sở vật chất' },
  admin: { email: 'admin@qlphong.local', role: 'Quản trị viên' },
} as const;

/** Đăng nhập qua API rồi đặt token vào trình duyệt, nhanh hơn đăng nhập bằng giao diện ở mỗi test. */
export async function apiToken(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.post('/api/auth/login', { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`Đăng nhập ${email} thất bại: ${res.status()}`);
  return (await res.json()).token;
}

export async function loginAs(page: Page, request: APIRequestContext, email: string, path = '/') {
  const token = await apiToken(request, email);
  await page.addInitScript((t) => localStorage.setItem('qlphong.token', t), token);
  await page.goto(path);
}

/** Ngày làm việc cách hôm nay n ngày làm việc, lúc 00:00 giờ máy. */
export function workdaysAhead(n: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  for (let i = 0; i < n; ) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) i++;
  }
  return d;
}

const p2 = (n: number) => String(n).padStart(2, '0');
export const dmy = (d: Date) => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
export const stamp = (d: Date, hh: number, mm = 0) => `${dmy(d)} ${p2(hh)}:${p2(mm)}`;

/** Chọn một mốc giờ trong ô Giờ bắt đầu hoặc Giờ kết thúc: gõ để lọc danh sách rồi Enter. */
export async function pickTime(page: Page, label: 'Giờ bắt đầu' | 'Giờ kết thúc', hhmm: string) {
  await page.getByRole('combobox', { name: label }).click();
  await page.keyboard.type(hhmm);
  await page.keyboard.press('Enter');
}

/** Nhập khung giờ vào ô ngày và hai ô giờ. from, to dạng "dd/mm/yyyy HH:mm" (cùng ngày). */
export async function pickRange(page: Page, from: string, to: string) {
  const [date, start] = from.split(' ');
  const dateInput = page.getByPlaceholder('Ngày sử dụng');
  await dateInput.click();
  await dateInput.fill(date);
  await dateInput.press('Enter');
  await pickTime(page, 'Giờ bắt đầu', start);
  await pickTime(page, 'Giờ kết thúc', to.split(' ')[1]);
}

/** Mã duy nhất cho mỗi lần chạy, để dữ liệu tạo ra không đụng nhau giữa các lần chạy. */
export const runTag = () => Date.now().toString(36).toUpperCase().slice(-5);

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

// Dữ liệu thử tạo trong một lần chạy, để cleanupCreated() dọn ở afterAll.
const created = { requests: [] as string[], users: [] as string[] };

/** Tạo (và tùy chọn gửi) một phiếu của người đăng ký mẫu qua API. Giờ tính theo giờ máy, ngày cách hôm nay daysAhead ngày làm việc. */
export async function createRequest(
  request: APIRequestContext,
  { purpose, daysAhead, hour, hours = 1, room = 'D.02.01', participantCount = 30, submit = true }: { purpose: string; daysAhead: number; hour: number; hours?: number; room?: string; participantCount?: number; submit?: boolean },
) {
  const headers = bearer(await apiToken(request, ACCOUNTS.requester.email));
  const orgs = (await (await request.get('/api/organizations', { headers })).json()).items;
  const rooms = (await (await request.get('/api/rooms', { headers })).json()).items;
  const d = workdaysAhead(daysAhead);
  const at = (h: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).toISOString();
  const res = await request.post('/api/requests', {
    headers,
    data: { organizationId: orgs.find((o: { name: string }) => o.name === 'Khoa Công nghệ thông tin').id, roomId: rooms.find((r: { code: string }) => r.code === room).id, purpose, startAt: at(hour), endAt: at(hour + hours), participantCount },
  });
  if (res.status() !== 201) throw new Error(`Tạo phiếu thất bại: ${res.status()} ${await res.text()}`);
  const r = (await res.json()).request as { id: string; code: string; startAt: string; endAt: string; steps: { organizationName: string; status: string }[] };
  created.requests.push(r.id);
  if (!submit) return r;
  const sent = await request.post(`/api/requests/${r.id}/submit`, { headers });
  if (sent.status() !== 200) throw new Error(`Gửi phiếu thất bại: ${sent.status()} ${await sent.text()}`);
  return { ...r, ...(await sent.json()).request } as typeof r;
}

/** Tạo tài khoản người duyệt của một đơn vị bằng API quản trị, đặt mật khẩu theo PASSWORD. Trả về email. */
export async function createApprover(request: APIRequestContext, orgName: string) {
  const admin = bearer(await apiToken(request, ACCOUNTS.admin.email));
  const orgs = (await (await request.get('/api/organizations?scope=all', { headers: admin })).json()).items;
  const email = `duyet.${runTag()}${Math.floor(Math.random() * 1000)}@qlphong.local`;
  const res = await request.post('/api/users', { headers: admin, data: { fullName: `Người duyệt ${orgName}`, email, organizationId: orgs.find((o: { name: string }) => o.name === orgName).id, role: 'APPROVER' } });
  if (res.status() !== 201) throw new Error(`Tạo người duyệt thất bại: ${res.status()}`);
  const made = await res.json();
  created.users.push(made.user.id);
  const temp = made.temporaryPassword;
  const first = (await (await request.post('/api/auth/login', { data: { email, password: temp } })).json()).token;
  await request.post('/api/auth/change-password', { headers: bearer(first), data: { currentPassword: temp, newPassword: PASSWORD } });
  return email;
}

/** Duyệt hết các bước của một phiếu qua API: Phòng Đào tạo bằng tài khoản mẫu, bước cuối bằng nhân viên cơ sở vật chất. */
// Tài khoản duyệt của các đơn vị không có tài khoản mẫu (ví dụ Trung tâm Hỗ trợ Sinh viên), tạo một lần cho mỗi lần chạy.
const extraApprovers: Record<string, string> = {};

/**
 * Duyệt lần lượt mọi bước của phiếu bằng tài khoản của đúng đơn vị: chuỗi duyệt sinh từ quy tắc nên phiếu sau 18:00 đi
 * Trung tâm Hỗ trợ Sinh viên thay Phòng Đào tạo (SCRUM-17). facilityEmail là tài khoản duyệt của Phòng Quản trị cơ sở vật chất.
 */
export async function approveAll(request: APIRequestContext, id: string, facilityEmail: string) {
  const known: Record<string, string> = { 'Phòng Đào tạo': ACCOUNTS.approver.email, 'Trung tâm Hỗ trợ Sinh viên': 'tthtsv@qlphong.local', 'Phòng Quản trị cơ sở vật chất': facilityEmail };
  const requester = bearer(await apiToken(request, ACCOUNTS.requester.email));
  for (;;) {
    const r = (await (await request.get(`/api/requests/${id}`, { headers: requester })).json()).request;
    const step = r.steps.find((s: { status: string }) => s.status === 'PENDING');
    if (!step) return;
    const org = step.organizationName as string;
    const email = known[org] || (extraApprovers[org] ||= await createApprover(request, org));
    const res = await request.post(`/api/requests/${id}/approve`, { headers: bearer(await apiToken(request, email)), data: {} });
    if (res.status() !== 200) throw new Error(`Duyệt thất bại: ${res.status()} ${await res.text()}`);
  }
}

/** Mã token in dưới hình QR của phòng (dòng chữ thứ hai trong ảnh SVG). */
export async function roomQrToken(request: APIRequestContext, roomId: string) {
  const svg = await (await request.get(`/api/rooms/${roomId}/qr`, { headers: bearer(await apiToken(request, ACCOUNTS.facility.email)) })).text();
  return /<text[^>]*>[^<]*<\/text><text[^>]*>([^<]+)<\/text>/.exec(svg)![1];
}

/**
 * Đưa phiếu đã duyệt vào trạng thái đang dùng phòng theo đúng thứ tự: nhân viên cơ sở vật chất mẫu bàn giao, người đăng ký
 * mẫu check-in bằng mã QR của phòng. Phiếu phải đang trong khung giờ check-in (dời giờ bằng E2E_PSQL trước khi gọi).
 */
export async function handOverAndCheckin(request: APIRequestContext, id: string, roomId: string) {
  const handed = await request.post(`/api/requests/${id}/handover`, { headers: bearer(await apiToken(request, ACCOUNTS.facility.email)), data: {} });
  if (handed.status() !== 200) throw new Error(`Bàn giao thất bại: ${handed.status()} ${await handed.text()}`);
  const qrToken = await roomQrToken(request, roomId);
  const checked = await request.post(`/api/requests/${id}/checkin`, { headers: bearer(await apiToken(request, ACCOUNTS.requester.email)), data: { qrToken } });
  if (checked.status() !== 200) throw new Error(`Check-in thất bại: ${checked.status()} ${await checked.text()}`);
}

/** Hủy các phiếu còn nháp hoặc đang duyệt và khóa các tài khoản thử đã tạo. Phiếu đã duyệt giữ lại vì không hủy được (FR-09). */
export async function cleanupCreated(request: APIRequestContext, extraUsers: string[] = []) {
  const requester = bearer(await apiToken(request, ACCOUNTS.requester.email));
  for (const id of created.requests.splice(0)) {
    const res = await request.post(`/api/requests/${id}/cancel`, { headers: requester, data: { reason: 'Dọn dữ liệu kiểm thử' } });
    // 409 là phiếu đã duyệt hoặc đã hủy, không hủy được nữa nên bỏ qua.
    if (!res.ok() && res.status() !== 409) console.warn(`Không dọn được phiếu ${id}: ${res.status()}`);
  }
  const admin = bearer(await apiToken(request, ACCOUNTS.admin.email));
  for (const id of [...created.users.splice(0), ...extraUsers]) {
    const res = await request.patch(`/api/users/${id}`, { headers: admin, data: { status: 'LOCKED' } });
    if (!res.ok()) console.warn(`Không khóa được tài khoản thử ${id}: ${res.status()}`);
  }
}
