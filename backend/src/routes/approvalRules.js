const { Router } = require('express');

// Tầng route: cấu hình quy tắc duyệt, chỉ quản trị viên (FR-16, SCRUM-21).
function approvalRuleRoutes({ service, guards }) {
  const router = Router();
  const { requireAuth, requireRole } = guards;
  const admin = requireRole('ADMIN');

  // BR-02: cấu hình số ngày làm việc phải gửi trước.
  router.get('/settings', requireAuth, admin, async (req, res) => res.json(await service.getSettings()));
  router.patch('/settings', requireAuth, admin, async (req, res) => res.json(await service.updateSettings(req.user, req.body)));
  router.get('/approval-rules', requireAuth, admin, async (req, res) => res.json(await service.list()));
  router.post('/approval-rules', requireAuth, admin, async (req, res) => res.status(201).json({ rule: await service.create(req.user, req.body) }));
  router.patch('/approval-rules/:id', requireAuth, admin, async (req, res) => res.json({ rule: await service.update(req.user, req.params.id, req.body) }));

  return router;
}

module.exports = { approvalRuleRoutes };
