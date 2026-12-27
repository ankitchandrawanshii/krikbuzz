export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketForRuns(runs) {
  const value = Math.max(0, Number(runs) || 0);
  if (value <= 5) return '0-5';
  if (value <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = bucketForRuns(actualRuns);
  const predIdx = BUCKETS.indexOf(predictedBucket);
  const actualIdx = BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actualIdx === -1) {
    return { actualBucket, points: 0, outcome: 'invalid' };
  }
  const diff = Math.abs(predIdx - actualIdx);
  if (diff === 0) return { actualBucket, points: 10, outcome: 'exact' };
  if (diff === 1) return { actualBucket, points: 3, outcome: 'near' };
  return { actualBucket, points: 0, outcome: 'miss' };
}

export function isLegalBall(ball) {
  if (!ball) return false;
  const extra = (ball.extraType || ball.extra_type || '').toLowerCase();
  return extra !== 'wide' && extra !== 'noball' && extra !== 'no-ball' && extra !== 'wd' && extra !== 'nb';
}

export function formatOvers(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  const completed = Math.floor(safe / 6);
  const rem = safe % 6;
  return `${completed}.${rem}`;
}

export function computeRunRate(runs, legalBalls) {
  const safeBalls = Math.max(0, Number(legalBalls) || 0);
  if (safeBalls === 0) return 0;
  return Number(((runs / safeBalls) * 6).toFixed(2));
}

export function normalizeBall(row) {
  if (!row) return null;
  const extraType = row.extra_type ?? row.extraType ?? null;
  const runsOffBat = Number(row.runs_off_bat ?? row.runsOffBat ?? 0);
  const extras = Number(row.extras ?? 0);
  const totalRuns = Number(row.total_runs ?? row.totalRuns ?? runsOffBat + extras);
  const isWicket = Boolean(row.is_wicket ?? row.isWicket);
  const legal = row.is_legal !== undefined ? Boolean(row.is_legal) : isLegalBall({ extraType });

  return {
    id: row.id,
    matchId: row.match_id ?? row.matchId,
    seq: Number(row.seq),
    innings: Number(row.innings),
    over: Number(row.over_num ?? row.over),
    ballInOver: Number(row.ball_in_over ?? row.ballInOver),
    label: row.label || formatBallLabel(row.over_num ?? row.over, row.ball_in_over ?? row.ballInOver, extraType),
    battingTeam: row.batting_team ?? row.battingTeam,
    bowlingTeam: row.bowling_team ?? row.bowlingTeam,
    batter: row.batter,
    nonStriker: row.non_striker ?? row.nonStriker,
    bowler: row.bowler,
    runsOffBat,
    extras,
    totalRuns,
    extraType,
    isLegal: legal,
    isWicket,
    wicketType: row.wicket_type ?? row.wicketType ?? null,
    playerOut: row.player_out ?? row.playerOut ?? null,
    fielder: row.fielder ?? null,
    display: getBallChip(runsOffBat, extras, extraType, isWicket),
    commentary: row.commentary ?? null,
    commentarySource: row.commentary_source ?? row.commentarySource ?? null,
    createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString()
  };
}

export function formatBallLabel(over, ballInOver, extraType) {
  const overIdx = Math.max(0, Number(over) - 1);
  const suffix = extraType === 'wide' ? 'wd' : extraType === 'noball' ? 'nb' : '';
  return `${overIdx}.${ballInOver}${suffix}`;
}

export function getBallChip(runsOffBat, extras, extraType, isWicket) {
  if (isWicket) return 'W';
  if (extraType === 'wide') return extras > 1 ? `${extras}wd` : 'wd';
  if (extraType === 'noball') return runsOffBat > 0 ? `${runsOffBat + extras}nb` : 'nb';
  if (extraType === 'bye') return `${extras}b`;
  if (extraType === 'legbye') return `${extras}lb`;
  return String(runsOffBat);
}

