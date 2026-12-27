import { Router } from 'express';

export function createLiveMatchesRouter({ liveMatchesService, requireAdmin }) {
  const router = Router();

  router.get('/', async (_req, res) => {
    const data = await liveMatchesService.getLiveMatches({ forceRefresh: false });
    res.json(data);
  });

  // Admin-only manual refresh with 20s safety cooldown to protect free-tier quota
  router.post('/refresh', requireAdmin, async (_req, res) => {
    const data = await liveMatchesService.getLiveMatches({ forceRefresh: true });
    res.json(data);
  });

  // Direct single-match live refresh via /v1/match_info (fresher decimal overs!)
  router.get('/:matchId', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === 'true' && req.user?.role === 'admin';
      const data = await liveMatchesService.getMatchInfo(req.params.matchId, { forceRefresh });
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: err.message || 'Could not fetch live match details.' });
    }
  });

  return router;
}
