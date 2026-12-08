// Test đơn vị sinh chuỗi duyệt từ quy tắc (SCRUM-17): mốc giờ biên, ngưỡng số người, thứ tự ưu tiên, bước cuối.
const { buildChain, uncoveredWindows } = require('../../src/approvalChain');
const { fromVN } = require('../../src/timeVN');

const PDT = { id: 'pdt', name: 'Phòng Đào tạo' };
const TT = { id: 'tt', name: 'Trung tâm Hỗ trợ Sinh viên' };
const BGH = { id: 'bgh', name: 'Ban Giám hiệu' };
const CSVC = { id: 'csvc', name: 'Phòng Quản trị cơ sở vật chất' };
const RULES = [
  { code: 'PDT', priority: 10, condition: { timeFrom: '07:00', timeTo: '18:00' }, targetOrg: PDT, active: true },
  { code: 'TT', priority: 20, condition: { timeFrom: '18:00', timeTo: '21:30' }, targetOrg: TT, active: true },
  { code: 'BGH', priority: 30, condition: { minParticipants: 200 }, targetOrg: BGH, active: true },
];
const req = (h1, m1, h2, m2, n = 30) => ({ startAt: fromVN(2026, 12, 9, h1, m1), endAt: fromVN(2026, 12, 9, h2, m2), participantCount: n });
const chain = (r, rules = RULES) => buildChain(rules, r, CSVC).orgs.map((o) => o.name);

describe('chuỗi duyệt theo BR-03 đến BR-05', () => {
  test('giờ hành chính: Phòng Đào tạo rồi Phòng Quản trị cơ sở vật chất; kết thúc đúng 18:00 vẫn là giờ hành chính', () => {
    expect(chain(req(8, 0, 10, 0))).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    expect(chain(req(16, 0, 18, 0))).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
  });

  test('có phần sau 18:00 thì Trung tâm Hỗ trợ Sinh viên thay Phòng Đào tạo, kể cả chỉ quá 1 phút', () => {
    expect(chain(req(18, 0, 20, 0))).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Phòng Quản trị cơ sở vật chất']);
    expect(chain(req(17, 0, 19, 0))).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Phòng Quản trị cơ sở vật chất']);
    expect(chain(req(17, 0, 18, 1))).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Phòng Quản trị cơ sở vật chất']);
  });

  test('từ 200 người thêm Ban Giám hiệu sau đơn vị theo khung giờ; 199 người thì không', () => {
    expect(chain(req(8, 0, 10, 0, 200))).toEqual(['Phòng Đào tạo', 'Ban Giám hiệu', 'Phòng Quản trị cơ sở vật chất']);
    expect(chain(req(19, 0, 21, 0, 250))).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Ban Giám hiệu', 'Phòng Quản trị cơ sở vật chất']);
    expect(chain(req(8, 0, 10, 0, 199))).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
  });

  test('quy tắc tắt không áp dụng; đổi ưu tiên đổi thứ tự; đơn vị trùng chỉ một bước; quy tắc nhắm đơn vị quản lý phòng vẫn để bước cuối', () => {
    const off = RULES.map((r) => (r.code === 'BGH' ? { ...r, active: false } : r));
    expect(chain(req(8, 0, 10, 0, 300), off)).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    const first = RULES.map((r) => (r.code === 'BGH' ? { ...r, priority: 5 } : r));
    expect(chain(req(8, 0, 10, 0, 300), first)).toEqual(['Ban Giám hiệu', 'Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    const dup = [...RULES, { code: 'PDT2', priority: 40, condition: { minParticipants: 100 }, targetOrg: PDT, active: true }, { code: 'CS', priority: 1, condition: { minParticipants: 1 }, targetOrg: CSVC, active: true }];
    expect(chain(req(8, 0, 10, 0, 150), dup)).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
  });

  test('quy tắc có cả khung giờ và số người thì phải thỏa cả hai', () => {
    const both = [{ code: 'X', priority: 1, condition: { timeFrom: '18:00', timeTo: '21:30', minParticipants: 100 }, targetOrg: BGH, active: true }];
    expect(chain(req(19, 0, 20, 0, 150), both)).toEqual(['Ban Giám hiệu', 'Phòng Quản trị cơ sở vật chất']);
    expect(chain(req(19, 0, 20, 0, 50), both)).toEqual(['Phòng Quản trị cơ sở vật chất']);
    expect(chain(req(8, 0, 10, 0, 150), both)).toEqual(['Phòng Quản trị cơ sở vật chất']);
  });
});

describe('khoảng giờ chưa có quy tắc khung giờ phủ (FR-16)', () => {
  test('bộ quy tắc mặc định phủ kín 07:00 đến 21:30', () => {
    expect(uncoveredWindows(RULES)).toEqual([]);
  });

  test('tắt quy tắc buổi tối thì hở 18:00 đến 21:30; quy tắc có điều kiện số người không tính là phủ', () => {
    const off = RULES.map((r) => (r.code === 'TT' ? { ...r, active: false } : r));
    expect(uncoveredWindows(off)).toEqual([{ from: '18:00', to: '21:30' }]);
    const big = { code: 'X', priority: 5, condition: { timeFrom: '18:00', timeTo: '21:30', minParticipants: 100 }, targetOrg: BGH, active: true };
    expect(uncoveredWindows([...off, big])).toEqual([{ from: '18:00', to: '21:30' }]);
  });

  test('nhiều khoảng hở, quy tắc chồng nhau và vượt biên được gộp đúng', () => {
    const rules = [
      { code: 'A', priority: 1, condition: { timeFrom: '06:00', timeTo: '09:00' }, targetOrg: PDT, active: true },
      { code: 'B', priority: 2, condition: { timeFrom: '08:00', timeTo: '11:00' }, targetOrg: PDT, active: true },
      { code: 'C', priority: 3, condition: { timeFrom: '13:00', timeTo: '23:00' }, targetOrg: TT, active: true },
    ];
    expect(uncoveredWindows(rules)).toEqual([{ from: '11:00', to: '13:00' }]);
    expect(uncoveredWindows([])).toEqual([{ from: '07:00', to: '21:30' }]);
  });
});
