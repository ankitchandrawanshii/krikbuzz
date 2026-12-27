import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bucketForRuns,
  scorePrediction,
  formatOvers,
  computeRunRate,
  computeMatchState,
  isOverLocked
} from '../src/services/cricket.service.js';
import { hashPassword, verifyPassword, signToken, verifyToken } from '../src/middleware/auth.js';
import { createRateLimiter } from '../src/utils/rateLimiter.js';
import { moderateChatMessage, hasUnverifiedNumbers, generateBallCommentary, answerMatchQuestion } from '../src/services/ai.service.js';
import { createLiveMatchesService, normalizeExternalMatch, normalizeCricScoreMatch, sortLiveMatches } from '../src/services/liveMatches.service.js';

test('overs formatting counts legal balls only', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(1), '0.1');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');
  assert.equal(formatOvers(30), '5.0');
});

test('run rate calculation handles zero balls safely', () => {
  assert.equal(computeRunRate(0, 0), 0);
  assert.equal(computeRunRate(12, 6), 12);
  assert.equal(computeRunRate(15, 10), 9);
  assert.equal(computeRunRate(23, 14), 9.86);
});

test('prediction bucket & adjacent scoring (10 exact / 3 adjacent / 0 miss)', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(24), '11+');

  assert.deepEqual(scorePrediction('0-5', 3), { actualBucket: '0-5', points: 10, outcome: 'exact' });
  assert.deepEqual(scorePrediction('6-10', 8), { actualBucket: '6-10', points: 10, outcome: 'exact' });
  assert.deepEqual(scorePrediction('11+', 15), { actualBucket: '11+', points: 10, outcome: 'exact' });
  assert.deepEqual(scorePrediction('0-5', 7), { actualBucket: '6-10', points: 3, outcome: 'near' });
  assert.deepEqual(scorePrediction('11+', 6), { actualBucket: '6-10', points: 3, outcome: 'near' });
  assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', points: 0, outcome: 'miss' });
  assert.deepEqual(scorePrediction('11+', 2), { actualBucket: '0-5', points: 0, outcome: 'miss' });
});