function emptyInningsStats(inningsNum, battingTeam, bowlingTeam, totalOvers) {
  return {
    innings: inningsNum,
    battingTeam,
    bowlingTeam,
    totalOvers,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    totalDeliveries: 0,
    overs: '0.0',
    runRate: 0,
    fours: 0,
    sixes: 0,
    dotBalls: 0,
    extras: { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batters: [],
    bowlers: [],
    fallOfWickets: [],
    overSummaries: [],
    isComplete: false,
    _batterMap: new Map(),
    _bowlerMap: new Map(),
    _overMap: new Map(),
    _order: 0
  };
}

function getOrCreateBatter(inn, name) {
  if (!inn._batterMap.has(name)) {
    inn._order += 1;
    inn._batterMap.set(name, {
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      isOut: false,
      dismissal: 'not out',
      battingOrder: inn._order
    });
  }
  return inn._batterMap.get(name);
}

function getOrCreateBowler(inn, name) {
  if (!inn._bowlerMap.has(name)) {
    inn._bowlerMap.set(name, {
      name,
      legalBalls: 0,
      overs: '0.0',
      runs: 0,
      wickets: 0,
      dots: 0,
      wides: 0,
      noBalls: 0,
      economy: 0
    });
  }
  return inn._bowlerMap.get(name);
}

function finalizeInnings(inn) {
  inn.overs = formatOvers(inn.legalBalls);
  inn.runRate = computeRunRate(inn.runs, inn.legalBalls);
  inn.batters = [...inn._batterMap.values()]
    .map((b) => ({
      ...b,
      strikeRate: b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => a.battingOrder - b.battingOrder);

  inn.bowlers = [...inn._bowlerMap.values()].map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runs / bw.legalBalls) * 6).toFixed(2)) : 0
  }));

  inn.overSummaries = [...inn._overMap.values()]
    .sort((a, b) => a.over - b.over)
    .map((ov) => ({
      ...ov,
      bucket: bucketForRuns(ov.runs),
      isComplete: ov.legalBalls >= 6 || ov.closedByInningsEnd
    }));

  delete inn._batterMap;
  delete inn._bowlerMap;
  delete inn._overMap;
  delete inn._order;
  return inn;
}

