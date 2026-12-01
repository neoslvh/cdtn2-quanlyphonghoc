// Test tích hợp trên PostgreSQL thật cho chuỗi duyệt theo quy tắc (SCRUM-17, SCRUM-21). Chỉ chạy khi RUN_PG_TESTS=1.
const { PrismaClient } = require('@prisma/client');
const { createDb } = require('../../src/repositories');
const { createApprovalRuleService } = require('../../src/services/approvalRuleService');
const { createAvailabilityService } = require('../../src/services/availabilityService');
const { createRequestService } = require('../../src/services/requestService');
const { fromVN } = require('../../src/timeVN');

const maybe = process.env.RUN_PG_TESTS === '1' ? describe : describe.skip;

maybe('quy tắc duyệt trên PostgreSQL thật', () => {
  const prisma = new PrismaClient();
  const db = createDb(prisma);
  const rules = createApprovalRuleService({ repo: db });
  const requests = createRequestService({ repo: db, availability: createAvailabilityService(db), storage: { save: async () => 'x' }, clock: () => fromVN(2036, 1, 1, 8) });
  const tag = `RL${Date.now().toString(36).toUpperCase()}`;
  let admin;
  let requester;
  let room;
  let original;

  beforeAll(async () => {
    admin = await prisma.user.findUnique({ where: { email: 'admin@qlphong.local' } });
    requester = await prisma.user.findUnique({ where: { email: 'sv01@qlphong.local' }, include: { organization: true } });
    room = await prisma.room.findUnique({ where: { code: 'C.03.01' } });
    original = await prisma.approvalRule.findMany();
  });
  afterAll(async () => {
    for (const r of original) await prisma.approvalRule.update({ where: { id: r.id }, data: { priority: r.priority, conditionJson: r.conditionJson, active: r.active, targetOrgId: r.targetOrgId, name: r.name } });
    const extra = await prisma.approvalRule.findMany({ where: { code: { startsWith: tag } }, select: { id: true } });
    const reqs = await prisma.usageRequest.findMany({ where: { purpose: tag }, select: { id: true } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [...extra, ...reqs].map((x) => x.id) } } });
    await prisma.approvalRule.deleteMany({ where: { code: { startsWith: tag } } });
    await prisma.usageRequest.deleteMany({ where: { purpose: tag } });
    await prisma.$disconnect();
  });

  const submit = async (h1, h2, n = 30) => {
    const r = await requests.create(requester, { organizationId: requester.organization.id, roomId: room.id, purpose: tag, startAt: fromVN(2036, 2, 4, h1).toISOString(), endAt: fromVN(2036, 2, 4, h2).toISOString(), participantCount: n });
    return (await requests.submit(requester, r.id)).steps.map((s) => s.organizationName);
  };

  test('migration và seed có ba quy tắc mặc định và đơn vị Trung tâm Hỗ trợ Sinh viên; chuỗi duyệt đúng theo khung giờ', async () => {
    const { items: list, uncovered } = await rules.list();
    expect(list.filter((r) => ['PDT_HANH_CHINH', 'TTHTSV_BUOI_TOI', 'BGH_TU_200'].includes(r.code)).map((r) => r.targetOrg.name)).toEqual(['Phòng Đào tạo', 'Trung tâm Hỗ trợ Sinh viên', 'Ban Giám hiệu']);
    expect(uncovered).toEqual([]);
    expect(await submit(8, 9)).toEqual(['Phòng Đào tạo', 'Phòng Quản trị cơ sở vật chất']);
    expect(await submit(18, 20)).toEqual(['Trung tâm Hỗ trợ Sinh viên', 'Phòng Quản trị cơ sở vật chất']);
  });

  test('sửa ngưỡng lưu vào condition_json, có nhật ký; phiếu gửi sau áp dụng ngay', async () => {
    const bgh = (await rules.list()).items.find((r) => r.code === 'BGH_TU_200');
    await rules.update(admin, bgh.id, { condition: { minParticipants: 40 }, priority: 5 });
    expect((await prisma.approvalRule.findUnique({ where: { id: bgh.id } })).conditionJson).toEqual({ minParticipants: 40 });
    await expect(submit(10, 11, 45)).rejects.toMatchObject({ code: 'ATTACHMENT_REQUIRED', message: 'Hoạt động từ 40 người trở lên cần đính kèm văn bản của Ban Giám hiệu.' });
    expect(await prisma.auditLog.count({ where: { entityId: bgh.id, action: 'APPROVAL_RULE_UPDATED' } })).toBeGreaterThanOrEqual(1);
  });

  test('hai người thêm cùng mã quy tắc cùng lúc: một thành công, người kia báo mã đã tồn tại; CHECK chặn ưu tiên không dương', async () => {
    const org = await prisma.organization.findFirst({ where: { name: 'Ban Giám hiệu' } });
    const add = () => rules.create(admin, { code: `${tag}_X`, name: 'Thử', priority: 99, targetOrgId: org.id, active: false, condition: { minParticipants: 999 } });
    const res = await Promise.allSettled([add(), add()]);
    expect(res.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(res.find((x) => x.status === 'rejected').reason.details).toEqual([{ field: 'code', message: 'Mã quy tắc đã tồn tại.' }]);
    await expect(prisma.approvalRule.create({ data: { code: `${tag}_Y`, name: 'x', priority: 0, conditionJson: {}, targetOrgId: org.id } })).rejects.toThrow();
  });
});