test('scorecard handles wides, no-balls, byes, wickets & locking accurately', () => {
  const match = {
    id: 'm1',
    title: 'Test Match',
    team_a: 'IND',
    team_a_name: 'India',
    team_b: 'AUS',
    team_b_name: 'Australia',
    total_overs: 2,
    max_wickets: 10,
    status: 'live'
  };
  const balls = [
    { seq: 1, innings: 1, over: 1, ballInOver: 1, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit', nonStriker: 'Kohli', bowler: 'Starc', runsOffBat: 4, extras: 0, extraType: null },
    { seq: 2, innings: 1, over: 1, ballInOver: 1, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit', nonStriker: 'Kohli', bowler: 'Starc', runsOffBat: 0, extras: 1, extraType: 'wide' },
    { seq: 3, innings: 1, over: 1, ballInOver: 1, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit', nonStriker: 'Kohli', bowler: 'Starc', runsOffBat: 6, extras: 1, extraType: 'noball' },
    { seq: 4, innings: 1, over: 1, ballInOver: 2, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit', nonStriker: 'Kohli', bowler: 'Starc', runsOffBat: 0, extras: 2, extraType: 'legbye' },
    { seq: 5, innings: 1, over: 1, ballInOver: 3, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit', nonStriker: 'Kohli', bowler: 'Starc', runsOffBat: 0, extras: 0, isWicket: true, wicketType: 'caught', playerOut: 'Rohit', fielder: 'Warner' }
  ];

  const state = computeMatchState(match, balls);
  assert.equal(state.scoreboard.runs, 14);
  assert.equal(state.scoreboard.wickets, 1);
  assert.equal(state.scoreboard.overs, '0.3'); // wide + noball excluded!
  assert.equal(state.scoreboard.legalBalls, 3);
  assert.equal(state.scoreboard.extras, 4);
  assert.equal(state.innings[0].batters[0].runs, 10); // 4 + 6 (wide/lb excluded)
  assert.equal(state.innings[0].batters[0].balls, 4); // wide does not count as ball faced
  assert.equal(state.innings[0].bowlers[0].runs, 12); // legbye excluded from bowler runs
  assert.equal(isOverLocked(state, 1, 1), true);
  assert.equal(isOverLocked(state, 1, 2), false);
});

test('auth password hashing and JWT verification reject tampering', () => {
  const hash = hashPassword('Secret123!');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('Secret123!', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);

  const token = signToken({ id: 'u_1', email: 'a@b.com', name: 'Fan', role: 'fan' }, 'test-secret', 60);
  const decoded = verifyToken(token, 'test-secret');
  assert.equal(decoded.sub, 'u_1');
  assert.equal(decoded.role, 'fan');

  // Tampered signature must fail
  assert.equal(verifyToken(token + 'x', 'test-secret'), null);
  assert.equal(verifyToken(token, 'wrong-secret'), null);

  // Expired token must fail
  const expired = signToken({ id: 'u_1', email: 'a@b.com', name: 'Fan', role: 'fan' }, 'test-secret', -5);
  assert.equal(verifyToken(expired, 'test-secret'), null);
});

test('sliding window rate limiter enforces 5 messages per 10s', () => {
  const limiter = createRateLimiter({ maxRequests: 5, windowMs: 10_000 });
  try {
    for (let i = 0; i < 5; i++) {
      assert.equal(limiter.check('u1').allowed, true);
    }
    const sixth = limiter.check('u1');
    assert.equal(sixth.allowed, false);
    assert.ok(sixth.retryAfterSeconds >= 1);
    // Different user is independent
    assert.equal(limiter.check('u2').allowed, true);
  } finally {
    limiter.stop();
  }
});

test('AI moderation blocks abuse while allowing excited cricket banter', async () => {
  const goodMessages = ['What a SIX by Kohli!!', 'Bumrah is unstoppable!', 'Get him out!', '4 runs, crisp drive!'];
  for (const text of goodMessages) {
    const res = await moderateChatMessage(text);
    assert.equal(res.allowed, true, `Expected allowed for: ${text}`);
  }

  const badMessages = ['you are an idiot loser', 'go kill yourself', 'stfu moron', 'f**k off'.replace('**', 'uc')];
  for (const text of badMessages) {
    const res = await moderateChatMessage(text);
    assert.equal(res.allowed, false, `Expected blocked for: ${text}`);
  }
});

test('numeric hallucination guardrail detects invented stats', async () => {
  const facts = { runs: 42, wickets: 2, overs: '3.2' };
  assert.equal(hasUnverifiedNumbers('India are 42/2 in 3.2 overs.', facts).invalid, false);
  assert.equal(hasUnverifiedNumbers('India are 99/2 in 3.2 overs.', facts).invalid, true);

  const c = await generateBallCommentary(
    { seq: 5, label: '0.5', batter: 'Virat Kohli', bowler: 'Mitchell Starc', battingTeam: 'India', runsOffBat: 6, extras: 0, totalRuns: 6, extraType: null, isWicket: false },
    { runs: 18, wickets: 0, overs: '0.5' }
  );
  assert.ok(c.commentary.includes('Virat Kohli'));
  assert.ok(c.commentary.includes('Mitchell Starc'));
  assert.ok(!c.commentary.includes('\n'));
});

test('Ask AI handles Hinglish and multi-part batting/wicket questions + Hinglish refusals', async () => {
  const match = {
    id: 'demo',
    title: 'IND vs AUS',
    team_a: 'IND',
    team_a_name: 'India',
    team_b: 'AUS',
    team_b_name: 'Australia',
    total_overs: 5,
    max_wickets: 10,
    status: 'live'
  };
  const balls = [
    { seq: 1, innings: 1, over: 1, ballInOver: 1, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Shubman Gill', bowler: 'Mitchell Starc', runsOffBat: 4, extras: 0 },
    { seq: 2, innings: 1, over: 1, ballInOver: 2, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Rohit Sharma', nonStriker: 'Shubman Gill', bowler: 'Mitchell Starc', runsOffBat: 0, extras: 0, isWicket: true, wicketType: 'caught', playerOut: 'Rohit Sharma', fielder: 'David Warner' },
    { seq: 3, innings: 1, over: 1, ballInOver: 3, battingTeam: 'India', bowlingTeam: 'Australia', batter: 'Virat Kohli', nonStriker: 'Shubman Gill', bowler: 'Mitchell Starc', runsOffBat: 6, extras: 0 }
  ];
  const state = computeMatchState(match, balls);

  const combined = await answerMatchQuestion('abhi kon batting ker rha kon kon out ho gaya', state, balls);
  assert.equal(combined.refused, false);
  assert.ok(combined.answer.includes('Currently batting for India'));
  assert.ok(combined.answer.includes('Virat Kohli'));
  assert.ok(combined.answer.includes('Shubman Gill'));
  assert.ok(combined.answer.includes('Out so far (1)'));
  assert.ok(combined.answer.includes('Rohit Sharma'));

  const bowlerQ = await answerMatchQuestion('abhi kon bowling kar raha hai', state, balls);
  assert.equal(bowlerQ.refused, false);
  assert.ok(bowlerQ.answer.includes('Mitchell Starc'));

  const playerQ = await answerMatchQuestion('kohli ne kitne run banaye', state, balls);
  assert.equal(playerQ.refused, false);
  assert.ok(playerQ.answer.includes('Virat Kohli') && playerQ.answer.includes('6 runs'));

  const weatherRefusal = await answerMatchQuestion('aaj ka mausam kaisa hai', state, balls);
  assert.equal(weatherRefusal.refused, true);

  const predictRefusal = await answerMatchQuestion('kon jeetega match', state, balls);
  assert.equal(predictRefusal.refused, true);
});

test('CricketData live matches service normalizes, sorts India live first, and caches quota', async () => {
  const unconfigured = createLiveMatchesService({ apiKey: '' });
  const uncfgRes = await unconfigured.getLiveMatches();
  assert.equal(uncfgRes.configured, false);
  assert.deepEqual(uncfgRes.matches, []);

  let calls = 0;
  const mockFetch = async (url) => {
    calls += 1;
    if (String(url).includes('/cricScore')) {
      return {
        ok: true,
        json: async () => ({
          status: 'success',
          info: { hitsToday: 7, hitsLimit: 100 },
          data: [
            { id: 'c1', name: 'ENG vs AUS', matchType: 'odi', ms: 'result', status: 'ENG won', t1: 'England [ENG]', t2: 'Australia [AUS]', t1s: '250/8 (50)', t2s: '240/10 (49.2)' },
            { id: 'l1', name: 'IND vs SL', matchType: 't20', ms: 'live', status: 'IND need 20 runs', t1: 'India [IND]', t2: 'Sri Lanka [SL]', t1s: '142/3 (15.2)', t2s: '161/6 (20)' },
            { id: 'l2', name: 'NZ vs PAK', matchType: 't20', ms: 'live', status: 'Live', t1: 'New Zealand [NZ]', t2: 'Pakistan [PAK]', t1s: '', t2s: '' }
          ]
        })
      };
    }
    throw new Error('Unexpected fallback call: ' + url);
  };

  const svc = createLiveMatchesService({ apiKey: 'test-key', cacheTtlMs: 300_000, fetchFn: mockFetch });
  const first = await svc.getLiveMatches();
  const second = await svc.getLiveMatches();
  assert.equal(calls, 1); // Single cricScore hit, second served from cache!
  assert.equal(first.endpointUsed, 'cricScore');
  assert.equal(first.configured, true);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(first.liveCount, 2);
  assert.equal(first.quota.hitsToday, 7);
  assert.equal(first.matches[0].id, 'l1'); // India live match sorted #1!
  assert.equal(first.matches[0].scores[0].runs, 142);
  assert.equal(first.matches[0].teams[0].shortName, 'IND');

  const cs = normalizeCricScoreMatch({ id: 's1', t1: 'India [IND]', t2: 'Sri Lanka [SL]', t1s: '10/0 (1.0)', ms: 'live' });
  assert.equal(cs.isIndia, true);
  assert.equal(cs.isLive, true);

  const normalized = normalizeExternalMatch({ id: 'x', teams: ['India', 'Sri Lanka'], matchStarted: true, matchEnded: false });
  assert.equal(normalized.isIndia, true);
  assert.equal(sortLiveMatches([normalized]).length, 1);
});
