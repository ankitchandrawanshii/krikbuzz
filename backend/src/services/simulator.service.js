import { computeMatchState, scorePrediction } from './cricket.service.js';
import { generateBallCommentary, generateInningsSummary } from './ai.service.js';

const ROSTERS = {
  India: {
    batters: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Jasprit Bumrah',
      'Kuldeep Yadav',
      'Arshdeep Singh'
    ],
    bowlers: ['Jasprit Bumrah', 'Arshdeep Singh', 'Hardik Pandya', 'Kuldeep Yadav', 'Ravindra Jadeja'],
    fielders: ['Virat Kohli', 'Ravindra Jadeja', 'Hardik Pandya', 'Suryakumar Yadav', 'Rishabh Pant', 'Shubman Gill']
  },
  Australia: {
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'David Warner',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Josh Inglis',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood'
    ],
    bowlers: ['Mitchell Starc', 'Pat Cummins', 'Josh Hazlewood', 'Adam Zampa', 'Glenn Maxwell'],
    fielders: ['Glenn Maxwell', 'David Warner', 'Pat Cummins', 'Josh Inglis', 'Marcus Stoinis', 'Mitchell Marsh']
  }
};

function weightedPick(items) {
  const total = items.reduce((s, x) => s + x.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function getRoster(teamName) {
  return ROSTERS[teamName] || ROSTERS.India;
}

/**
 * Reconstruct the active batting crease & current bowler purely from persisted balls,
 * so the simulator survives restarts without losing state!
 */
function deriveCreaseState(match, state) {
  const inn = state.innings[state.currentInnings - 1];
  const battingRoster = getRoster(inn.battingTeam);
  const bowlingRoster = getRoster(inn.bowlingTeam);
  const innBalls = state.innings[state.currentInnings - 1];
  const completedOvers = Math.floor(innBalls.legalBalls / 6);
  const legalInCurrentOver = innBalls.legalBalls % 6;
  const currentOverNum = completedOvers + 1;

  // Replay batters in order of appearance and dismissals to find striker & non-striker
  let striker = battingRoster.batters[0];
  let nonStriker = battingRoster.batters[1];
  let nextIdx = 2;
  let lastOverNumber = 0;

  const currentInnBalls = [];
  if (state.rawBalls) {
    for (const b of state.rawBalls) {
      if (b.innings === state.currentInnings) currentInnBalls.push(b);
    }
  }

  for (const b of currentInnBalls) {
    if (b.over !== lastOverNumber && lastOverNumber > 0) {
      // Swap strike at end of over
      [striker, nonStriker] = [nonStriker, striker];
    }
    lastOverNumber = b.over;
    striker = b.batter;
    nonStriker = b.nonStriker;

    if (b.isWicket) {
      const nextBatter = battingRoster.batters[nextIdx] || battingRoster.batters[battingRoster.batters.length - 1];
      nextIdx = Math.min(nextIdx + 1, battingRoster.batters.length);
      if ((b.playerOut || b.batter) === striker) {
        striker = nextBatter;
      } else {
        nonStriker = nextBatter;
      }
    } else {
      const runsForStrike = b.extraType === 'bye' || b.extraType === 'legbye' ? b.extras : b.runsOffBat;
      if (runsForStrike % 2 === 1) {
        [striker, nonStriker] = [nonStriker, striker];
      }
    }
  }

  // If the previous over just ended (6 legal balls bowled), swap strike for the new over
  if (currentInnBalls.length > 0 && legalInCurrentOver === 0) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const bowler = bowlingRoster.bowlers[(currentOverNum - 1) % bowlingRoster.bowlers.length];
  return {
    innings: state.currentInnings,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    striker,
    nonStriker,
    bowler,
    currentOverNum,
    ballInOver: legalInCurrentOver + 1,
    legalInCurrentOver,
    fielders: bowlingRoster.fielders
  };
}

function generateDeliveryOutcome(crease) {
  const roll = weightedPick([
    { type: 'dot', weight: 22 },
    { type: '1', weight: 26 },
    { type: '2', weight: 10 },
    { type: '3', weight: 2 },
    { type: '4', weight: 16 },
    { type: '6', weight: 9 },
    { type: 'wide', weight: 4 },
    { type: 'noball', weight: 2 },
    { type: 'legbye', weight: 2 },
    { type: 'bye', weight: 1 },
    { type: 'wicket', weight: 6 }
  ]);

  if (roll.type === 'wide') {
    const extraRuns = Math.random() < 0.15 ? 2 : 1;
    return { runsOffBat: 0, extras: extraRuns, extraType: 'wide', isWicket: false };
  }
  if (roll.type === 'noball') {
    const batRuns = weightedPick([
      { v: 0, weight: 40 },
      { v: 1, weight: 25 },
      { v: 4, weight: 20 },
      { v: 6, weight: 15 }
    ]).v;
    return { runsOffBat: batRuns, extras: 1, extraType: 'noball', isWicket: false };
  }
  if (roll.type === 'legbye') {
    return { runsOffBat: 0, extras: Math.random() < 0.3 ? 2 : 1, extraType: 'legbye', isWicket: false };
  }
  if (roll.type === 'bye') {
    return { runsOffBat: 0, extras: 1, extraType: 'bye', isWicket: false };
  }
  if (roll.type === 'wicket') {
    const wType = weightedPick([
      { v: 'caught', weight: 52 },
      { v: 'bowled', weight: 22 },
      { v: 'lbw', weight: 14 },
      { v: 'run out', weight: 7 },
      { v: 'stumped', weight: 5 }
    ]).v;
    const fielder =
      wType === 'caught' || wType === 'run out' || wType === 'stumped'
        ? crease.fielders[Math.floor(Math.random() * crease.fielders.length)]
        : null;
    return {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      isWicket: true,
      wicketType: wType,
      playerOut: crease.striker,
      fielder
    };
  }
  const runs = roll.type === 'dot' ? 0 : Number(roll.type);
  return { runsOffBat: runs, extras: 0, extraType: null, isWicket: false };
}

export function createMatchSimulator({ repo, wsHub, matchId = 'demo', intervalMs = 2500, autostart = true, resetPauseMs = 8000 }) {
  let timer = null;
  let resetTimer = null;
  let running = false;
  let stepping = false;
  let currentIntervalMs = intervalMs;

  function scheduleNext(delayMs = currentIntervalMs) {
    if (!running) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        await step();
      } catch (err) {
        console.error('[Simulator error]', err.message);
      } finally {
        if (running && !resetTimer) scheduleNext(currentIntervalMs);
      }
    }, delayMs);
    timer.unref?.();
  }

  async function emitInningsSummary(inningsNum, match, state) {
    const innStats = state.innings[inningsNum - 1];
    if (!innStats || innStats.totalDeliveries === 0) return null;
    const summaryData = await generateInningsSummary(innStats, match);
    const saved = repo.saveInningsSummary(matchId, inningsNum, summaryData);
    await wsHub.broadcast(matchId, {
      type: 'innings_summary',
      matchId,
      innings: inningsNum,
      summary: saved
    });
    return saved;
  }

  async function resetMatch() {
    clearTimeout(resetTimer);
    resetTimer = null;
    repo.resetMatchData(matchId, { keepPredictions: false });
    wsHub.resetClientSeqs(matchId);
    const match = repo.getMatch(matchId);
    const freshState = computeMatchState(match, []);
    await wsHub.broadcast(matchId, {
      type: 'match_reset',
      matchId,
      scoreboard: freshState.scoreboard,
      message: 'New live match starting now!'
    });
    if (running) scheduleNext(1200);
    return freshState;
  }

  async function step() {
    if (stepping) return null;
    stepping = true;
    try {
      const match = repo.getMatch(matchId);
      if (!match) return null;

      const rawBalls = repo.getAllBalls(matchId);
      const beforeState = computeMatchState(match, rawBalls);

      if (beforeState.status === 'completed') {
        // Loop forever for always-live demo match
        if (matchId === 'demo' && !resetTimer) {
          resetTimer = setTimeout(() => {
            resetMatch().catch((err) => console.error('[Simulator reset error]', err.message));
          }, resetPauseMs);
          resetTimer.unref?.();
        }
        return { completed: true, scoreboard: beforeState.scoreboard };
      }

      beforeState.rawBalls = rawBalls;
      const crease = deriveCreaseState(match, beforeState);
      const outcome = generateDeliveryOutcome(crease);

      const savedBall = repo.appendBall(matchId, {
        innings: crease.innings,
        over: crease.currentOverNum,
        ballInOver: outcome.extraType === 'wide' || outcome.extraType === 'noball'
          ? crease.legalInCurrentOver
          : crease.ballInOver,
        battingTeam: crease.battingTeam,
        bowlingTeam: crease.bowlingTeam,
        batter: crease.striker,
        nonStriker: crease.nonStriker,
        bowler: crease.bowler,
        runsOffBat: outcome.runsOffBat,
        extras: outcome.extras,
        extraType: outcome.extraType,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType || null,
        playerOut: outcome.playerOut || null,
        fielder: outcome.fielder || null
      });

      const updatedBalls = [...rawBalls, savedBall];
      const afterState = computeMatchState(match, updatedBalls);
      const completedInnings1Now = !beforeState.innings[0].isComplete && afterState.innings[0].isComplete;
      const completedMatchNow = beforeState.status !== 'completed' && afterState.status === 'completed';

      if (completedMatchNow) {
        repo.setMatchStatus(matchId, 'completed');
      }

      // 1. IMMEDIATE WS FAN-OUT — NEVER BLOCKED BY AI COMMENTARY (M3 + M6a)!
      await wsHub.broadcast(matchId, {
        type: 'ball',
        matchId,
        seq: savedBall.seq,
        ball: savedBall,
        scoreboard: afterState.scoreboard,
        currentOver: afterState.currentOver,
        openPredictionTarget: afterState.openPredictionTarget,
        serverTs: Date.now()
      });

      // Bonus: Wicket alert event for live push/toast notifications
      if (savedBall.isWicket) {
        await wsHub.broadcast(matchId, {
          type: 'wicket_alert',
          matchId,
          seq: savedBall.seq,
          title: `WICKET! ${savedBall.playerOut || savedBall.batter} out`,
          body: `${savedBall.battingTeam} ${afterState.scoreboard.runs}/${afterState.scoreboard.wickets} (${afterState.scoreboard.overs} ov) · ${savedBall.bowler}`,
          ball: savedBall
        });
      }

      // 2. Score predictions as soon as an over finishes (M4)
      const activeInnAfter = afterState.innings[savedBall.innings - 1];
      const overSummary = activeInnAfter?.overSummaries.find((o) => o.over === savedBall.over);
      if (overSummary?.isComplete) {
        const scored = repo.scoreOverPredictions(
          matchId,
          savedBall.innings,
          savedBall.over,
          overSummary.runs,
          scorePrediction
        );
        if (scored.length > 0) {
          const leaderboard = repo.getLeaderboard(matchId);
          await wsHub.broadcast(matchId, {
            type: 'leaderboard',
            matchId,
            innings: savedBall.innings,
            over: savedBall.over,
            actualRuns: overSummary.runs,
            actualBucket: overSummary.bucket,
            scoredCount: scored.length,
            leaderboard
          });
        }
      }

      // 3. NON-BLOCKING AI commentary (M6a) — runs asynchronously after broadcast
      setImmediate(async () => {
        try {
          const { commentary, source } = await generateBallCommentary(savedBall, afterState.scoreboard);
          repo.updateBallCommentary(matchId, savedBall.seq, commentary, source);
          await wsHub.broadcast(matchId, {
            type: 'commentary',
            matchId,
            seq: savedBall.seq,
            commentary,
            commentarySource: source
          });
        } catch (err) {
          console.error('[Commentary error]', err.message);
        }
      });

      // 4. G2: AI innings summary with 3 highlights when innings ends
      if (completedInnings1Now) {
        setImmediate(() => {
          emitInningsSummary(1, match, afterState).catch((err) =>
            console.error('[Innings 1 summary error]', err.message)
          );
        });
      }
      if (completedMatchNow) {
        setImmediate(() => {
          emitInningsSummary(2, match, afterState).catch((err) =>
            console.error('[Innings 2 summary error]', err.message)
          );
        });
        if (matchId === 'demo' && !resetTimer) {
          resetTimer = setTimeout(() => {
            resetMatch().catch((err) => console.error('[Simulator reset error]', err.message));
          }, resetPauseMs);
          resetTimer.unref?.();
        }
      }

      return { ball: savedBall, scoreboard: afterState.scoreboard, completed: completedMatchNow };
    } finally {
      stepping = false;
    }
  }

  function start(customIntervalMs) {
    if (customIntervalMs && Number(customIntervalMs) >= 250) {
      currentIntervalMs = Number(customIntervalMs);
    }
    if (running) return getStatus();
    running = true;
    scheduleNext(800);
    return getStatus();
  }

  function pause() {
    running = false;
    clearTimeout(timer);
    clearTimeout(resetTimer);
    timer = null;
    resetTimer = null;
    return getStatus();
  }

  function getStatus() {
    return {
      matchId,
      running,
      intervalMs: currentIntervalMs,
      resetPending: Boolean(resetTimer)
    };
  }

  if (autostart) {
    start();
  }

  return { start, pause, step, resetMatch, getStatus };
}
