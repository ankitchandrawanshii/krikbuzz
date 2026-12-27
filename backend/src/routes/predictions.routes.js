import { Router } from 'express';
import { BUCKETS, isOverLocked } from '../services/cricket.service.js';

export function createPredictionsRouter({ repo, getMatchState, requireAuth }) {
  const router = Router();

  router.post('/:id/predictions', requireAuth, (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const { innings, over, bucket } = req.body || {};
    const innNum = Number(innings);
    const overNum = Number(over);

    if (!Number.isInteger(innNum) || (innNum !== 1 && innNum !== 2)) {
      return res.status(400).json({ error: 'innings must be 1 or 2' });
    }
    if (!Number.isInteger(overNum) || overNum < 1 || overNum > match.total_overs) {
      return res.status(400).json({ error: `over must be an integer between 1 and ${match.total_overs}` });
    }
    if (!BUCKETS.includes(bucket)) {
      return res.status(400).json({ error: `bucket must be one of: ${BUCKETS.join(', ')}` });
    }

    const state = getMatchState(req.params.id);
    if (isOverLocked(state, innNum, overNum)) {
      return res.status(409).json({
        error: `Predictions for innings ${innNum}, over ${overNum} are locked because the over has already started or completed.`
      });
    }

    try {
      const prediction = repo.createPrediction({
        matchId: req.params.id,
        userId: req.user.id,
        innings: innNum,
        over: overNum,
        bucket
      });
      return res.status(201).json({ prediction });
    } catch (err) {
      if (String(err.message).includes('UNIQUE constraint')) {
        return res.status(409).json({
          error: `You already predicted innings ${innNum}, over ${overNum}. Only one prediction per fan per over is allowed.`
        });
      }
      throw err;
    }
  });

  router.get('/:id/predictions/me', requireAuth, (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    res.json({ predictions: repo.getUserPredictions(req.params.id, req.user.id) });
  });

  router.get('/:id/leaderboard', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const leaderboard = repo.getLeaderboard(req.params.id, req.query.limit || 50);
    res.json({ matchId: req.params.id, leaderboard });
  });

  return router;
}
