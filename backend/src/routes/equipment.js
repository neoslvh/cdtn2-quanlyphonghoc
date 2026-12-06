const { Router } = require('express');
const { pageParams } = require('../http');

// Tầng route: quản lý thiết bị (API Contract mục 1.3) và lịch đã duyệt của phòng.
function equipmentRoutes({ service, guards }) {
  const router = Router();
  const { requireAuth, requireRole } = guards;
  const manage = requireRole('FACILITY_STAFF', 'ADMIN');
  const str = (v) => (typeof v === 'string' && v ? v : undefined);

  router.get('/equipment', requireAuth, manage, async (req, res) => {
    const paging = pageParams(req.query);
    const { roomId, equipmentType, status, q } = req.query;
    const { items, total } = await service.list({ roomId: str(roomId), equipmentType: str(equipmentType), status: str(status), q: str(q) }, paging);
    res.json({ items, ...paging, total });
  });
  router.post('/equipment', requireAuth, manage, async (req, res) => res.status(201).json({ equipment: await service.create(req.user, req.body) }));
  router.get('/equipment/:id', requireAuth, manage, async (req, res) => res.json({ equipment: await service.get(req.params.id) }));
  router.patch('/equipment/:id', requireAuth, manage, async (req, res) => res.json({ equipment: await service.update(req.user, req.params.id, req.body) }));

  // Mọi vai trò đã đăng nhập xem được lịch phòng để biết phòng bận lúc nào.
  router.get('/rooms/:id/bookings', requireAuth, async (req, res) => res.json(await service.roomSchedule(req.user, req.params.id, req.query)));

  return router;
}

module.exports = { equipmentRoutes };
