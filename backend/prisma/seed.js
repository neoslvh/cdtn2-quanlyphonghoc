const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

// Tòa nhà theo cơ sở, theo thông tin công khai của Trường Đại học Văn Lang: cơ sở chính (Cơ sở 3) có các tòa A, F, G;
// Cơ sở 1 là tòa 9 tầng; Cơ sở 2 dành chủ yếu cho khối sức khỏe. Mã tòa là chữ cái đầu của mã phòng. Tòa D giữ lại cho dữ liệu kiểm thử.
const buildings = [
  { code: 'A', name: 'Tòa A', campus: 'Cơ sở 3' },
  { code: 'F', name: 'Tòa F', campus: 'Cơ sở 3' },
  { code: 'G', name: 'Tòa G', campus: 'Cơ sở 3' },
  { code: 'D', name: 'Tòa D', campus: 'Cơ sở 3' },
  { code: 'B', name: 'Tòa B', campus: 'Cơ sở 1' },
  { code: 'C', name: 'Tòa C', campus: 'Cơ sở 2' },
];

// Phòng mẫu kèm số lượng thiết bị tốt mỗi loại; broken là thiết bị đang hỏng hoặc đang bảo trì để trang bảo trì có dữ liệu.
// Tên hội trường và loại phòng theo trang giới thiệu cơ sở của trường; mã phòng và sức chứa phòng học là số giả định.
// Chín phòng A.10.01, A.10.02, B.05.04, B.06.01, B.06.02, C.03.01, C.03.02, D.02.01, D.03.01 được kiểm thử dùng, không đổi mã và thiết bị.
const classroom = (code, capacity, extra = {}) => ({
  code,
  name: `Phòng ${code}`,
  roomType: 'CLASSROOM',
  capacity,
  status: 'AVAILABLE',
  equipment: { PROJECTOR: 1, AIR_CONDITIONER: Math.max(1, Math.round(capacity / 30)), ...(capacity >= 60 ? { MICROPHONE: 2 } : {}) },
  ...extra,
});
const rooms = [
  // Cơ sở 3
  { code: 'A.01.01', name: 'Hội trường Trịnh Công Sơn', roomType: 'HALL', capacity: 1600, status: 'AVAILABLE', equipment: { PROJECTOR: 2, AIR_CONDITIONER: 20, MICROPHONE: 12, AUDIO: 4 } },
  { code: 'A.03.01', name: 'Studio truyền thông A.03.01', roomType: 'LAB', capacity: 30, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2, MICROPHONE: 4, AUDIO: 1 } },
  { code: 'A.10.01', name: 'Phòng A.10.01', roomType: 'CLASSROOM', capacity: 80, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2, MICROPHONE: 2 } },
  { code: 'A.10.02', name: 'Phòng A.10.02', roomType: 'CLASSROOM', capacity: 100, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 4, MICROPHONE: 2, AUDIO: 1 } },
  classroom('F.02.01', 40),
  classroom('F.02.02', 60),
  classroom('F.02.03', 80, { broken: { PROJECTOR: 'BROKEN' } }),
  classroom('F.02.04', 100),
  classroom('F.03.01', 40),
  classroom('F.03.02', 60),
  classroom('F.03.03', 80),
  classroom('F.03.04', 100, { broken: { AIR_CONDITIONER: 'MAINTENANCE' } }),
  { code: 'F.04.01', name: 'Xưởng thiết kế sản phẩm F.04.01', roomType: 'LAB', capacity: 35, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2 } },
  { code: 'G.01.01', name: 'Hội trường N2T1', roomType: 'HALL', capacity: 400, status: 'AVAILABLE', equipment: { PROJECTOR: 2, AIR_CONDITIONER: 8, MICROPHONE: 6, AUDIO: 2 } },
  { code: 'G.03.01', name: 'Phòng máy G.03.01', roomType: 'LAB', capacity: 40, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2 } },
  { code: 'G.03.02', name: 'Phòng máy G.03.02', roomType: 'LAB', capacity: 40, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2 } },
  { code: 'G.03.03', name: 'Phòng máy G.03.03', roomType: 'LAB', capacity: 60, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 3 }, broken: { PROJECTOR: 'BROKEN' } },
  { code: 'G.03.04', name: 'Phòng máy G.03.04', roomType: 'LAB', capacity: 60, status: 'MAINTENANCE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 3 } },
  { code: 'G.04.01', name: 'Phòng AR/VR G.04.01', roomType: 'LAB', capacity: 30, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2, AUDIO: 1 } },
  { code: 'D.02.01', name: 'Phòng D.02.01', roomType: 'CLASSROOM', capacity: 90, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 3, MICROPHONE: 2 } },
  { code: 'D.03.01', name: 'Hội trường D.03.01', roomType: 'HALL', capacity: 300, status: 'AVAILABLE', equipment: { PROJECTOR: 2, AIR_CONDITIONER: 8, MICROPHONE: 8, AUDIO: 2 } },
  // Cơ sở 1
  classroom('B.03.01', 45),
  classroom('B.04.01', 60),
  { code: 'B.05.04', name: 'Phòng B.05.04', roomType: 'CLASSROOM', capacity: 45, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2 } },
  { code: 'B.06.01', name: 'Phòng máy B.06.01', roomType: 'LAB', capacity: 60, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 3 } },
  { code: 'B.06.02', name: 'Phòng máy B.06.02', roomType: 'LAB', capacity: 40, status: 'MAINTENANCE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2 } },
  classroom('B.07.01', 70),
  classroom('B.08.01', 50),
  { code: 'B.09.01', name: 'Hội trường B.09.01', roomType: 'HALL', capacity: 150, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 4, MICROPHONE: 4, AUDIO: 1 } },
  // Cơ sở 2
  { code: 'C.02.01', name: 'Phòng thực hành Răng Hàm Mặt C.02.01', roomType: 'LAB', capacity: 30, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2 } },
  { code: 'C.03.01', name: 'Hội trường C.03.01', roomType: 'HALL', capacity: 250, status: 'AVAILABLE', equipment: { PROJECTOR: 2, AIR_CONDITIONER: 6, MICROPHONE: 6, AUDIO: 2 } },
  { code: 'C.03.02', name: 'Phòng C.03.02', roomType: 'CLASSROOM', capacity: 60, status: 'AVAILABLE', equipment: { PROJECTOR: 1, AIR_CONDITIONER: 2, MICROPHONE: 1 } },
  classroom('C.04.01', 60),
  classroom('C.04.02', 60),
];

