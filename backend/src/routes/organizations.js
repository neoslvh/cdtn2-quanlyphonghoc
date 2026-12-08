const { Router } = require('express');

// Tầng route: quản lý danh mục đơn vị, chỉ quản trị viên. Danh sách công khai cho form vẫn ở GET /organizations (auth.js).
function organizationRoutes({ service, guards }) {
  const router = Router();
  const { requireAuth, requireRole } = guards;
  const admin = [requireAuth, requireRole('ADMIN')];

  router.get('/admin/organizations', ...admin, async (req, res) => res.json(await service.list()));
  router.post('/organizations', ...admin, async (req, res) => res.status(201).json({ organization: await service.create(req.user, req.body) }));
  router.patch('/organizations/:id', ...admin, async (req, res) => res.json({ organization: await service.update(req.user, req.params.id, req.body) }));
  router.delete('/organizations/:id', ...admin, async (req, res) => {
    await service.remove(req.user, req.params.id);
    res.status(204).end();
  });

  return router;
}

module.exports = { organizationRoutes };
