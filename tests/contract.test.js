import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createAppServer } from '../server/index.js';
import { config } from '../server/config.js';

async function startTestServer() {
  const appSrv = await createAppServer({
    dbPath: ':memory:',
    autostartSim: false,
    redisUrl: ''
  });
  await new Promise((resolve) => appSrv.server.listen(0, '127.0.0.1', resolve));
  const { port } = appSrv.server.address();
  return {
    appSrv,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`
  };
}

async function reqJson(baseUrl, path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

function waitForOpen(ws) {
  return new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
}

test('full contract: auth, roles, live feed, predictions, chat, AI, 50-client WS & replay', async () => {
  const { appSrv, baseUrl, wsUrl } = await startTestServer();
  try {
    // 1. Health contract
    const health = await reqJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    // 2. Signup (cannot self-escalate to admin)
    const signup = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'Password123', name: 'Fan One', role: 'admin' }
    });
    assert.equal(signup.status, 201);
    assert.ok(signup.data.token);
    assert.equal(signup.data.user.role, 'fan');
    const fanToken = signup.data.token;

    // Duplicate email -> 409
    const dupSignup = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'Password123', name: 'Fan Dup' }
    });
    assert.equal(dupSignup.status, 409);

    // Login wrong password -> 401
    const badLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'fan1@test.com', password: 'wrong' }
    });
    assert.equal(badLogin.status, 401);

    // Admin login
    const adminLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: config.admin.email, password: config.admin.password }
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    const adminToken = adminLogin.data.token;

    // 3. Matches contract includes demo
    const matches = await reqJson(baseUrl, '/api/matches');
    assert.equal(matches.status, 200);
    assert.ok(matches.data.matches.some((m) => m.id === 'demo'));

    // 4. Simulate is admin-only
    assert.equal((await reqJson(baseUrl, '/api/matches/demo/simulate', { method: 'POST' })).status, 401);
    assert.equal((await reqJson(baseUrl, '/api/matches/demo/simulate', { method: 'POST', token: fanToken })).status, 403);

    // 5. Prediction before over 1 starts
    assert.equal(
      (await reqJson(baseUrl, '/api/matches/demo/predictions', {
        method: 'POST',
        body: { innings: 1, over: 1, bucket: '6-10' }
      })).status,
      401
    );
    assert.equal(
      (await reqJson(baseUrl, '/api/matches/demo/predictions', {
        method: 'POST',
        token: fanToken,
        body: { innings: 1, over: 1, bucket: '99-100' }
      })).status,
      400
    );
    const pred1 = await reqJson(baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '6-10' }
    });
    assert.equal(pred1.status, 201);

    // Duplicate prediction -> 409
    const dupPred = await reqJson(baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '0-5' }
    });
    assert.equal(dupPred.status, 409);

    // 6. Admin simulates 1st ball of over 1 -> over 1 is now LOCKED
    const simStep = await reqJson(baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'step' }
    });
    assert.equal(simStep.status, 200);
    assert.equal(simStep.data.ball.seq, 1);

    // Second fan tries to predict already-started over 1 -> 409 locked!
    const fan2 = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan2@test.com', password: 'Password123', name: 'Fan Two' }
    });
    const latePred = await reqJson(baseUrl, '/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2.data.token,
      body: { innings: 1, over: 1, bucket: '6-10' }
    });
    assert.equal(latePred.status, 409);

    // 7. 50 concurrent WebSocket clients receive a live ball within 1000ms
    const sockets = [];
    const receivedBallByClient = new Array(50).fill(null);
    const receivePromises = [];

    for (let i = 0; i < 50; i++) {
      const ws = new WebSocket(`${wsUrl}?matchId=demo&since=1`);
      sockets.push(ws);
      receivePromises.push(
        new Promise((resolve) => {
          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw));
            if (msg.type === 'ball' && msg.seq === 2) {
              receivedBallByClient[i] = { msg, at: Date.now() };
              resolve();
            }
          });
        })
      );
    }
    await Promise.all(sockets.map(waitForOpen));
    // Give hub one tick to finish empty replay handshakes
    await new Promise((r) => setTimeout(r, 80));

    const emitStart = Date.now();
    await reqJson(baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'step' }
    });

    await Promise.all(receivePromises);
    const maxLatencyMs = Math.max(...receivedBallByClient.map((r) => r.at - emitStart));
    assert.ok(maxLatencyMs < 1000, `Expected all 50 clients < 1000ms, got ${maxLatencyMs}ms`);
    for (const s of sockets) s.close();

    // 8. Burst 4 more balls so replay client is behind by several balls
    await reqJson(baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'burst', count: 4 }
    });
    const ballsResp = await reqJson(baseUrl, '/api/matches/demo/balls?since=2');
    assert.equal(ballsResp.status, 200);
    assert.equal(ballsResp.data.balls.length, 4);
    assert.deepEqual(
      ballsResp.data.balls.map((b) => b.seq),
      [3, 4, 5, 6]
    );

    // 9. Reconnecting client with since=2 gets balls [3,4,5,6] IN ORDER before live ball 7!
    const replaySeqs = [];
    const replayWs = new WebSocket(`${wsUrl}?matchId=demo&since=2`);
    const gotBall7 = new Promise((resolve) => {
      replayWs.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') {
          replaySeqs.push(msg.seq);
          if (msg.seq === 7) resolve();
        }
      });
    });
    await waitForOpen(replayWs);
    await new Promise((r) => setTimeout(r, 80));
    await reqJson(baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'step' }
    });
    await gotBall7;
    replayWs.close();
    assert.deepEqual(replaySeqs, [3, 4, 5, 6, 7]);

    // 10. Simulate until over 1 finishes and verify leaderboard scoring works
    for (let i = 0; i < 6; i++) {
      await reqJson(baseUrl, '/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: { action: 'step' }
      });
    }
    const lb = await reqJson(baseUrl, '/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.ok(lb.data.leaderboard.length >= 1);
    assert.equal(lb.data.leaderboard[0].userId, signup.data.user.id);
    assert.ok([0, 3, 10].includes(lb.data.leaderboard[0].points));

    // 11. Chat: clean passes (201), abusive blocked (422), rate limit triggers (429)
    const abuse = await reqJson(baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'you are an idiot moron' }
    });
    assert.equal(abuse.status, 422);

    // Use a fresh fan so moderation test didn't consume quota
    const fan3 = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'fan3@test.com', password: 'Password123', name: 'Chat Fan' }
    });
    for (let i = 0; i < 5; i++) {
      const okMsg = await reqJson(baseUrl, '/api/matches/demo/chat', {
        method: 'POST',
        token: fan3.data.token,
        body: { text: `Great shot #${i + 1}!` }
      });
      assert.equal(okMsg.status, 201);
    }
    const limited = await reqJson(baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      token: fan3.data.token,
      body: { text: 'Message 6 should rate limit!' }
    });
    assert.equal(limited.status, 429);

    // 12. Ask the match: grounded answer & explicit refusal
    const topQ = await reqJson(baseUrl, '/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' }
    });
    assert.equal(topQ.status, 200);
    assert.equal(topQ.data.refused, false);
    assert.ok(topQ.data.answer.includes('top scorer'));

    const refusalQ = await reqJson(baseUrl, '/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What will the weather be like tomorrow?' }
    });
    assert.equal(refusalQ.status, 200);
    assert.equal(refusalQ.data.refused, true);
    assert.ok(/can't answer/i.test(refusalQ.data.answer));
  } finally {
    await appSrv.shutdown();
  }
});
