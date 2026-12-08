// Tầng repository: quy tắc duyệt (FR-16, SCRUM-21). Không chứa quy tắc nghiệp vụ.
const { audit, missing } = require('./common');

const include = { targetOrg: { select: { id: true, name: true, type: true, active: true } } };
// Quy tắc từ Prisma sang dạng phẳng: condition là nội dung cột condition_json.
const flatRule = (r) => (r ? { id: r.id, code: r.code, name: r.name, priority: r.priority, condition: r.conditionJson || {}, targetOrg: r.targetOrg, active: r.active } : null);

function createApprovalRuleRepo(prisma) {
  const write = (fn, log) =>
    prisma.$transaction(async (tx) => {
      const rule = flatRule(await fn(tx));
      await audit(tx, log(rule));
      return rule;
    });
  return {
    /** Mọi quy tắc, xếp theo ưu tiên tăng dần. */
    listApprovalRules: async () => (await prisma.approvalRule.findMany({ include, orderBy: [{ priority: 'asc' }, { code: 'asc' }] })).map(flatRule),
    findApprovalRule: async (id) => flatRule(await prisma.approvalRule.findUnique({ where: { id }, include }).catch(missing)),
    findApprovalRuleByCode: (code) => prisma.approvalRule.findUnique({ where: { code } }),
    createApprovalRule: ({ condition, ...data }, log) => write((tx) => tx.approvalRule.create({ data: { ...data, conditionJson: condition }, include }), log),
    updateApprovalRule: (id, { condition, ...data }, log) =>
      write((tx) => tx.approvalRule.update({ where: { id }, data: { ...data, ...(condition ? { conditionJson: condition } : {}) }, include }), log),
    /** Giá trị một mục cấu hình hệ thống, null nếu chưa có. */
    getSetting: async (key) => ((await prisma.systemSetting.findUnique({ where: { key } })) || {}).value ?? null,
    /** Ghi một mục cấu hình kèm nhật ký trong một giao dịch. */
    setSetting: (key, value, log) =>
      prisma.$transaction(async (tx) => {
        const row = await tx.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
        await audit(tx, log(row));
        return value;
      }),
    /** Đơn vị quản lý phòng, luôn là bước duyệt cuối. */
    findFacilityUnit: () => prisma.organization.findFirst({ where: { type: 'FACILITY_UNIT', active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  };
}

module.exports = { createApprovalRuleRepo };
