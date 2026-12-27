import { Router } from 'express';

export function createNotificationsRouter({ repo }) {
  const router = Router();

  router.post('/subscribe', (req, res) => {
    const { matchId, endpoint, keys } = req.body || {};
    if (!endpoint || typeof endpoint !== 'string') {
      return res.status(400).json({ error: 'Valid push subscription endpoint is required.' });
    }
    const saved = repo.savePushSubscription({ matchId, endpoint, keys });
    res.status(201).json({ ok: true, subscription: saved });
  });

  return router;
}
