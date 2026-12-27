import { Router } from 'express';
import { moderateChatMessage } from '../services/ai.service.js';

export function createChatRouter({ repo, wsHub, chatLimiter, requireAuth }) {
  const router = Router();

  router.get('/:id/chat', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const messages = repo.getRecentChat(req.params.id, req.query.limit || 60);
    res.json({ matchId: req.params.id, messages });
  });

  router.post('/:id/chat', requireAuth, async (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      return res.status(400).json({ error: 'Message text cannot be empty.' });
    }
    if (text.length > 400) {
      return res.status(400).json({ error: 'Message text cannot exceed 400 characters.' });
    }

    // Rate limit: 5 messages per 10 seconds per user
    const rl = chatLimiter.check(`chat:${req.user.id}`);
    if (!rl.allowed) {
      res.set('Retry-After', String(rl.retryAfterSeconds));
      return res.status(429).json({
        error: `Slow down! Rate limit is 5 messages per 10 seconds. Retry in ${rl.retryAfterSeconds}s.`,
        retryAfterSeconds: rl.retryAfterSeconds
      });
    }

    // AI + deterministic moderation blocking abuse with HTTP 422
    const mod = await moderateChatMessage(text);
    if (!mod.allowed) {
      return res.status(422).json({
        error: mod.reason || 'Message blocked by AI moderation.',
        category: mod.category,
        flagged: true,
        provider: mod.provider
      });
    }

    const message = repo.addChatMessage({
      matchId: req.params.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text
    });

    await wsHub.broadcast(req.params.id, {
      type: 'chat',
      matchId: req.params.id,
      message
    });

    return res.status(201).json({ message });
  });

  return router;
}
