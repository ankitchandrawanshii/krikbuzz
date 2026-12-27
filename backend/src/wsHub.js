import { WebSocketServer, WebSocket } from 'ws';

/**
 * WebSocket Hub mounted at /ws?matchId=<id>&since=<seq>
 *
 * Race-free reconnect replay algorithm (M3):
 * 1. Immediately register the client in `replaying = true` with a pending queue.
 * 2. Read every persisted ball with `seq > since` in ascending `seq` order from SQLite.
 * 3. Stream every missed ball to the client in order, tracking `lastSentSeq`.
 * 4. Drain any live messages buffered during step 2-3 (filtering out `seq <= lastSentSeq`).
 * 5. Flip `replaying = false` so subsequent live messages stream directly.
 *
 * Guarantees: zero missed balls, zero duplicates, strict ascending `seq` order.
 */
export function createWsHub({ server, repo, pubsub, getMatchState }) {
  const wss = new WebSocketServer({ noServer: true });
  const matchClients = new Map(); // matchId -> Set<ClientState>
  const matchSubscriptions = new Map(); // matchId -> unsubscribe fn
  const metrics = {
    totalConnections: 0,
    totalMessagesSent: 0,
    totalBallsBroadcast: 0,
    lastBroadcastFanoutMs: 0,
    maxBroadcastFanoutMs: 0
  };

  function safeSend(ws, obj) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    // Guard against unbounded memory on stalled clients
    if (ws.bufferedAmount > 4 * 1024 * 1024) {
      try {
        ws.close(1013, 'Slow consumer');
      } catch {
        // ignore
      }
      return false;
    }
    try {
      ws.send(JSON.stringify(obj));
      metrics.totalMessagesSent += 1;
      return true;
    } catch {
      return false;
    }
  }

  async function ensureSubscribed(matchId) {
    if (matchSubscriptions.has(matchId)) return;
    const unsub = await pubsub.subscribe(`match:${matchId}`, (event) => {
      dispatchLocal(matchId, event);
    });
    matchSubscriptions.set(matchId, unsub);
  }

  function dispatchLocal(matchId, event) {
    const clients = matchClients.get(matchId);
    if (!clients || clients.size === 0) return;

    const startNs = process.hrtime.bigint();
    const serialized = JSON.stringify(event);
    const isBall = event.type === 'ball' && typeof event.seq === 'number';
    let sent = 0;

    for (const client of clients) {
      if (client.replaying) {
        client.pendingQueue.push(event);
        continue;
      }
      if (isBall && event.seq <= client.lastSentSeq) {
        continue;
      }
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.ws.bufferedAmount > 4 * 1024 * 1024) {
        try {
          client.ws.close(1013, 'Slow consumer');
        } catch {
          // ignore
        }
        continue;
      }
      try {
        client.ws.send(serialized);
        if (isBall) client.lastSentSeq = event.seq;
        sent += 1;
        metrics.totalMessagesSent += 1;
      } catch {
        // cleaned up on close event
      }
    }

    if (isBall) {
      const fanoutMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      metrics.totalBallsBroadcast += 1;
      metrics.lastBroadcastFanoutMs = Number(fanoutMs.toFixed(3));
      if (metrics.lastBroadcastFanoutMs > metrics.maxBroadcastFanoutMs) {
        metrics.maxBroadcastFanoutMs = metrics.lastBroadcastFanoutMs;
      }
    }
    return sent;
  }

  async function broadcast(matchId, event) {
    await ensureSubscribed(matchId);
    await pubsub.publish(`match:${matchId}`, event);
  }

  function removeClient(client) {
    const set = matchClients.get(client.matchId);
    if (!set) return;
    set.delete(client);
    if (set.size === 0) {
      matchClients.delete(client.matchId);
      const unsub = matchSubscriptions.get(client.matchId);
      if (unsub) {
        matchSubscriptions.delete(client.matchId);
        Promise.resolve(unsub()).catch(() => {});
      }
    }
  }

  wss.on('connection', async (ws, req, params) => {
    const { matchId, since } = params;
    const match = repo.getMatch(matchId);
    if (!match) {
      safeSend(ws, { type: 'error', message: `Match "${matchId}" not found` });
      ws.close(1008, 'Match not found');
      return;
    }

    metrics.totalConnections += 1;
    const client = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: since,
      pendingQueue: [],
      isAlive: true
    };

    if (!matchClients.has(matchId)) {
      matchClients.set(matchId, new Set());
    }
    matchClients.get(matchId).add(client);
    await ensureSubscribed(matchId);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'ping') {
          safeSend(ws, { type: 'pong', ts: Date.now() });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => removeClient(client));
    ws.on('error', () => removeClient(client));

    // Send connected handshake with current scoreboard snapshot
    const state = getMatchState(matchId);
    safeSend(ws, {
      type: 'connected',
      matchId,
      since,
      instanceId: pubsub.instanceId,
      pubsubMode: pubsub.mode,
      lastSeq: state.lastSeq,
      scoreboard: state.scoreboard
    });

    // Step 2 & 3: Replay every missed ball in strict ascending seq order BEFORE live ones
    const missedBalls = repo.getBallsSince(matchId, since);
    if (missedBalls.length > 0) {
      safeSend(ws, {
        type: 'replay_start',
        matchId,
        since,
        count: missedBalls.length
      });
      for (const ball of missedBalls) {
        if (ws.readyState !== WebSocket.OPEN) break;
        safeSend(ws, {
          type: 'ball',
          matchId,
          seq: ball.seq,
          replayed: true,
          ball,
          serverTs: Date.now()
        });
        client.lastSentSeq = ball.seq;
      }
      safeSend(ws, {
        type: 'replay_end',
        matchId,
        lastSeq: client.lastSentSeq
      });
    }

    // Step 4: Drain live messages that arrived while replaying, strictly deduped
    const queued = client.pendingQueue;
    client.pendingQueue = [];
    queued.sort((a, b) => {
      if (a.type === 'ball' && b.type === 'ball') return a.seq - b.seq;
      return 0;
    });
    for (const evt of queued) {
      if (evt.type === 'ball' && evt.seq <= client.lastSentSeq) continue;
      if (evt.type === 'match_reset') {
        client.lastSentSeq = 0;
      }
      safeSend(ws, evt);
      if (evt.type === 'ball') client.lastSentSeq = evt.seq;
    }

    // Step 5: Go live!
    client.replaying = false;
  });

  // Handle HTTP upgrade strictly on /ws path
  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      const matchId = url.searchParams.get('matchId') || 'demo';
      const rawSince = url.searchParams.get('since');
      const parsedSince = rawSince !== null ? Number(rawSince) : 0;
      const since = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, { matchId, since });
      });
    } catch {
      socket.destroy();
    }
  });

  // Heartbeat every 25s to reap dead connections cleanly
  const heartbeat = setInterval(() => {
    for (const clients of matchClients.values()) {
      for (const client of clients) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {
          // ignore
        }
      }
    }
  }, 25000);
  heartbeat.unref?.();

  return {
    broadcast,
    resetClientSeqs(matchId) {
      const clients = matchClients.get(matchId);
      if (!clients) return;
      for (const c of clients) c.lastSentSeq = 0;
    },
    getStats() {
      const perMatch = {};
      let activeClients = 0;
      for (const [id, set] of matchClients.entries()) {
        perMatch[id] = set.size;
        activeClients += set.size;
      }
      return {
        activeClients,
        perMatch,
        pubsubMode: pubsub.mode,
        instanceId: pubsub.instanceId,
        ...metrics
      };
    },
    close() {
      clearInterval(heartbeat);
      for (const unsub of matchSubscriptions.values()) {
        Promise.resolve(unsub()).catch(() => {});
      }
      matchSubscriptions.clear();
      for (const clients of matchClients.values()) {
        for (const c of clients) {
          try {
            c.ws.close(1001, 'Server shutting down');
          } catch {
            // ignore
          }
        }
      }
      matchClients.clear();
      wss.close();
    }
  };
}
