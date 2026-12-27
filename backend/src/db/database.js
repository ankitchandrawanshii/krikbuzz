import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/env.js';
import { hashPassword } from '../middleware/auth.js';
import { normalizeBall, formatBallLabel, isLegalBall } from '../services/cricket.service.js';

export function createDatabase(dbPath = config.databasePath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'T5',
      venue TEXT NOT NULL DEFAULT 'Wankhede Stadium, Mumbai',
      team_a TEXT NOT NULL,
      team_a_name TEXT NOT NULL,
      team_b TEXT NOT NULL,
      team_b_name TEXT NOT NULL,
      total_overs INTEGER NOT NULL DEFAULT 5,
      max_wickets INTEGER NOT NULL DEFAULT 10,
      status TEXT NOT NULL DEFAULT 'live',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      label TEXT NOT NULL,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_off_bat INTEGER NOT NULL DEFAULT 0,
      extras INTEGER NOT NULL DEFAULT 0,
      total_runs INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_legal INTEGER NOT NULL DEFAULT 1,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      player_out TEXT,
      fielder TEXT,
      commentary TEXT,
      commentary_source TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      UNIQUE(match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      actual_bucket TEXT,
      points INTEGER,
      outcome TEXT,
      created_at TEXT NOT NULL,
      scored_at TEXT,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(match_id, user_id, innings, over_num)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match_over ON predictions(match_id, innings, over_num);
    CREATE INDEX IF NOT EXISTS idx_predictions_match_user ON predictions(match_id, user_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL DEFAULT 'fan',
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_time ON chat_messages(match_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      headline TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      provider TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      UNIQUE(match_id, innings)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      match_id TEXT,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT,
      auth TEXT,
      created_at TEXT NOT NULL
    );
  `);

  const now = () => new Date().toISOString();

  // Prepared statements
  const stmtFindUserByEmail = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)');
  const stmtFindUserById = db.prepare('SELECT * FROM users WHERE id = ?');
  const stmtInsertUser = db.prepare(`
    INSERT INTO users (id, email, name, password_hash, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const stmtListMatches = db.prepare('SELECT * FROM matches ORDER BY CASE WHEN id = \'demo\' THEN 0 ELSE 1 END, created_at DESC');
  const stmtGetMatch = db.prepare('SELECT * FROM matches WHERE id = ?');
  const stmtInsertMatch = db.prepare(`
    INSERT OR IGNORE INTO matches
    (id, title, format, venue, team_a, team_a_name, team_b, team_b_name, total_overs, max_wickets, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtUpdateMatchStatus = db.prepare('UPDATE matches SET status = ?, updated_at = ? WHERE id = ?');

  const stmtMaxSeq = db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?');
  const stmtGetBallsSince = db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC');
  const stmtGetAllBalls = db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC');
  const stmtUpdateCommentary = db.prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?');
  const stmtDeleteBalls = db.prepare('DELETE FROM balls WHERE match_id = ?');
  const stmtInsertBall = db.prepare(`
    INSERT INTO balls (
      id, match_id, seq, innings, over_num, ball_in_over, label,
      batting_team, bowling_team, batter, non_striker, bowler,
      runs_off_bat, extras, total_runs, extra_type, is_legal,
      is_wicket, wicket_type, player_out, fielder,
      commentary, commentary_source, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const stmtInsertPrediction = db.prepare(`
    INSERT INTO predictions (id, match_id, user_id, innings, over_num, bucket, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtGetUserPredictions = db.prepare(`
    SELECT * FROM predictions WHERE match_id = ? AND user_id = ? ORDER BY innings DESC, over_num DESC
  `);
  const stmtGetUnscoredForOver = db.prepare(`
    SELECT * FROM predictions WHERE match_id = ? AND innings = ? AND over_num = ? AND scored_at IS NULL
  `);
  const stmtScorePrediction = db.prepare(`
    UPDATE predictions
    SET actual_runs = ?, actual_bucket = ?, points = ?, outcome = ?, scored_at = ?
    WHERE id = ?
  `);
  const stmtClearMatchPredictions = db.prepare('DELETE FROM predictions WHERE match_id = ?');
  const stmtLeaderboard = db.prepare(`
    SELECT
      u.id AS user_id,
      u.name AS name,
      COALESCE(SUM(p.points), 0) AS points,
      COUNT(p.id) AS predictions,
      SUM(CASE WHEN p.outcome = 'exact' THEN 1 ELSE 0 END) AS exact_hits,
      SUM(CASE WHEN p.outcome = 'near' THEN 1 ELSE 0 END) AS near_hits,
      SUM(CASE WHEN p.scored_at IS NOT NULL THEN 1 ELSE 0 END) AS scored_count
    FROM predictions p
    JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ?
    GROUP BY u.id, u.name
    ORDER BY points DESC, exact_hits DESC, near_hits DESC, u.name ASC
    LIMIT ?
  `);

  const stmtInsertChat = db.prepare(`
    INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtGetRecentChat = db.prepare(`
    SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
  `);

  const stmtUpsertSummary = db.prepare(`
    INSERT INTO innings_summaries (id, match_id, innings, headline, highlights_json, provider, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(match_id, innings) DO UPDATE SET
      headline = excluded.headline,
      highlights_json = excluded.highlights_json,
      provider = excluded.provider,
      created_at = excluded.created_at
  `);
  const stmtGetSummaries = db.prepare('SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY innings ASC');
  const stmtClearSummaries = db.prepare('DELETE FROM innings_summaries WHERE match_id = ?');

  const stmtUpsertPushSub = db.prepare(`
    INSERT INTO push_subscriptions (id, match_id, endpoint, p256dh, auth, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      match_id = excluded.match_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth
  `);

  const repo = {
    raw: db,

    close() {
      db.close();
    },

    findUserByEmail(email) {
      return stmtFindUserByEmail.get(String(email).trim().toLowerCase()) || null;
    },

    findUserById(id) {
      return stmtFindUserById.get(id) || null;
    },

    createUser({ email, name, password, role = 'fan' }) {
      const id = `u_${crypto.randomUUID().slice(0, 12)}`;
      const cleanEmail = String(email).trim().toLowerCase();
      const cleanName = String(name).trim();
      const passwordHash = hashPassword(password);
      const safeRole = role === 'admin' ? 'admin' : 'fan';
      stmtInsertUser.run(id, cleanEmail, cleanName, passwordHash, safeRole, now());
      return { id, email: cleanEmail, name: cleanName, role: safeRole };
    },

    listMatches() {
      return stmtListMatches.all();
    },

    getMatch(matchId) {
      return stmtGetMatch.get(matchId) || null;
    },

    setMatchStatus(matchId, status) {
      stmtUpdateMatchStatus.run(status, now(), matchId);
    },

    getMaxSeq(matchId) {
      const row = stmtMaxSeq.get(matchId);
      return Number(row?.max_seq || 0);
    },

    getBallsSince(matchId, since = 0) {
      const cleanSince = Number.isFinite(Number(since)) ? Math.max(0, Math.floor(Number(since))) : 0;
      return stmtGetBallsSince.all(matchId, cleanSince).map(normalizeBall);
    },

    getAllBalls(matchId) {
      return stmtGetAllBalls.all(matchId).map(normalizeBall);
    },

    appendBall(matchId, payload) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        const seqRow = stmtMaxSeq.get(matchId);
        const seq = Number(seqRow?.max_seq || 0) + 1;
        const id = `b_${matchId}_${seq}_${crypto.randomBytes(3).toString('hex')}`;
        const extraType = payload.extraType || null;
        const runsOffBat = Number(payload.runsOffBat || 0);
        const extras = Number(payload.extras || 0);
        const totalRuns = Number(payload.totalRuns ?? runsOffBat + extras);
        const legal = isLegalBall({ extraType }) ? 1 : 0;
        const over = Number(payload.over);
        const ballInOver = Number(payload.ballInOver);
        const label = payload.label || formatBallLabel(over, ballInOver, extraType);
        const createdAt = payload.createdAt || now();

        stmtInsertBall.run(
          id,
          matchId,
          seq,
          Number(payload.innings),
          over,
          ballInOver,
          label,
          payload.battingTeam,
          payload.bowlingTeam,
          payload.batter,
          payload.nonStriker,
          payload.bowler,
          runsOffBat,
          extras,
          totalRuns,
          extraType,
          legal,
          payload.isWicket ? 1 : 0,
          payload.wicketType || null,
          payload.playerOut || null,
          payload.fielder || null,
          payload.commentary || null,
          payload.commentarySource || null,
          createdAt
        );
        db.exec('COMMIT;');
        return normalizeBall({
          id,
          match_id: matchId,
          seq,
          innings: payload.innings,
          over_num: over,
          ball_in_over: ballInOver,
          label,
          batting_team: payload.battingTeam,
          bowling_team: payload.bowlingTeam,
          batter: payload.batter,
          non_striker: payload.nonStriker,
          bowler: payload.bowler,
          runs_off_bat: runsOffBat,
          extras,
          total_runs: totalRuns,
          extra_type: extraType,
          is_legal: legal,
          is_wicket: payload.isWicket ? 1 : 0,
          wicket_type: payload.wicketType || null,
          player_out: payload.playerOut || null,
          fielder: payload.fielder || null,
          commentary: payload.commentary || null,
          commentary_source: payload.commentarySource || null,
          created_at: createdAt
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    },

    updateBallCommentary(matchId, seq, commentary, source) {
      stmtUpdateCommentary.run(commentary, source, matchId, seq);
    },

    resetMatchData(matchId, { keepPredictions = false } = {}) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        stmtDeleteBalls.run(matchId);
        stmtClearSummaries.run(matchId);
        if (!keepPredictions) {
          stmtClearMatchPredictions.run(matchId);
        }
        stmtUpdateMatchStatus.run('live', now(), matchId);
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    },

    createPrediction({ matchId, userId, innings, over, bucket }) {
      const id = `p_${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = now();
      stmtInsertPrediction.run(id, matchId, userId, innings, over, bucket, createdAt);
      return { id, matchId, userId, innings, over, bucket, actualRuns: null, actualBucket: null, points: null, outcome: null, createdAt, scoredAt: null };
    },

    getUserPredictions(matchId, userId) {
      return stmtGetUserPredictions.all(matchId, userId).map((r) => ({
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        innings: r.innings,
        over: r.over_num,
        bucket: r.bucket,
        actualRuns: r.actual_runs,
        actualBucket: r.actual_bucket,
        points: r.points,
        outcome: r.outcome,
        createdAt: r.created_at,
        scoredAt: r.scored_at
      }));
    },

    scoreOverPredictions(matchId, innings, over, actualRuns, scoreFn) {
      const pending = stmtGetUnscoredForOver.all(matchId, innings, over);
      if (pending.length === 0) return [];
      const scoredAt = now();
      const results = [];
      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const p of pending) {
          const { actualBucket, points, outcome } = scoreFn(p.bucket, actualRuns);
          stmtScorePrediction.run(actualRuns, actualBucket, points, outcome, scoredAt, p.id);
          results.push({
            id: p.id,
            userId: p.user_id,
            innings,
            over,
            bucket: p.bucket,
            actualRuns,
            actualBucket,
            points,
            outcome
          });
        }
        db.exec('COMMIT;');
        return results;
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    },

    getLeaderboard(matchId, limit = 50) {
      const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
      return stmtLeaderboard.all(matchId, safeLimit).map((r, idx) => ({
        rank: idx + 1,
        userId: r.user_id,
        name: r.name,
        points: Number(r.points || 0),
        predictions: Number(r.predictions || 0),
        scoredCount: Number(r.scored_count || 0),
        exactHits: Number(r.exact_hits || 0),
        nearHits: Number(r.near_hits || 0)
      }));
    },

    addChatMessage({ matchId, userId, userName, userRole, text }) {
      const id = `c_${crypto.randomUUID().slice(0, 12)}`;
      const createdAt = now();
      stmtInsertChat.run(id, matchId, userId, userName, userRole, text, createdAt);
      return { id, matchId, userId, userName, userRole, text, createdAt };
    },

    getRecentChat(matchId, limit = 50) {
      const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
      return stmtGetRecentChat
        .all(matchId, safeLimit)
        .map((r) => ({
          id: r.id,
          matchId: r.match_id,
          userId: r.user_id,
          userName: r.user_name,
          userRole: r.user_role,
          text: r.text,
          createdAt: r.created_at
        }))
        .reverse();
    },

    saveInningsSummary(matchId, innings, { headline, highlights, provider }) {
      const id = `s_${matchId}_${innings}`;
      const createdAt = now();
      stmtUpsertSummary.run(id, matchId, innings, headline, JSON.stringify(highlights), provider, createdAt);
      return { id, matchId, innings, headline, highlights, provider, createdAt };
    },

    getInningsSummaries(matchId) {
      return stmtGetSummaries.all(matchId).map((r) => ({
        id: r.id,
        matchId: r.match_id,
        innings: r.innings,
        headline: r.headline,
        highlights: JSON.parse(r.highlights_json || '[]'),
        provider: r.provider,
        createdAt: r.created_at
      }));
    },

    savePushSubscription({ matchId, endpoint, keys }) {
      const id = `ps_${crypto.randomUUID().slice(0, 10)}`;
      stmtUpsertPushSub.run(id, matchId || 'demo', endpoint, keys?.p256dh || null, keys?.auth || null, now());
      return { id, endpoint };
    }
  };

  seedDatabase(repo, stmtInsertMatch, now());
  return repo;
}

function seedDatabase(repo, stmtInsertMatch, timestamp) {
  // Always seed the required admin account
  if (!repo.findUserByEmail(config.admin.email)) {
    repo.createUser({
      email: config.admin.email,
      name: config.admin.name,
      password: config.admin.password,
      role: 'admin'
    });
  }

  // Seed demo fan account for quick testing & leaderboard richness
  if (!repo.findUserByEmail('rohan@krikbuzz.live')) {
    repo.createUser({
      email: 'rohan@krikbuzz.live',
      name: 'Rohan Sharma',
      password: 'Password123',
      role: 'fan'
    });
  }

  // Seed always-live demo match (id MUST be "demo")
  stmtInsertMatch.run(
    'demo',
    'India vs Australia · Live T5 Blast',
    `T${config.demoSim.totalOvers}`,
    'Wankhede Stadium, Mumbai',
    'IND',
    'India',
    'AUS',
    'Australia',
    config.demoSim.totalOvers,
    10,
    'live',
    timestamp,
    timestamp
  );

  // Seed a classic archived match so GET /api/matches shows a real match hub
  const classicExists = repo.getMatch('ind-eng-classic');
  if (!classicExists) {
    stmtInsertMatch.run(
      'ind-eng-classic',
      'India vs England · Super Over Classic',
      'T2',
      'Eden Gardens, Kolkata',
      'IND',
      'India',
      'ENG',
      'England',
      2,
      10,
      'completed',
      timestamp,
      timestamp
    );

    const classicDeliveries = [
      { innings: 1, over: 1, ballInOver: 1, battingTeam: 'India', bowlingTeam: 'England', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Jofra Archer', runsOffBat: 4, commentary: 'Crisp cover drive off Archer to open the account for four.' },
      { innings: 1, over: 1, ballInOver: 2, battingTeam: 'India', bowlingTeam: 'England', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Jofra Archer', runsOffBat: 0, commentary: 'Hard length from Archer, defended firmly back down the pitch.' },
      { innings: 1, over: 1, ballInOver: 3, battingTeam: 'India', bowlingTeam: 'England', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Jofra Archer', runsOffBat: 6, commentary: 'Short ball pulled into the second tier at Eden Gardens!' },
      { innings: 1, over: 1, ballInOver: 4, battingTeam: 'India', bowlingTeam: 'England', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Jofra Archer', runsOffBat: 1, commentary: 'Tapped into mid-wicket for a sharp single.' },
      { innings: 1, over: 1, ballInOver: 5, battingTeam: 'India', bowlingTeam: 'England', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Jofra Archer', runsOffBat: 4, commentary: 'Classic Kohli flick off the pads racing to the square-leg rope.' },
      { innings: 1, over: 1, ballInOver: 6, battingTeam: 'India', bowlingTeam: 'England', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Jofra Archer', runsOffBat: 2, commentary: 'Punched through extra cover, hustled back for two.' },
      { innings: 1, over: 2, ballInOver: 1, battingTeam: 'India', bowlingTeam: 'England', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Mark Wood', runsOffBat: 0, isWicket: true, wicketType: 'caught', playerOut: 'Rohit Sharma', fielder: 'Jos Buttler', commentary: 'OUT! Extra bounce from Wood takes the edge and Buttler dives to hold it.' },
      { innings: 1, over: 2, ballInOver: 2, battingTeam: 'India', bowlingTeam: 'England', batter: 'Suryakumar Yadav', nonStriker: 'Virat Kohli', bowler: 'Mark Wood', runsOffBat: 6, commentary: 'Scooped over fine leg first ball — pure SKY audacity for six!' },
      { innings: 1, over: 2, ballInOver: 3, battingTeam: 'India', bowlingTeam: 'England', batter: 'Suryakumar Yadav', nonStriker: 'Virat Kohli', bowler: 'Mark Wood', runsOffBat: 0, extras: 1, extraType: 'wide', commentary: 'Way down leg, called wide by the umpire.' },
      { innings: 1, over: 2, ballInOver: 3, battingTeam: 'India', bowlingTeam: 'England', batter: 'Suryakumar Yadav', nonStriker: 'Virat Kohli', bowler: 'Mark Wood', runsOffBat: 2, commentary: 'Driven through long-on for a quick brace.' },
      { innings: 1, over: 2, ballInOver: 4, battingTeam: 'India', bowlingTeam: 'England', batter: 'Suryakumar Yadav', nonStriker: 'Virat Kohli', bowler: 'Mark Wood', runsOffBat: 4, commentary: 'Late cut behind point finds the boundary with ease.' },
      { innings: 1, over: 2, ballInOver: 5, battingTeam: 'India', bowlingTeam: 'England', batter: 'Suryakumar Yadav', nonStriker: 'Virat Kohli', bowler: 'Mark Wood', runsOffBat: 1, commentary: 'Angled down to third man for a single.' },
      { innings: 1, over: 2, ballInOver: 6, battingTeam: 'India', bowlingTeam: 'England', batter: 'Virat Kohli', nonStriker: 'Suryakumar Yadav', bowler: 'Mark Wood', runsOffBat: 4, commentary: 'Full toss dispatched straight back past the bowler to finish on 35.' },
      { innings: 2, over: 1, ballInOver: 1, battingTeam: 'England', bowlingTeam: 'India', batter: 'Jos Buttler', nonStriker: 'Phil Salt', bowler: 'Jasprit Bumrah', runsOffBat: 0, commentary: 'Searing yorker on off stump, dug out safely.' },
      { innings: 2, over: 1, ballInOver: 2, battingTeam: 'England', bowlingTeam: 'India', batter: 'Jos Buttler', nonStriker: 'Phil Salt', bowler: 'Jasprit Bumrah', runsOffBat: 4, commentary: 'Ramp shot over the keeper beats fine leg for four.' },
      { innings: 2, over: 1, ballInOver: 3, battingTeam: 'England', bowlingTeam: 'India', batter: 'Jos Buttler', nonStriker: 'Phil Salt', bowler: 'Jasprit Bumrah', runsOffBat: 1, commentary: 'Pushed to mid-off, brisk single taken.' },
      { innings: 2, over: 1, ballInOver: 4, battingTeam: 'England', bowlingTeam: 'India', batter: 'Phil Salt', nonStriker: 'Jos Buttler', bowler: 'Jasprit Bumrah', runsOffBat: 6, commentary: 'Salt launches a length ball over long-on for a huge maximum!' },
      { innings: 2, over: 1, ballInOver: 5, battingTeam: 'England', bowlingTeam: 'India', batter: 'Phil Salt', nonStriker: 'Jos Buttler', bowler: 'Jasprit Bumrah', runsOffBat: 0, isWicket: true, wicketType: 'bowled', playerOut: 'Phil Salt', commentary: 'TIMBER! Bumrah nails the toe-crushing yorker and shatters middle stump.' },
      { innings: 2, over: 1, ballInOver: 6, battingTeam: 'England', bowlingTeam: 'India', batter: 'Harry Brook', nonStriker: 'Jos Buttler', bowler: 'Jasprit Bumrah', runsOffBat: 2, commentary: 'Guided into the gap at deep backward point for two.' },
      { innings: 2, over: 2, ballInOver: 1, battingTeam: 'England', bowlingTeam: 'India', batter: 'Jos Buttler', nonStriker: 'Harry Brook', bowler: 'Arshdeep Singh', runsOffBat: 4, commentary: 'Full outside off, smeared through covers for four.' },
      { innings: 2, over: 2, ballInOver: 2, battingTeam: 'England', bowlingTeam: 'India', batter: 'Jos Buttler', nonStriker: 'Harry Brook', bowler: 'Arshdeep Singh', runsOffBat: 6, commentary: 'Buttler clears square leg — equation tightening rapidly!' },
      { innings: 2, over: 2, ballInOver: 3, battingTeam: 'England', bowlingTeam: 'India', batter: 'Jos Buttler', nonStriker: 'Harry Brook', bowler: 'Arshdeep Singh', runsOffBat: 0, isWicket: true, wicketType: 'caught', playerOut: 'Jos Buttler', fielder: 'Virat Kohli', commentary: 'BIG WICKET! Kohli pouches it cleanly at long-on to dismiss Buttler!' },
      { innings: 2, over: 2, ballInOver: 4, battingTeam: 'England', bowlingTeam: 'India', batter: 'Liam Livingstone', nonStriker: 'Harry Brook', bowler: 'Arshdeep Singh', runsOffBat: 2, commentary: 'Drilled to deep extra cover for a couple.' },
      { innings: 2, over: 2, ballInOver: 5, battingTeam: 'England', bowlingTeam: 'India', batter: 'Liam Livingstone', nonStriker: 'Harry Brook', bowler: 'Arshdeep Singh', runsOffBat: 1, commentary: 'Yorker squeezed out to mid-wicket for one.' },
      { innings: 2, over: 2, ballInOver: 6, battingTeam: 'England', bowlingTeam: 'India', batter: 'Harry Brook', nonStriker: 'Liam Livingstone', bowler: 'Arshdeep Singh', runsOffBat: 4, commentary: 'Four off the final ball, still short by 5 runs — India hold their nerve!' }
    ];

    for (const d of classicDeliveries) {
      repo.appendBall('ind-eng-classic', { ...d, commentarySource: 'seeded' });
    }
    repo.saveInningsSummary('ind-eng-classic', 1, {
      headline: 'India posted 35/1 in 2.0 overs powered by SKY and Kohli.',
      highlights: [
        'Suryakumar Yadav hammered 13 runs off just 4 balls at a 325.0 strike rate.',
        'Virat Kohli remained unbeaten on 10 off 3 balls with two crisp fours.',
        'Mark Wood struck once, removing Rohit Sharma (11) caught by Jos Buttler.'
      ],
      provider: 'grounded-engine'
    });
    repo.saveInningsSummary('ind-eng-classic', 2, {
      headline: 'England fell 5 runs short at 30/2 in 2.0 overs.',
      highlights: [
        'Jos Buttler led England with 15 runs off 6 balls before falling to Arshdeep Singh.',
        'Jasprit Bumrah bowled a decisive yorker to remove Phil Salt (6).',
        'India defended 19 runs in the final over to seal a thrilling 5-run win.'
      ],
      provider: 'grounded-engine'
    });
  }
}
