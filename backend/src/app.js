import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { config } from './config/env.js';
import { createDatabase } from './db/database.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { computeMatchState } from './services/cricket.service.js';
import { createPubSub } from './services/pubsub.service.js';
import { createMatchSimulator } from './services/simulator.service.js';
import { createLiveMatchesService } from './services/liveMatches.service.js';
import { createRateLimiter } from './utils/rateLimiter.js';
import { createWsHub } from './ws/wsHub.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createMatchesRouter } from './routes/matches.routes.js';
import { createLiveMatchesRouter } from './routes/liveMatches.routes.js';
import { createPredictionsRouter } from './routes/predictions.routes.js';
import { createChatRouter } from './routes/chat.routes.js';
import { createAskRouter } from './routes/ask.routes.js';
import { createNotificationsRouter } from './routes/notifications.routes.js';

export async function createAppServer(options = {}) {
  const dbPath = options.dbPath ?? config.databasePath;
  const redisUrl = options.redisUrl ?? config.redisUrl;
  const instanceId = options.instanceId ?? config.instanceId;
  const autostartSim = options.autostartSim ?? config.demoSim.autostart;
  const simIntervalMs = options.simIntervalMs ?? config.demoSim.intervalMs;
  const resetPauseMs = options.resetPauseMs ?? config.demoSim.resetPauseMs;

  const repo = createDatabase(dbPath);
  const pubsub = await createPubSub({ redisUrl, instanceId });
  const { attachUser, requireAuth, requireAdmin } = createAuthMiddleware((id) => repo.findUserById(id));
  const chatLimiter = createRateLimiter({ maxRequests: 5, windowMs: 10_000 });
  const askLimiter = createRateLimiter({ maxRequests: 30, windowMs: 60_000 });
  const liveMatchesService = createLiveMatchesService();

  function getMatchState(matchId) {
    const match = repo.getMatch(matchId);
    if (!match) return null;
    const balls = repo.getAllBalls(matchId);
    const state = computeMatchState(match, balls);
    state.summaries = repo.getInningsSummaries(matchId);
    return state;
  }

  const app = express();
  const server = http.createServer(app);
  const wsHub = createWsHub({ server, repo, pubsub, getMatchState });
  const simulator = createMatchSimulator({
    repo,
    wsHub,
    matchId: 'demo',
    intervalMs: simIntervalMs,
    autostart: autostartSim,
    resetPauseMs
  });

  // Global middleware
  const corsOrigins =
    config.corsOrigin === '*'
      ? '*'
      : config.corsOrigin.split(',').map((o) => o.trim()).filter(Boolean);
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: '256kb' }));
  app.use(attachUser);

  // API routes
  app.use('/api', createHealthRouter({ instanceId, pubsub, wsHub, simulator, repo }));
  app.use('/api/auth', createAuthRouter({ repo, requireAuth }));
  app.use('/api/matches', createMatchesRouter({ repo, getMatchState, simulator, requireAdmin }));
  app.use('/api/live-matches', createLiveMatchesRouter({ liveMatchesService, requireAdmin }));
  app.use('/api/matches', createPredictionsRouter({ repo, getMatchState, requireAuth }));
  app.use('/api/matches', createChatRouter({ repo, wsHub, chatLimiter, requireAuth }));
  app.use('/api/matches', createAskRouter({ repo, askLimiter }));
  app.use('/api/notifications', createNotificationsRouter({ repo }));
  app.use('/api', notFoundHandler);

  // Optionally serve built frontend bundle (single-port production mode)
  const distDir = config.frontendDistDir;
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'Krikbuzz Live Backend API',
        status: 'ok',
        message: 'Backend is running independently. Start the frontend in /frontend (`npm run dev`).'
      });
    });
  }

  app.use(errorHandler);

  async function shutdown() {
    simulator.pause();
    chatLimiter.stop();
    askLimiter.stop();
    wsHub.close();
    await pubsub.close();
    await new Promise((resolve) => server.close(resolve));
    repo.close();
  }

  return { app, server, repo, wsHub, simulator, pubsub, shutdown };
}
