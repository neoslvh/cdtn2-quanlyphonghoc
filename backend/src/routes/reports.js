const { Router } = require('express');

// Tầng route: báo cáo thống kê, chỉ quản trị viên (FR-22, SCRUM-27).
function reportRoutes({ service, guards }) {
  const router = Router();
  router.get('/reports/summary', guards.requireAuth, guards.requireRole('ADMIN'), async (req, res) => res.json(await service.summary(req.query)));
  return router;
}

module.exports = { reportRoutes };