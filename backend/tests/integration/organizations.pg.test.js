// Test tích hợp trên PostgreSQL thật cho quản lý đơn vị. Chỉ chạy khi RUN_PG_TESTS=1.
const { PrismaClient } = require('@prisma/client');
const { createDb } = require('../../src/repositories');
const { createOrganizationService } = require('../../src/services/organizationService');

const maybe = process.env.RUN_PG_TESTS === '1' ? describe : describe.skip;

maybe('quản lý đơn vị trên PostgreSQL thật', () => {
  const prisma = new PrismaClient();
  const service = createOrganizationService({ repo: createDb(prisma) });
  const name = `Khoa Thử ${Date.now().toString(36)}`;
  let admin;

  beforeAll(async () => {
    admin = await prisma.user.findUnique({ where: { email: 'admin@qlphong.local' } });
  });
  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { name: { startsWith: name } } });
    await prisma.$disconnect();
  });

  test('migration bật cờ quản lý lịch học cho Phòng Đào tạo', async () => {
    expect((await prisma.organization.findFirst({ where: { name: 'Phòng Đào tạo' } })).managesSchedule).toBe(true);
  });

  test('thêm, trùng tên không phân biệt hoa thường, sửa, xóa đơn vị chưa dùng kèm nhật ký; đơn vị đã dùng báo inUse', async () => {
    const o = await service.create(admin, { name, type: 'REQUESTER_UNIT', managesSchedule: false, active: true });
    expect(o.inUse).toBe(false);
    await expect(service.create(admin, { name: name.toUpperCase(), type: 'REQUESTER_UNIT', managesSchedule: false, active: true })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await service.update(admin, o.id, { active: false })).active).toBe(false);
    await service.remove(admin, o.id);
    expect(await prisma.organization.findUnique({ where: { id: o.id } })).toBeNull();
    const actions = (await prisma.auditLog.findMany({ where: { entityType: 'organization', entityId: o.id }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['ORGANIZATION_CREATED', 'ORGANIZATION_UPDATED', 'ORGANIZATION_DELETED']);
    const pdt = (await service.list()).items.find((x) => x.name === 'Phòng Đào tạo');
    expect(pdt.inUse).toBe(true);
  });

  test('hai yêu cầu đồng thời tạo cùng tên: chỉ một đơn vị được tạo', async () => {
    const body = { name: `${name} Song song`, type: 'REQUESTER_UNIT', managesSchedule: false, active: true };
    const results = await Promise.allSettled([service.create(admin, body), service.create(admin, { ...body, name: body.name.toLowerCase() })]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await prisma.organization.count({ where: { name: { equals: body.name, mode: 'insensitive' } } })).toBe(1);
  });

  test('hai quản trị viên ngừng đồng thời hai đơn vị cơ sở vật chất cuối cùng: còn lại ít nhất một đơn vị hoạt động', async () => {
    const extra = await service.create(admin, { name: `${name} CSVC`, type: 'FACILITY_UNIT', managesSchedule: false, active: true });
    const others = await prisma.organization.findMany({ where: { type: 'FACILITY_UNIT', active: true, id: { not: extra.id } } });
    try {
      // Chỉ còn hai đơn vị cơ sở vật chất hoạt động: đơn vị thử và một đơn vị sẵn có.
      await prisma.organization.updateMany({ where: { id: { in: others.slice(1).map((o) => o.id) } }, data: { active: false } });
      const results = await Promise.allSettled([service.update(admin, extra.id, { active: false }), service.update(admin, others[0].id, { active: false })]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await prisma.organization.count({ where: { type: 'FACILITY_UNIT', active: true } })).toBe(1);
    } finally {
      await prisma.organization.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { active: true } });
    }
  });
});
