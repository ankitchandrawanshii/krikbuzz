import { Router } from 'express';
import { computeMatchState } from '../services/cricket.service.js';
import { answerMatchQuestion } from '../services/ai.service.js';

export function createAskRouter({ repo, askLimiter }) {
  const router = Router();

  router.post('/:id/ask', async (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      return res.status(400).json({ error: 'Question cannot be empty.' });
    }
    if (question.length > 300) {
      return res.status(400).json({ error: 'Question cannot exceed 300 characters.' });
    }

    const rl = askLimiter.check(`ask:${req.user?.id || req.ip}`);
    if (!rl.allowed) {
      return res.status(429).json({ error: 'Too many questions. Please wait a moment.' });
    }

    const balls = repo.getAllBalls(req.params.id);
    const state = computeMatchState(match, balls);
    const result = await answerMatchQuestion(question, state, balls);
    return res.json({
      matchId: req.params.id,
      question,
      ...result
    });
  });

  return router;
}