const EQUIPMENT_NAME = { PROJECTOR: 'Máy chiếu', AIR_CONDITIONER: 'Máy lạnh', MICROPHONE: 'Micro', AUDIO: 'Âm thanh' };

// Bảng khung tiết: tiết 1 đến 6 buổi sáng từ 07:00, tiết 7 đến 12 buổi chiều từ 13:00, mỗi tiết 45 phút.
const periodSlots = Array.from({ length: 12 }, (_, i) => {
  const base = i < 6 ? 7 * 60 : 13 * 60;
  const start = base + (i % 6) * 45;
  const time = (m) => new Date(Date.UTC(1970, 0, 1, Math.floor(m / 60), m % 60));
  return { periodNo: i + 1, startTime: time(start), endTime: time(start + 45) };
});

// Đơn vị mẫu theo ERD: REQUESTER_UNIT cho người đăng ký, APPROVAL_UNIT cho bên duyệt, FACILITY_UNIT cho bên quản lý phòng.
const organizations = [
  { name: 'Khoa Công nghệ thông tin', type: 'REQUESTER_UNIT' },
  { name: 'Khoa Kinh tế - Tài chính', type: 'REQUESTER_UNIT' },
  { name: 'Khoa Ngoại ngữ', type: 'REQUESTER_UNIT' },
  { name: 'Phòng Công tác sinh viên', type: 'REQUESTER_UNIT' },
  { name: 'Khoa Luật', type: 'REQUESTER_UNIT' },
  { name: 'Khoa Kỹ thuật Xây dựng', type: 'REQUESTER_UNIT' },
  { name: 'Khoa Răng Hàm Mặt', type: 'REQUESTER_UNIT' },
  { name: 'Khoa Du lịch', type: 'REQUESTER_UNIT' },
  { name: 'Khoa Mỹ thuật và Thiết kế', type: 'REQUESTER_UNIT' },
  { name: 'Phòng Đào tạo', type: 'APPROVAL_UNIT', managesSchedule: true },
  { name: 'Ban Giám hiệu', type: 'APPROVAL_UNIT' },
  { name: 'Trung tâm Hỗ trợ Sinh viên', type: 'APPROVAL_UNIT' },
  { name: 'Phòng Quản trị cơ sở vật chất', type: 'FACILITY_UNIT' },
];

const approvalRules = [
  { code: 'PDT_HANH_CHINH', name: 'Hoạt động từ 07:00 đến 18:00 do Phòng Đào tạo xác nhận', priority: 10, conditionJson: { timeFrom: '07:00', timeTo: '18:00' }, org: 'Phòng Đào tạo' },
  { code: 'TTHTSV_BUOI_TOI', name: 'Hoạt động sau 18:00 do Trung tâm Hỗ trợ Sinh viên xác nhận', priority: 20, conditionJson: { timeFrom: '18:00', timeTo: '21:30' }, org: 'Trung tâm Hỗ trợ Sinh viên' },
  { code: 'BGH_TU_200', name: 'Hoạt động từ 200 người cần Ban Giám hiệu phê duyệt', priority: 30, conditionJson: { minParticipants: 200 }, org: 'Ban Giám hiệu' },
];

