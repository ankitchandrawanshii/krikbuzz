import { Router } from 'express';

export function createMatchesRouter({ repo, getMatchState, simulator, requireAdmin }) {
  const router = Router();

  router.get('/', (_req, res) => {
    const matches = repo.listMatches().map((m) => {
      const state = getMatchState(m.id);
      return {
        id: m.id,
        title: m.title,
        format: m.format,
        venue: m.venue,
        status: state.status,
        totalOvers: m.total_overs,
        teamA: state.teamA,
        teamB: state.teamB,
        currentInnings: state.currentInnings,
        lastSeq: state.lastSeq,
        scoreboard: state.scoreboard,
        topScorer: state.topScorer,
        topWicketTaker: state.topWicketTaker,
        resultText: state.resultText
      };
    });
    res.json({ matches });
  });

  router.get('/:id', (req, res) => {
    const state = getMatchState(req.params.id);
    if (!state) return res.status(404).json({ error: 'Match not found' });
    res.json({ match: state, simulator: req.params.id === 'demo' ? simulator.getStatus() : null });
  });

  router.get('/:id/balls', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const sinceParam = req.query.since;
    const since = sinceParam !== undefined ? Number(sinceParam) : 0;
    if (!Number.isFinite(since) || since < 0) {
      return res.status(400).json({ error: 'Invalid "since" sequence number' });
    }
    const balls = repo.getBallsSince(req.params.id, Math.floor(since));
    res.json({ matchId: req.params.id, since: Math.floor(since), balls });
  });

  router.get('/:id/summaries', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    res.json({ summaries: repo.getInningsSummaries(req.params.id) });
  });

  // Admin-only simulator control
  router.post('/:id/simulate', requireAdmin, async (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    if (req.params.id !== 'demo') {
      return res.status(400).json({ error: 'Only the "demo" match has an active simulator.' });
    }

    const { action = 'step', count = 1, intervalMs } = req.body || {};
    if (action === 'pause') {
      return res.json({ ok: true, status: simulator.pause() });
    }
    if (action === 'start') {
      return res.json({ ok: true, status: simulator.start(intervalMs) });
    }
    if (action === 'reset') {
      const fresh = await simulator.resetMatch();
      return res.json({ ok: true, status: simulator.getStatus(), scoreboard: fresh.scoreboard });
    }
    if (action === 'burst') {
      const n = Math.min(30, Math.max(1, Number(count) || 3));
      const emitted = [];
      for (let i = 0; i < n; i++) {
        const result = await simulator.step();
        if (result?.ball) emitted.push(result.ball);
        if (result?.completed) break;
      }
      return res.json({ ok: true, emittedCount: emitted.length, balls: emitted, status: simulator.getStatus() });
    }

    const result = await simulator.step();
    return res.json({ ok: true, ...result, status: simulator.getStatus() });
  });

  return router;
}