export function computeMatchState(match, rawBalls = []) {
  const totalOvers = Number(match.total_overs ?? match.totalOvers ?? 5);
  const maxWickets = Number(match.max_wickets ?? match.maxWickets ?? 10);
  const teamA = match.team_a ?? match.teamA ?? 'IND';
  const teamB = match.team_b ?? match.teamB ?? 'AUS';
  const teamAName = match.team_a_name ?? match.teamAName ?? teamA;
  const teamBName = match.team_b_name ?? match.teamBName ?? teamB;
  const balls = rawBalls.map(normalizeBall).sort((a, b) => a.seq - b.seq);

  const inn1 = emptyInningsStats(1, teamAName, teamBName, totalOvers);
  const inn2 = emptyInningsStats(2, teamBName, teamAName, totalOvers);
  const inningsMap = { 1: inn1, 2: inn2 };

  let lastBall = null;
  for (const ball of balls) {
    const inn = inningsMap[ball.innings];
    if (!inn) continue;
    lastBall = ball;
    inn.runs += ball.totalRuns;
    inn.totalDeliveries += 1;
    if (ball.isLegal) inn.legalBalls += 1;
    if (ball.runsOffBat === 4) inn.fours += 1;
    if (ball.runsOffBat === 6) inn.sixes += 1;
    if (ball.totalRuns === 0 && ball.isLegal && !ball.isWicket) inn.dotBalls += 1;

    if (ball.extras > 0) {
      inn.extras.total += ball.extras;
      if (ball.extraType === 'wide') inn.extras.wides += ball.extras;
      else if (ball.extraType === 'noball') inn.extras.noBalls += ball.extras;
      else if (ball.extraType === 'bye') inn.extras.byes += ball.extras;
      else if (ball.extraType === 'legbye') inn.extras.legByes += ball.extras;
    }

    const batter = getOrCreateBatter(inn, ball.batter);
    getOrCreateBatter(inn, ball.nonStriker);
    batter.runs += ball.runsOffBat;
    if (ball.extraType !== 'wide') {
      batter.balls += 1;
    }
    if (ball.runsOffBat === 4) batter.fours += 1;
    if (ball.runsOffBat === 6) batter.sixes += 1;

    const bowler = getOrCreateBowler(inn, ball.bowler);
    if (ball.isLegal) bowler.legalBalls += 1;
    if (ball.extraType === 'wide') {
      bowler.wides += ball.extras;
      bowler.runs += ball.totalRuns;
    } else if (ball.extraType === 'noball') {
      bowler.noBalls += ball.extras;
      bowler.runs += ball.totalRuns;
    } else if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
      // Byes and leg-byes do not count against bowler runs
    } else {
      bowler.runs += ball.runsOffBat;
    }
    if (ball.totalRuns === 0 && ball.isLegal) bowler.dots += 1;

    if (!inn._overMap.has(ball.over)) {
      inn._overMap.set(ball.over, {
        over: ball.over,
        innings: ball.innings,
        bowler: ball.bowler,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: [],
        closedByInningsEnd: false
      });
    }
    const ov = inn._overMap.get(ball.over);
    ov.runs += ball.totalRuns;
    if (ball.isLegal) ov.legalBalls += 1;
    if (ball.isWicket) ov.wickets += 1;
    ov.balls.push(ball.display);

    if (ball.isWicket) {
      inn.wickets += 1;
      const outName = ball.playerOut || ball.batter;
      const outBatter = getOrCreateBatter(inn, outName);
      outBatter.isOut = true;
      outBatter.dismissal = formatDismissal(ball.wicketType, ball.bowler, ball.fielder);
      if (ball.wicketType !== 'run out') {
        bowler.wickets += 1;
      }
      inn.fallOfWickets.push({
        wicket: inn.wickets,
        score: `${inn.runs}/${inn.wickets}`,
        over: formatOvers(inn.legalBalls),
        batter: outName,
        bowler: ball.bowler,
        seq: ball.seq
      });
    }
  }

  const target = inn1.runs + 1;
  const inn1Complete =
    inn1.legalBalls >= totalOvers * 6 ||
    inn1.wickets >= maxWickets ||
    inn2.totalDeliveries > 0;
  inn1.isComplete = inn1Complete;
  if (inn1Complete) {
    const lastOv1 = inn1._overMap.get(Math.max(0, ...inn1._overMap.keys()));
    if (lastOv1 && lastOv1.legalBalls < 6) lastOv1.closedByInningsEnd = true;
  }

  const inn2Complete =
    inn1Complete &&
    (inn2.runs >= target || inn2.legalBalls >= totalOvers * 6 || inn2.wickets >= maxWickets);
  inn2.isComplete = inn2Complete;
  if (inn2Complete) {
    const lastOv2 = inn2._overMap.get(Math.max(0, ...inn2._overMap.keys()));
    if (lastOv2 && lastOv2.legalBalls < 6) lastOv2.closedByInningsEnd = true;
  }

  finalizeInnings(inn1);
  finalizeInnings(inn2);

  const currentInningsNum = inn1Complete ? 2 : 1;
  const active = currentInningsNum === 1 ? inn1 : inn2;
  const isCompleted = inn2Complete || match.status === 'completed';

  let resultText = '';
  let winner = null;
  if (inn2Complete) {
    if (inn2.runs >= target) {
      const wicketsLeft = Math.max(0, maxWickets - inn2.wickets);
      const ballsLeft = Math.max(0, totalOvers * 6 - inn2.legalBalls);
      winner = inn2.battingTeam;
      resultText = `${inn2.battingTeam} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'} (${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} left)`;
    } else if (inn1.runs > inn2.runs) {
      const runMargin = inn1.runs - inn2.runs;
      winner = inn1.battingTeam;
      resultText = `${inn1.battingTeam} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`;
    } else {
      winner = 'Tie';
      resultText = 'Match tied!';
    }
  } else if (currentInningsNum === 2) {
    const needRuns = Math.max(0, target - inn2.runs);
    const ballsLeft = Math.max(0, totalOvers * 6 - inn2.legalBalls);
    const reqRR = ballsLeft > 0 ? Number(((needRuns / ballsLeft) * 6).toFixed(2)) : 0;
    resultText = `${inn2.battingTeam} need ${needRuns} run${needRuns === 1 ? '' : 's'} from ${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} (RRR ${reqRR.toFixed(2)})`;
  } else {
    resultText = `${inn1.battingTeam} batting first · ${totalOvers}-over match`;
  }

  // Next over available for predictions
  const startedOversInActive = active.overSummaries.map((o) => o.over);
  const maxStartedOver = startedOversInActive.length > 0 ? Math.max(...startedOversInActive) : 0;
  const lastOvSummary = active.overSummaries.find((o) => o.over === maxStartedOver);
  let openPredictionTarget = null;
  if (!isCompleted) {
    let candidateOver = maxStartedOver === 0 ? 1 : maxStartedOver + 1;
    if (lastOvSummary && lastOvSummary.legalBalls < 6 && !lastOvSummary.isComplete) {
      candidateOver = maxStartedOver + 1;
    }
    if (candidateOver <= totalOvers) {
      openPredictionTarget = { innings: currentInningsNum, over: candidateOver };
    } else if (currentInningsNum === 1) {
      openPredictionTarget = { innings: 2, over: 1 };
    }
  }

  // Current over balls
  const activeOverNum =
    lastBall && lastBall.innings === currentInningsNum ? lastBall.over : 1;
  const currentOverBalls = balls
    .filter((b) => b.innings === currentInningsNum && b.over === activeOverNum)
    .map((b) => ({
      seq: b.seq,
      display: b.display,
      totalRuns: b.totalRuns,
      isWicket: b.isWicket,
      isLegal: b.isLegal,
      extraType: b.extraType
    }));

  // Aggregate match-wide top batter & bowler
  const allBatters = [...inn1.batters, ...inn2.batters];
  const topScorer = allBatters.length
    ? [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
    : null;
  const allBowlers = [...inn1.bowlers, ...inn2.bowlers];
  const topWicketTaker = allBowlers.length
    ? [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]
    : null;

  // Need/RRR
  const needRuns = currentInningsNum === 2 && !isCompleted ? Math.max(0, target - inn2.runs) : null;
  const ballsRemaining = Math.max(0, totalOvers * 6 - active.legalBalls);
  const requiredRunRate =
    currentInningsNum === 2 && !isCompleted && ballsRemaining > 0
      ? Number(((needRuns / ballsRemaining) * 6).toFixed(2))
      : null;

  return {
    id: match.id,
    title: match.title,
    format: match.format || `T${totalOvers}`,
    venue: match.venue || 'Wankhede Stadium, Mumbai',
    status: isCompleted ? 'completed' : match.status || 'live',
    totalOvers,
    maxWickets,
    teamA: { code: teamA, name: teamAName },
    teamB: { code: teamB, name: teamBName },
    currentInnings: currentInningsNum,
    lastSeq: lastBall ? lastBall.seq : 0,
    ballCount: balls.length,
    target: inn1Complete ? target : null,
    winner,
    resultText,
    scoreboard: {
      innings: currentInningsNum,
      battingTeam: active.battingTeam,
      bowlingTeam: active.bowlingTeam,
      runs: active.runs,
      wickets: active.wickets,
      legalBalls: active.legalBalls,
      overs: active.overs,
      totalOvers,
      runRate: active.runRate,
      target: inn1Complete ? target : null,
      needRuns,
      ballsRemaining,
      requiredRunRate,
      extras: active.extras.total,
      statusText: resultText,
      isCompleted
    },
    currentOver: {
      innings: currentInningsNum,
      over: activeOverNum,
      balls: currentOverBalls
    },
    openPredictionTarget,
    topScorer: topScorer
      ? {
          ...topScorer,
          team: inn1.batters.some((b) => b.name === topScorer.name && b.runs === topScorer.runs)
            ? inn1.battingTeam
            : inn2.battingTeam
        }
      : null,
    topWicketTaker: topWicketTaker
      ? {
          ...topWicketTaker,
          team: inn1.bowlers.some(
            (b) => b.name === topWicketTaker.name && b.wickets === topWicketTaker.wickets
          )
            ? inn1.bowlingTeam
            : inn2.bowlingTeam
        }
      : null,
    innings: [inn1, inn2],
    lastBall,
    recentBalls: balls.slice(-20).reverse()
  };
}

export function formatDismissal(wicketType, bowler, fielder) {
  const type = (wicketType || 'out').toLowerCase();
  if (type === 'caught') return fielder ? `c ${fielder} b ${bowler}` : `c & b ${bowler}`;
  if (type === 'bowled') return `b ${bowler}`;
  if (type === 'lbw') return `lbw b ${bowler}`;
  if (type === 'stumped') return fielder ? `st ${fielder} b ${bowler}` : `st b ${bowler}`;
  if (type === 'run out') return fielder ? `run out (${fielder})` : 'run out';
  return `${type} b ${bowler}`;
}

export function isOverLocked(state, innings, over) {
  if (!state) return true;
  if (state.status === 'completed') return true;
  if (innings < state.currentInnings) return true;
  if (innings > state.currentInnings) return false;
  const inn = state.innings[innings - 1];
  if (!inn) return true;
  if (inn.isComplete) return true;
  // Locked as soon as ANY delivery of that over exists in DB
  return inn.overSummaries.some((ov) => ov.over === over && ov.balls.length > 0);
}