// Tài khoản dùng cho phát triển và demo. Mật khẩu lấy từ biến môi trường SEED_PASSWORD, mặc định chỉ để chạy thử.
const accounts = [
  { fullName: 'Quản trị hệ thống', email: 'admin@qlphong.local', role: 'ADMIN', org: 'Phòng Quản trị cơ sở vật chất' },
  { fullName: 'Nhân viên cơ sở vật chất', email: 'csvc@qlphong.local', role: 'FACILITY_STAFF', org: 'Phòng Quản trị cơ sở vật chất' },
  { fullName: 'Cán bộ Phòng Đào tạo', email: 'daotao@qlphong.local', role: 'APPROVER', org: 'Phòng Đào tạo' },
  { fullName: 'Cán bộ Trung tâm Hỗ trợ Sinh viên', email: 'tthtsv@qlphong.local', role: 'APPROVER', org: 'Trung tâm Hỗ trợ Sinh viên' },
  { fullName: 'Người đăng ký mẫu', email: 'sv01@qlphong.local', role: 'REQUESTER', org: 'Khoa Công nghệ thông tin' },
];

async function seedRooms() {
  const buildingIds = {};
  for (const b of buildings) {
    // Tên và cơ sở của tòa luôn theo seed: giao diện không có chức năng sửa tòa nhà nên không ghi đè chỉnh sửa nào.
    buildingIds[b.code] = (await prisma.building.upsert({ where: { code: b.code }, update: { name: b.name, campus: b.campus }, create: b })).id;
  }
  for (const r of rooms) {
    const { equipment, broken = {}, ...data } = r;
    // Phòng đã có thì giữ nguyên, để thay đổi của quản trị viên không bị ghi đè khi khởi động lại.
    const room = await prisma.room.upsert({ where: { code: r.code }, update: {}, create: { ...data, buildingId: buildingIds[r.code[0]] } });
    for (const [type, count] of Object.entries(equipment)) {
      for (let i = 1; i <= count; i++) {
        const assetCode = `${r.code}-${type}-${i}`;
        await prisma.equipment.upsert({
          where: { assetCode },
          update: {},
          // Thiết bị số 1 của loại có trong broken mang trạng thái đó, còn lại tốt.
          create: { assetCode, roomId: room.id, name: `${EQUIPMENT_NAME[type]} ${i}`, equipmentType: type, status: i === 1 && broken[type] ? broken[type] : 'GOOD' },
        });
      }
    }
  }
  for (const p of periodSlots) {
    await prisma.periodSlot.upsert({ where: { periodNo: p.periodNo }, update: {}, create: p });
  }
}

async function main() {
  await seedRooms();
  const orgIds = {};
  for (const o of organizations) {
    const found = await prisma.organization.findFirst({ where: { name: o.name } });
    orgIds[o.name] = (found || (await prisma.organization.create({ data: o }))).id;
  }
  // Quy tắc duyệt theo BR-03 đến BR-05. Quy tắc đã có thì giữ nguyên để chỉnh sửa của quản trị viên không bị ghi đè.
  for (const r of approvalRules) {
    const { org, ...data } = r;
    await prisma.approvalRule.upsert({ where: { code: r.code }, update: {}, create: { ...data, targetOrgId: orgIds[org], active: true } });
  }
  // Môi trường production không có mật khẩu mặc định: thiếu SEED_PASSWORD thì không tạo tài khoản mẫu.
  const seedPassword = process.env.SEED_PASSWORD || (process.env.NODE_ENV === 'production' ? null : 'Demo@12345');
  let seeded = 0;
  if (seedPassword) {
    const passwordHash = await bcrypt.hash(seedPassword, 10);
    for (const a of accounts) {
      // Tài khoản đã có thì giữ nguyên, để vai trò và trạng thái admin đã chỉnh không bị ghi đè khi khởi động lại.
      const create = { organizationId: orgIds[a.org], fullName: a.fullName, role: a.role, status: 'ACTIVE', email: a.email, passwordHash };
      await prisma.user.upsert({ where: { email: a.email }, update: {}, create });
      seeded++;
    }
  } else {
    console.warn('NODE_ENV=production và chưa đặt SEED_PASSWORD: bỏ qua tài khoản mẫu.');
  }
  console.log(`Đã nạp ${rooms.length} phòng, ${periodSlots.length} khung tiết, ${organizations.length} đơn vị và ${seeded} tài khoản mẫu`);
}

main().finally(() => prisma.$disconnect());
