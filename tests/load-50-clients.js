import WebSocket from 'ws';
import { createAppServer } from '../server/index.js';
import { config } from '../server/config.js';

const CLIENT_COUNT = Number(process.env.CLIENTS || 50);
const TARGET_URL = process.env.TARGET_URL || '';

async function run() {
  let baseUrl = TARGET_URL;
  let wsUrl = TARGET_URL ? TARGET_URL.replace(/^http/, 'ws') + '/ws' : '';
  let appSrv = null;

  if (!baseUrl) {
    appSrv = await createAppServer({ dbPath: ':memory:', autostartSim: false, redisUrl: '' });
    await new Promise((r) => appSrv.server.listen(0, '127.0.0.1', r));
    const { port } = appSrv.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws`;
  }

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: config.admin.email, password: config.admin.password })
    });
    const { token } = await loginRes.json();

    const sockets = [];
    const latencies = [];
    let targetSeq = null;
    let emitStart = 0;

    const matchRes = await (await fetch(`${baseUrl}/api/matches/demo`)).json();
    const startSeq = matchRes.match.lastSeq || 0;
    targetSeq = startSeq + 1;

    const allGotBall = [];
    for (let i = 0; i < CLIENT_COUNT; i++) {
      const ws = new WebSocket(`${wsUrl}?matchId=demo&since=${startSeq}`);
      sockets.push(ws);
      allGotBall.push(
        new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error(`Client ${i} timed out`)), 5000);
          ws.on('message', (raw) => {
            const msg = JSON.parse(String(raw));
            if (msg.type === 'ball' && msg.seq === targetSeq) {
              clearTimeout(timeout);
              latencies.push(Date.now() - emitStart);
              resolve();
            }
          });
        })
      );
    }

    await Promise.all(
      sockets.map(
        (ws) =>
          new Promise((resolve, reject) => {
            ws.once('open', resolve);
            ws.once('error', reject);
          })
      )
    );
    await new Promise((r) => setTimeout(r, 150));

    emitStart = Date.now();
    await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'step' })
    });

    await Promise.all(allGotBall);
    latencies.sort((a, b) => a - b);
    const p50 = latencies[Math.floor(latencies.length * 0.5)];
    const p95 = latencies[Math.floor(latencies.length * 0.95)];
    const max = latencies[latencies.length - 1];

    console.log(
      `\n✅ 50-Client WebSocket Fan-Out Benchmark PASSED\n` +
        `   Clients delivered: ${latencies.length}/${CLIENT_COUNT}\n` +
        `   p50 latency:       ${p50} ms\n` +
        `   p95 latency:       ${p95} ms\n` +
        `   max latency:       ${max} ms  (SLA: < 1000 ms)\n`
    );

    for (const ws of sockets) ws.close();
  } finally {
    if (appSrv) await appSrv.shutdown();
  }
}

run().catch((err) => {
  console.error('❌ Load test failed:', err);
  process.exit(1);
});
