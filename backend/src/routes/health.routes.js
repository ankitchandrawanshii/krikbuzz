import { Router } from 'express';
import { getActiveProvider } from '../services/ai.service.js';

export function createHealthRouter({ instanceId, pubsub, wsHub, simulator, repo }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    const ws = wsHub.getStats();
    res.json({
      status: 'ok',
      instanceId,
      pubsubMode: pubsub.mode,
      aiProvider: getActiveProvider(),
      wsClients: ws.activeClients,
      simulator: simulator.getStatus(),
      uptimeSec: Math.floor(process.uptime())
    });
  });

  router.get('/metrics', (_req, res) => {
    res.json({
      ws: wsHub.getStats(),
      simulator: simulator.getStatus(),
      aiProvider: getActiveProvider(),
      matches: repo.listMatches().map((m) => ({ id: m.id, lastSeq: repo.getMaxSeq(m.id) }))
    });
  });

  return router;
}
