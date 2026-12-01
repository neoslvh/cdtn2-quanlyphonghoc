// Tầng repository: đọc ghi PostgreSQL bằng Prisma, không chứa quy tắc nghiệp vụ.
const { missing, audit } = require('./common');

const include = { building: true, equipment: { select: { equipmentType: true, status: true } } };

// Phòng từ Prisma sang dạng phẳng mà service dùng: tòa, cơ sở, số thiết bị Tốt theo loại (chỉ thiết bị Tốt là khả dụng,
// BR-08) và số thiết bị đang Hỏng hoặc Đang bảo trì để trang quản lý phòng cảnh báo.
function flatRoom(r) {
  if (!r) return null;
  const equipment = {};
  let unavailableEquipment = 0;
  for (const e of r.equipment || []) {
    if (e.status === 'GOOD') equipment[e.equipmentType] = (equipment[e.equipmentType] || 0) + 1;
    else unavailableEquipment += 1;
  }
  const { building, equipment: _e, qrToken, ...rest } = r;
  return { ...rest, buildingCode: building.code, buildingName: building.name, campus: building.campus, equipment, unavailableEquipment };
}

function createRoomRepo(prisma) {
  return {
    /** Danh sách phòng theo bộ lọc. Có page và pageSize thì cắt trang ngay trong cơ sở dữ liệu. Trả { items, total }. */
    listRooms: async ({ campus, roomType, status, q, minCapacity, buildingCode, page, pageSize }) => {
      const where = {
        ...(campus || buildingCode ? { building: { ...(campus ? { campus } : {}), ...(buildingCode ? { code: buildingCode } : {}) } } : {}),
        ...(roomType ? { roomType } : {}),
        ...(status ? { status } : {}),
        ...(minCapacity ? { capacity: { gte: minCapacity } } : {}),
        ...(q ? { OR: [{ code: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } : {}),
      };
      const paging = page ? { skip: (page - 1) * pageSize, take: pageSize } : {};
      const [rows, total] = await Promise.all([
        prisma.room.findMany({ where, include, orderBy: { code: 'asc' }, ...paging }),
        prisma.room.count({ where }),
      ]);
      return { items: rows.map(flatRoom), total };
    },
    findRoom: async (id) => flatRoom(await prisma.room.findUnique({ where: { id }, include }).catch(missing)),
    findRoomByCode: (code) => prisma.room.findUnique({ where: { code } }),
    findBuildingByCode: (code) => prisma.building.findUnique({ where: { code } }),
    createBuilding: (data) => prisma.building.create({ data }),
    setBuildingCampus: (id, campus) => prisma.building.update({ where: { id }, data: { campus } }),
    // log là mục nhật ký (hoặc hàm nhận kết quả để dựng mục nhật ký), được ghi trong cùng giao dịch với thao tác chính.
    createRoom: (data, log) =>
      prisma.$transaction(async (tx) => {
        const room = flatRoom(await tx.room.create({ data, include }));
        if (log) await audit(tx, log(room));
        return room;
      }),
    updateRoom: (id, data, log) =>
      prisma.$transaction(async (tx) => {
        const room = flatRoom(await tx.room.update({ where: { id }, data, include }));
        if (log) await audit(tx, log(room));
        return room;
      }),
  };
}

module.exports = { createRoomRepo, flatRoom };
