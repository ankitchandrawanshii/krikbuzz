import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { createDatabase } from './db.js';
import { createAuthMiddleware, signToken, verifyPassword } from './auth.js';
import { BUCKETS, computeMatchState, isOverLocked } from './cricket.js';
import { createPubSub } from './pubsub.js';
import { createWsHub } from './wsHub.js';
import { createMatchSimulator } from './simulator.js';
import { createRateLimiter } from './rateLimiter.js';
import { answerMatchQuestion, getActiveProvider, moderateChatMessage } from './ai.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  const corsOrigins = config.corsOrigin === '*'
    ? '*'
    : config.corsOrigin.split(',').map((o) => o.trim()).filter(Boolean);
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json({ limit: '256kb' }));
  app.use(attachUser);

  // --- Health & Meta ---
  app.get('/api/health', (_req, res) => {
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

  app.get('/api/metrics', (_req, res) => {
    res.json({
      ws: wsHub.getStats(),
      simulator: simulator.getStatus(),
      aiProvider: getActiveProvider(),
      matches: repo.listMatches().map((m) => ({ id: m.id, lastSeq: repo.getMaxSeq(m.id) }))
    });
  });

  // --- Auth (M1) ---
  app.post('/api/auth/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanPassword = typeof password === 'string' ? password : '';

    if (!EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (cleanName.length < 2 || cleanName.length > 60) {
      return res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    }
    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (repo.findUserByEmail(cleanEmail)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Never trust client-supplied role; always assign 'fan' on public signup
    const user = repo.createUser({ email: cleanEmail, name: cleanName, password: cleanPassword, role: 'fan' });
    const token = signToken(user);
    return res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPassword = typeof password === 'string' ? password : '';
    if (!cleanEmail || !cleanPassword) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const record = repo.findUserByEmail(cleanEmail);
    if (!record || !verifyPassword(cleanPassword, record.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const user = { id: record.id, email: record.email, name: record.name, role: record.role };
    const token = signToken(user);
    return res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // --- Matches & Balls (M2) ---
  app.get('/api/matches', (_req, res) => {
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

  app.get('/api/matches/:id', (req, res) => {
    const state = getMatchState(req.params.id);
    if (!state) return res.status(404).json({ error: 'Match not found' });
    res.json({ match: state, simulator: req.params.id === 'demo' ? simulator.getStatus() : null });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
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

  // --- Predictions & Leaderboard (M4) ---
  app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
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

  app.get('/api/matches/:id/predictions/me', requireAuth, (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    res.json({ predictions: repo.getUserPredictions(req.params.id, req.user.id) });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const leaderboard = repo.getLeaderboard(req.params.id, req.query.limit || 50);
    res.json({ matchId: req.params.id, leaderboard });
  });

  // --- Fan Chat (M5) ---
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const messages = repo.getRecentChat(req.params.id, req.query.limit || 60);
    res.json({ matchId: req.params.id, messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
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

  // --- Ask the Match (M6b) ---
  app.post('/api/matches/:id/ask', async (req, res) => {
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

  // --- Admin-only Simulator Control ---
  app.post('/api/matches/:id/simulate', requireAdmin, async (req, res) => {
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

  // --- Innings Summaries (G2) ---
  app.get('/api/matches/:id/summaries', (req, res) => {
    const match = repo.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    res.json({ summaries: repo.getInningsSummaries(req.params.id) });
  });

  // --- Push notification subscription registration (Bonus) ---
  app.post('/api/notifications/subscribe', (req, res) => {
    const { matchId, endpoint, keys } = req.body || {};
    if (!endpoint || typeof endpoint !== 'string') {
      return res.status(400).json({ error: 'Valid push subscription endpoint is required.' });
    }
    const saved = repo.savePushSubscription({ matchId, endpoint, keys });
    res.status(201).json({ ok: true, subscription: saved });
  });

  // 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Serve built React PWA frontend from ../frontend/dist if present (single-port mode)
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
        message: 'Backend is running independently. Start the frontend in /frontend (`npm run dev`) or build it (`npm run build`).'
      });
    });
  }

  // Centralized error handler
  app.use((err, _req, res, _next) => {
    console.error('[Server error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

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

// Direct CLI execution entrypoint
const isMain = process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
if (isMain) {
  const instance = await createAppServer();
  instance.server.listen(config.port, () => {
    console.log(
      `\n🏏 Krikbuzz Live [${config.instanceId}] running at http://localhost:${config.port}\n` +
        `   WebSocket hub: ws://localhost:${config.port}/ws?matchId=demo&since=0\n` +
        `   Pub/Sub mode:  ${instance.pubsub.mode}\n` +
        `   AI provider:   ${getActiveProvider().name} (${getActiveProvider().model})\n` +
        `   Demo admin:    ${config.admin.email} / ${config.admin.password}\n`
    );
  });

  const handleSignal = async () => {
    console.log('\nShutting down Krikbuzz Live...');
    await instance.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);
}
