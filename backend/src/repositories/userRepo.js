// Tầng repository: người dùng và đơn vị. Không chứa quy tắc nghiệp vụ.
const { missing, audit } = require('./common');

const withOrg = { include: { organization: true } };
const usage = { _count: { select: { users: true, requests: true, approvalSteps: true, approvalRules: true } } };
// inUse: đơn vị đã có người dùng, phiếu, bước duyệt hoặc quy tắc duyệt nên không xóa được.
const flatOrg = ({ _count: c, ...o }) => ({ ...o, inUse: c.users + c.requests + c.approvalSteps + c.approvalRules > 0 });

// Thao tác ghi đơn vị trên client là một giao dịch đang mở: kiểm tra và ghi nằm trong cùng giao dịch.
const orgWrites = (tx) => ({
  findOrganizationByNameCI: (name) => tx.organization.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } }),
  countActiveOrganizations: (type) => tx.organization.count({ where: { type, active: true } }),
  countActiveRulesTargeting: (orgId) => tx.approvalRule.count({ where: { targetOrgId: orgId, active: true } }),
  /** Thêm, sửa, xóa đơn vị kèm nhật ký. log nhận đơn vị sau thao tác (xóa: trước khi xóa). */
  createOrganization: async (data, log) => {
    const o = flatOrg(await tx.organization.create({ data, include: usage }));
    await audit(tx, log(o));
    return o;
  },
  updateOrganization: async (id, data, log) => {
    const o = flatOrg(await tx.organization.update({ where: { id }, data, include: usage }));
    await audit(tx, log(o));
    return o;
  },
  deleteOrganization: async (id, log) => {
    const o = await tx.organization.delete({ where: { id } });
    await audit(tx, log(o));
  },
});

function createUserRepo(prisma) {
  return {
    listOrganizations: ({ all }) =>
      prisma.organization.findMany({
        where: { active: true, ...(all ? {} : { type: 'REQUESTER_UNIT' }) },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, type: true, managesSchedule: true },
      }),
    findOrganization: (id) => prisma.organization.findUnique({ where: { id } }).catch(missing),
    /** Mọi đơn vị kể cả ngừng hoạt động, kèm inUse, cho trang quản trị. */
    listAllOrganizations: async () => (await prisma.organization.findMany({ orderBy: { name: 'asc' }, include: usage })).map(flatOrg),
    findOrganizationWithUsage: async (id) => {
      const o = await prisma.organization.findUnique({ where: { id }, include: usage }).catch(missing);
      return o && flatOrg(o);
    },
    /**
     * Chạy fn(orgWrites) trong một giao dịch giữ khóa chung của bảng đơn vị, để kiểm tra (tên trùng, còn đơn vị cơ sở vật chất)
     * và ghi không bị hai quản trị viên chen nhau. ponytail: khóa chung cho mọi thao tác ghi đơn vị, đủ vì quản trị viên ít và ghi hiếm.
     */
    organizationTx: (fn) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('organization'))`;
        return fn(orgWrites(tx));
      }),
    findUserByEmail: (email) => prisma.user.findUnique({ where: { email }, ...withOrg }),
    findUserById: (id) => prisma.user.findUnique({ where: { id }, ...withOrg }).catch(missing),
    createUser: (data) => prisma.user.create({ data }),
    listUsers: ({ status }) => prisma.user.findMany({ where: status ? { status } : {}, orderBy: { createdAt: 'desc' }, ...withOrg }),
    updateUser: (id, data) => prisma.user.update({ where: { id }, data, ...withOrg }).catch(missing),
  };
}

module.exports = { createUserRepo };
