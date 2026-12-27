import { Router } from 'express';

export function createLiveMatchesRouter({ liveMatchesService, requireAdmin }) {
  const router = Router();

  router.get('/', async (_req, res) => {
    const data = await liveMatchesService.getLiveMatches({ forceRefresh: false });
    res.json(data);
  });

  // Admin-only manual refresh with 60s safety cooldown to protect free-tier quota
  router.post('/refresh', requireAdmin, async (_req, res) => {
    const data = await liveMatchesService.getLiveMatches({ forceRefresh: true });
    res.json(data);
  });

  return router;
}
