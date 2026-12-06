const { createApprovalRepo } = require('./approvalRepo');
const { createApprovalRuleRepo } = require('./approvalRuleRepo');
const { createAuditRepo } = require('./auditRepo');
const { createAvailabilityRepo } = require('./availabilityRepo');
const { createEquipmentRepo } = require('./equipmentRepo');
const { createFacilityRepo } = require('./facilityRepo');
const { createReportRepo } = require('./reportRepo');
const { createRequestRepo } = require('./requestRepo');
const { createRoomRepo } = require('./roomRepo');
const { createScheduleRepo } = require('./scheduleRepo');
const { createUserRepo } = require('./userRepo');

// Ghép các repository thành một đối tượng db duy nhất để truyền vào ứng dụng. Kiểm thử thay bằng cơ sở dữ liệu giả cùng giao diện.
function createDb(prisma) {
  return {
    countRooms: () => prisma.room.count(),
    ...createUserRepo(prisma),
    ...createRoomRepo(prisma),
    ...createAvailabilityRepo(prisma),
    ...createRequestRepo(prisma),
    ...createScheduleRepo(prisma),
    ...createApprovalRepo(prisma),
    ...createAuditRepo(prisma),
    ...createFacilityRepo(prisma),
    ...createEquipmentRepo(prisma),
    ...createApprovalRuleRepo(prisma),
    ...createReportRepo(prisma),
  };
}

module.exports = { createDb };
