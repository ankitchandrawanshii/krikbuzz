import { config } from '../config/env.js';

/**
 * Determine which external LLM provider is configured, if any.
 */
export function getActiveProvider() {
  if (config.ai.geminiApiKey) return { name: 'gemini', model: config.ai.geminiModel };
  if (config.ai.groqApiKey) return { name: 'groq', model: config.ai.groqModel };
  if (config.ai.openrouterApiKey) return { name: 'openrouter', model: config.ai.openrouterModel };
  return { name: 'grounded-local', model: 'deterministic-v1' };
}

async function callLLM({ systemPrompt, userPrompt, maxTokens = 160, temperature = 0.2 }) {
  const provider = getActiveProvider();
  if (provider.name === 'grounded-local') return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ai.timeoutMs);

  try {
    if (provider.name === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens }
        })
      });
      if (!res.ok) return null;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      return typeof text === 'string' ? text.trim() : null;
    }

    // OpenAI-compatible path for Groq / OpenRouter
    const endpoint =
      provider.name === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
    const apiKey = provider.name === 'groq' ? config.ai.groqApiKey : config.ai.openrouterApiKey;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: provider.model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return typeof text === 'string' ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Numeric hallucination guardrail:
 * Extracts every integer/decimal number in `candidateText` and ensures it exists
 * in the serialized verified `allowedFacts` JSON (allowing common cricket tokens like 1/2/3/4/6? No — STRICT match against facts!).
 */
export function hasUnverifiedNumbers(candidateText, allowedFacts) {
  const allowedText = JSON.stringify(allowedFacts);
  const allowedNums = new Set(allowedText.match(/\d+(?:\.\d+)?/g) || []);
  const candidateNums = candidateText.match(/\d+(?:\.\d+)?/g) || [];
  for (const num of candidateNums) {
    if (!allowedNums.has(num)) {
      return { invalid: true, badNumber: num };
    }
  }
  return { invalid: false, badNumber: null };
}

function deterministicCommentary(ball, scoreboard) {
  const scoreStr = scoreboard ? `${scoreboard.runs}/${scoreboard.wickets}` : '';
  const { batter, bowler, runsOffBat, extras, extraType, isWicket, wicketType, fielder, totalRuns, label } = ball;
  const pick = (arr) => arr[ball.seq % arr.length];

  if (isWicket) {
    const how =
      wicketType === 'bowled'
        ? `cleans up ${ball.playerOut || batter}`
        : wicketType === 'lbw'
          ? `traps ${ball.playerOut || batter} lbw`
          : wicketType === 'stumped'
            ? `has ${ball.playerOut || batter} stumped`
            : wicketType === 'run out'
              ? `sees ${ball.playerOut || batter} run out${fielder ? ` by ${fielder}` : ''}`
              : `dismisses ${ball.playerOut || batter}${fielder ? `, caught by ${fielder}` : ', caught and bowled'}`;
    return `WICKET on ${label}! ${bowler} ${how}; score reads ${scoreStr}.`;
  }
  if (extraType === 'wide') {
    return `Wide ball from ${bowler} on ${label}, adding ${extras} extra run${extras === 1 ? '' : 's'} (${scoreStr}).`;
  }
  if (extraType === 'noball') {
    return runsOffBat > 0
      ? `No-ball on ${label}! ${batter} hits ${runsOffBat} off ${bowler} for ${totalRuns} total (${scoreStr}).`
      : `No-ball from ${bowler} on ${label}, ${extras} extra run awarded (${scoreStr}).`;
  }
  if (extraType === 'bye' || extraType === 'legbye') {
    const labelType = extraType === 'bye' ? 'bye' : 'leg-bye';
    return `${extras} ${labelType}${extras === 1 ? '' : 's'} off ${bowler} on ${label}, taking ${ball.battingTeam} to ${scoreStr}.`;
  }
  if (runsOffBat === 6) {
    return pick([
      `SIX! ${batter} launches ${bowler} into the stands on ${label} (${scoreStr}).`,
      `Maximum! ${batter} sends ${bowler} soaring for 6 on ${label} — ${scoreStr}.`,
      `Huge strike! ${batter} clears the rope off ${bowler} for 6 (${scoreStr}).`
    ]);
  }
  if (runsOffBat === 4) {
    return pick([
      `FOUR! ${batter} finds the fence off ${bowler} on ${label} (${scoreStr}).`,
      `Cracking boundary! ${batter} drives ${bowler} for 4 on ${label} (${scoreStr}).`,
      `Four runs! Clean timing from ${batter} against ${bowler} (${scoreStr}).`
    ]);
  }
  if (runsOffBat === 0) {
    return pick([
      `Dot ball on ${label}: ${bowler} keeps ${batter} quiet (${scoreStr}).`,
      `No run on ${label}; tidy line from ${bowler} to ${batter} (${scoreStr}).`,
      `Defended cleanly by ${batter} off ${bowler} on ${label} (${scoreStr}).`
    ]);
  }
  return `${runsOffBat} run${runsOffBat === 1 ? '' : 's'} on ${label} as ${batter} works ${bowler} around (${scoreStr}).`;
}

/**
 * M6(a): One line of commentary generated ONLY from ball data.
 * Never throws; never blocks the live feed when called asynchronously.
 */
export async function generateBallCommentary(ball, scoreboard) {
  const facts = {
    label: ball.label,
    batter: ball.batter,
    bowler: ball.bowler,
    battingTeam: ball.battingTeam,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    playerOut: ball.playerOut,
    fielder: ball.fielder,
    score: scoreboard ? `${scoreboard.runs}/${scoreboard.wickets}` : undefined,
    overs: scoreboard?.overs
  };

  const provider = getActiveProvider();
  if (provider.name !== 'grounded-local') {
    const llmText = await callLLM({
      systemPrompt:
        'You are a concise cricket commentator. Write EXACTLY ONE lively sentence (max 140 chars) describing ONLY the ball JSON provided. Never invent shots, speeds, distances, crowd details, or numbers not in the JSON.',
      userPrompt: `Ball data: ${JSON.stringify(facts)}`,
      maxTokens: 70,
      temperature: 0.3
    });
    if (llmText) {
      const oneLine = llmText.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').slice(0, 180);
      if (!hasUnverifiedNumbers(oneLine, facts).invalid) {
        return { commentary: oneLine, source: provider.name };
      }
    }
  }

  return {
    commentary: deterministicCommentary(ball, scoreboard),
    source: 'grounded-local'
  };
}

/**
 * G2: AI innings summary with 3 strictly fact-grounded highlights.
 */
export async function generateInningsSummary(inningsStats, match) {
  const topBatter = [...(inningsStats.batters || [])].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topBowler = [...(inningsStats.bowlers || [])].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;
  const bestOver = [...(inningsStats.overSummaries || [])].sort((a, b) => b.runs - a.runs)[0] || null;

  const facts = {
    matchTitle: match.title,
    innings: inningsStats.innings,
    battingTeam: inningsStats.battingTeam,
    bowlingTeam: inningsStats.bowlingTeam,
    runs: inningsStats.runs,
    wickets: inningsStats.wickets,
    overs: inningsStats.overs,
    runRate: inningsStats.runRate,
    fours: inningsStats.fours,
    sixes: inningsStats.sixes,
    extras: inningsStats.extras.total,
    topBatter: topBatter ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls, fours: topBatter.fours, sixes: topBatter.sixes } : null,
    topBowler: topBowler ? { name: topBowler.name, wickets: topBowler.wickets, runs: topBowler.runs, overs: topBowler.overs } : null,
    bestOver: bestOver ? { over: bestOver.over, runs: bestOver.runs, bowler: bestOver.bowler } : null
  };

  const fallbackHighlights = [
    topBatter
      ? `${topBatter.name} top-scored with ${topBatter.runs} off ${topBatter.balls} ball${topBatter.balls === 1 ? '' : 's'} (${topBatter.fours}x4, ${topBatter.sixes}x6).`
      : `${inningsStats.battingTeam} scored ${inningsStats.runs} runs in ${inningsStats.overs} overs.`,
    topBowler
      ? `${topBowler.name} led ${inningsStats.bowlingTeam}'s attack with ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs.`
      : `${inningsStats.bowlingTeam} took ${inningsStats.wickets} wicket${inningsStats.wickets === 1 ? '' : 's'} across ${inningsStats.overs} overs.`,
    bestOver
      ? `Over ${bestOver.over} was the biggest, yielding ${bestOver.runs} runs off ${bestOver.bowler}. Total boundaries: ${inningsStats.fours} fours, ${inningsStats.sixes} sixes.`
      : `Team run rate stood at ${inningsStats.runRate} with ${inningsStats.fours} fours, ${inningsStats.sixes} sixes, and ${inningsStats.extras.total} extras.`
  ];

  const fallbackHeadline = `${inningsStats.battingTeam} finished on ${inningsStats.runs}/${inningsStats.wickets} in ${inningsStats.overs} overs (RR ${inningsStats.runRate}).`;

  const provider = getActiveProvider();
  if (provider.name !== 'grounded-local') {
    const raw = await callLLM({
      systemPrompt:
        'Return strict JSON {"headline":"...","highlights":["...","...","..."]} with EXACTLY 3 concise highlights using ONLY numbers and names from the provided innings JSON. Do not invent stats.',
      userPrompt: JSON.stringify(facts),
      maxTokens: 200,
      temperature: 0.2
    });
    if (raw) {
      try {
        const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        if (
          typeof parsed.headline === 'string' &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          parsed.highlights.every((h) => typeof h === 'string') &&
          !hasUnverifiedNumbers(`${parsed.headline} ${parsed.highlights.join(' ')}`, facts).invalid
        ) {
          return {
            headline: parsed.headline.slice(0, 180),
            highlights: parsed.highlights.map((h) => h.slice(0, 200)),
            provider: provider.name
          };
        }
      } catch {
        // Fallback below
      }
    }
  }

  return { headline: fallbackHeadline, highlights: fallbackHighlights, provider: 'grounded-local' };
}

/**
 * M5: Chat moderation blocking abuse, harassment, hate speech, threats, profanity, spam.
 * Keeps legitimate cricket excitement ("Six!", "Out him!", "Unbelievable bowling!") allowed.
 */
const MODERATION_RULES = [
  {
    category: 'threat',
    pattern: /\b(kill\s+(you|yourself|urself|him|her|them)|murder|shoot\s+you|i\s+will\s+hurt\s+you|go\s+die|die\s+in|hang\s+yourself|kys)\b/i,
    reason: 'Violent threats or self-harm encouragement are not allowed.'
  },
  {
    category: 'hate_speech',
    pattern: /\b(n[i1!]gg[ae3]r|f[a@]gg[o0]t|k[i1]ke|ch[i1]nk|p[a@]k[i1]\s+(scum|dog|bastard)|go\s+back\s+to\s+your\s+country|terrorist\s+scum)\b/i,
    reason: 'Hate speech or slurs are not permitted in fan chat.'
  },
  {
    category: 'profanity',
    pattern: /\b(f+u+c+k+\w*|s+h+i+t+\w*|b+i+t+c+h+\w*|a+s+s+h+o+l+e+\w*|b+a+s+t+a+r+d+\w*|m+o+t+h+e+r+f+\w*|c+u+n+t+\w*|d+i+c+k+h+e+a+d+|b+h+e+n+c+h+o+d+|m+a+d+a+r+c+h+o+d+|c+h+u+t+i+y+a+|b+s+d+k+|m+c+|b+c+)\b/i,
    reason: 'Abusive language or profanity is blocked by moderation.'
  },
  {
    category: 'harassment',
    pattern: /\b(you\s+(are|r)\s+(an?\s+)?(idiot|moron|loser|trash|garbage|retard|stupid|dumbass)|stfu|shut\s+the\s+hell\s+up|retard(ed)?|dumbass|scumbag|piece\s+of\s+trash|kill\s+your\s+career|worst\s+human)\b/i,
    reason: 'Personal abuse and harassment are not allowed.'
  },
  {
    category: 'spam',
    pattern: /(https?:\/\/\S+\.(ru|xyz|zip|click|loan|top)\b|\b(free\s+crypto|claim\s+airdrop|guaranteed\s+fix|match\s+fixing\s+tips|telegram\s+vip\s+tips|whatsapp\s+\+?\d{9,})\b)/i,
    reason: 'Spam, betting tips, or suspicious links are blocked.'
  }
];

function normalizeForModeration(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/(.)\1{2,}/g, '$1$1');
}

export async function moderateChatMessage(text) {
  const clean = String(text || '').trim();
  const normalized = normalizeForModeration(clean);

  for (const rule of MODERATION_RULES) {
    if (rule.pattern.test(clean) || rule.pattern.test(normalized)) {
      return {
        allowed: false,
        category: rule.category,
        reason: rule.reason,
        provider: 'moderation-guard'
      };
    }
  }

  // Optional LLM secondary moderation check if key configured
  const provider = getActiveProvider();
  if (provider.name !== 'grounded-local') {
    const raw = await callLLM({
      systemPrompt:
        'You moderate live cricket fan chat. Reply strictly with JSON {"allowed":true} or {"allowed":false,"category":"abuse|threat|hate|spam","reason":"short reason"}. Allow normal cricket passion like "Six!", "Out him!", "Destroy the bowling!", "What a joke of an appeal!". Block real abuse, insults, threats, hate speech, sexual content, or spam.',
      userPrompt: `Message: ${JSON.stringify(clean)}`,
      maxTokens: 60,
      temperature: 0
    });
    if (raw) {
      try {
        const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed && parsed.allowed === false) {
          return {
            allowed: false,
            category: parsed.category || 'abuse',
            reason: parsed.reason || 'Message flagged as abusive by AI moderation.',
            provider: provider.name
          };
        }
      } catch {
        // Ignore malformed moderator output; deterministic guard already ran
      }
    }
  }

  return {
    allowed: true,
    category: null,
    reason: null,
    provider: provider.name
  };
}

/**
 * M6(b): "Ask the match" — strictly grounded in stored match data.
 * Never invents numbers. Explicitly refuses unanswerable questions.
 */
const OUT_OF_SCOPE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|forecast|wind\s+speed|dew|cloud|mausam|barish|baaris)\b/i,
  /\b(pitch\s+report|grass\s+cover|soil|toss\s+winner|who\s+won\s+the\s+toss|coin\s+flip|toss\s+kisne)\b/i,
  /\b(umpire|referee|commentator\s+name|broadcaster|tv\s+channel|streaming|hotstar|ticket\s+price|attendance|crowd\s+size|capacity)\b/i,
  /\b(who\s+will\s+win|predict|prediction|odds|betting|dream11|fantasy\s+team|kon\s+jeetega|kaun\s+jeetega|koun\s+jeetega|next\s+world\s+cup|world\s+cup\s+20\d\d|ipl\s+20\d\d|champion\s+in\s+20\d\d)\b/i,
  /\b(career\s+(runs|wickets|average|stats)|all[- ]time|test\s+ranking|icc\s+ranking|odi\s+record|net\s+worth|salary|wife|girlfriend|age\s+of|birthday|jersey\s+number|coach|president|prime\s+minister|stock\s+price|recipe|capital\s+of|bitcoin|crypto)\b/i,
  /\b(injury|hamstring|medical|bench|dressing\s+room|auction|contract|sponsor)\b/i
];

function buildMatchFactsSummary(state, balls) {
  const allBatters = [];
  const allBowlers = [];
  for (const inn of state.innings) {
    for (const b of inn.batters) allBatters.push({ ...b, team: inn.battingTeam, innings: inn.innings });
    for (const bw of inn.bowlers) allBowlers.push({ ...bw, team: inn.bowlingTeam, innings: inn.innings });
  }
  const bestOver = state.innings
    .flatMap((i) => i.overSummaries.map((o) => ({ ...o, team: i.battingTeam })))
    .sort((a, b) => b.runs - a.runs)[0] || null;

  return {
    title: state.title,
    venue: state.venue,
    status: state.status,
    currentInnings: state.currentInnings,
    totalOvers: state.totalOvers,
    target: state.target,
    winner: state.winner,
    resultText: state.resultText,
    totalDeliveries: balls.length,
    scoreboard: state.scoreboard,
    topScorer: state.topScorer,
    topWicketTaker: state.topWicketTaker,
    bestOver,
    innings: state.innings.map((inn) => ({
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      legalBalls: inn.legalBalls,
      runRate: inn.runRate,
      fours: inn.fours,
      sixes: inn.sixes,
      dotBalls: inn.dotBalls,
      extras: inn.extras,
      isComplete: inn.isComplete,
      batters: inn.batters,
      bowlers: inn.bowlers,
      fallOfWickets: inn.fallOfWickets,
      overSummaries: inn.overSummaries
    })),
    allBatters,
    allBowlers,
    lastBall: state.lastBall
      ? {
          seq: state.lastBall.seq,
          label: state.lastBall.label,
          batter: state.lastBall.batter,
          bowler: state.lastBall.bowler,
          totalRuns: state.lastBall.totalRuns,
          runsOffBat: state.lastBall.runsOffBat,
          isWicket: state.lastBall.isWicket,
          extraType: state.lastBall.extraType,
          display: state.lastBall.display
        }
      : null
  };
}

function deterministicAnswer(question, facts, state) {
  const q = question.toLowerCase().replace(/\s+/g, ' ').trim();

  // No data yet
  if (facts.totalDeliveries === 0) {
    return {
      answer: "No balls have been bowled in this match yet, so I don't have any match statistics to report.",
      refused: true,
      grounded: true
    };
  }

  // Explicit out-of-scope checks (English + Hinglish)
  for (const pat of OUT_OF_SCOPE_PATTERNS) {
    if (pat.test(q)) {
      return {
        answer:
          "I can't answer that from the stored match data. I only have live ball-by-ball records, scores, current batters/bowler, batting/bowling figures, overs, extras, and fall of wickets for this match.",
        refused: true,
        grounded: true
      };
    }
  }

  // Match specific player mentions against stored batters & bowlers
  const allPlayerNames = new Map();
  for (const b of facts.allBatters) {
    allPlayerNames.set(b.name.toLowerCase(), b.name);
    for (const part of b.name.toLowerCase().split(/\s+/)) {
      if (part.length >= 4) allPlayerNames.set(part, b.name);
    }
  }
  for (const bw of facts.allBowlers) {
    allPlayerNames.set(bw.name.toLowerCase(), bw.name);
    for (const part of bw.name.toLowerCase().split(/\s+/)) {
      if (part.length >= 4) allPlayerNames.set(part, bw.name);
    }
  }

  const matchedPlayer = [...allPlayerNames.entries()].find(([key]) =>
    new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(q)
  );

  // Collect ALL matching grounded answer sections so multi-part questions
  // (e.g. "abhi kon batting ker rha kon kon out ho gaya") get a complete answer!
  const sections = [];
  const activeInn = facts.innings[facts.currentInnings - 1];

  // Specific player stats (English + Hinglish)
  if (
    matchedPlayer &&
    /\b(how many|runs?|score|scored|balls?|strike|wickets?|economy|overs?|did|stats?|doing|out|fours?|six(es)?|kitne|kitna|banaye|liye|khela|daale|batao)\b/i.test(q)
  ) {
    const playerName = matchedPlayer[1];
    const bStats = facts.allBatters.find((b) => b.name === playerName);
    const bwStats = facts.allBowlers.find((bw) => bw.name === playerName);
    const parts = [];
    if (bStats) {
      parts.push(
        `${playerName} (${bStats.team}) scored ${bStats.runs} run${bStats.runs === 1 ? '' : 's'} off ${bStats.balls} ball${bStats.balls === 1 ? '' : 's'} (${bStats.fours} fours, ${bStats.sixes} sixes, SR ${bStats.strikeRate}, ${bStats.isOut ? bStats.dismissal : 'not out'}).`
      );
    }
    if (bwStats) {
      parts.push(
        `With the ball, ${playerName} bowled ${bwStats.overs} overs for ${bwStats.runs} runs and ${bwStats.wickets} wicket${bwStats.wickets === 1 ? '' : 's'} (economy ${bwStats.economy}).`
      );
    }
    if (parts.length > 0) sections.push(parts.join(' '));
  }

  // Currently batting / on crease / striker (English + Hinglish)
  const asksBattingNow =
    /\b(batting|bat\s*(kar|ker|kr)\s*rah|khel\s*rah|crease|on\s*strike|striker|not\s*out|batters?\s*(at|on|right|now|kon|kaun|koun)|who\s*(is|are|'s)?\s*(currently\s*)?batting|abhi\s*(kon|kaun|koun)\s*(bat|khel))\b/i.test(q);
  if (asksBattingNow && !matchedPlayer) {
    const notOut = (activeInn?.batters || []).filter((b) => !b.isOut);
    if (state.status === 'completed') {
      sections.push(`The match has ended (${facts.resultText}).`);
    } else if (notOut.length === 0) {
      sections.push(`No batters are currently recorded at the crease for ${activeInn?.battingTeam || 'the batting team'}.`);
    } else {
      const list = notOut
        .slice(-2)
        .map((b) => `${b.name} (${b.runs} off ${b.balls}, SR ${b.strikeRate})`)
        .join(' and ');
      sections.push(`Currently batting for ${activeInn.battingTeam}: ${list}.`);
    }
  }

  // Currently bowling (English + Hinglish)
  const asksBowlingNow =
    /\b(bowling|balling|bowler\s*(kon|kaun|koun|now|current)|who\s*(is|'s)?\s*(currently\s*)?bowling|(kon|kaun|koun)\s*(bowl|ball)\s*(kar|ker|kr|daal))\b/i.test(q);
  if (asksBowlingNow && !matchedPlayer && facts.lastBall) {
    const bw = (activeInn?.bowlers || []).find((x) => x.name === facts.lastBall.bowler);
    sections.push(
      bw
        ? `Current bowler: ${bw.name} (${bw.overs} ov, ${bw.wickets}/${bw.runs}, econ ${bw.economy}).`
        : `Current bowler: ${facts.lastBall.bowler}.`
    );
  }

  // Out / Fall of wickets / Dismissals (English + Hinglish)
  const asksOut =
    /\b(fall\s*of\s*wicket|fow|who\s*(all\s*)?(got|is|are|were)\s*out|wickets?\s*fallen|dismissals?|kon\s*(kon\s*)?out|kaun\s*(kaun\s*)?out|koun\s*(koun\s*)?out|out\s*(ho\s*gaya|ho\s*gaye|hua|hue|hai|hain|list)|kitne\s*(out|wicket\s*gir))\b/i.test(q);
  if (asksOut && !matchedPlayer) {
    const outLines = facts.innings.flatMap((i) =>
      i.fallOfWickets.map((f) => {
        const bRec = i.batters.find((b) => b.name === f.batter);
        const detail = bRec?.dismissal && bRec.dismissal !== 'not out' ? `, ${bRec.dismissal}` : '';
        return `${f.batter} at ${f.score} (${f.over} ov${detail})`;
      })
    );
    if (outLines.length === 0) {
      sections.push('No wickets have fallen yet in this match.');
    } else {
      sections.push(`Out so far (${outLines.length}): ${outLines.join('; ')}.`);
    }
  }

  // Top scorer / highest scorer / most runs (English + Hinglish)
  if (
    /\b(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*run|best\s*bat(ter|sman)|who\s*(is\s*)?(scoring|scored)\s*the?\s*most|orange\s*cap|(sabse|sbse)\s*(zyada|jyada|zada)\s*runs?|zyada\s*runs?\s*(kiske|kisne))\b/i.test(q)
  ) {
    const ts = facts.topScorer;
    if (ts) {
      sections.push(
        `${ts.name} (${ts.team}) is the top scorer with ${ts.runs} run${ts.runs === 1 ? '' : 's'} off ${ts.balls} ball${ts.balls === 1 ? '' : 's'} (${ts.fours} fours, ${ts.sixes} sixes, SR ${ts.strikeRate}).`
      );
    }
  }

  // Top wicket taker / best bowler / most wickets (English + Hinglish)
  if (
    /\b(top\s*wicket|most\s*wickets|leading\s*wicket|best\s*bowler|purple\s*cap|highest\s*wicket|who\s*took\s*(the\s*)?most|(sabse|sbse)\s*(zyada|jyada|zada)\s*wickets?|wickets?\s*kisne\s*li)\b/i.test(q)
  ) {
    const tw = facts.topWicketTaker;
    if (!tw || tw.wickets === 0) {
      sections.push('No bowler has taken a wicket yet in this match.');
    } else {
      sections.push(
        `${tw.name} (${tw.team}) leads the wicket-takers with ${tw.wickets} wicket${tw.wickets === 1 ? '' : 's'} for ${tw.runs} runs in ${tw.overs} overs (economy ${tw.economy}).`
      );
    }
  }

  // Extras
  if (/\b(extras?|wides?|no[- ]?balls?|byes?|leg[- ]?byes?)\b/i.test(q)) {
    const lines = facts.innings
      .filter((i) => i.legalBalls > 0 || i.extras.total > 0)
      .map(
        (i) =>
          `${i.battingTeam}: ${i.extras.total} extras (${i.extras.wides} wd, ${i.extras.noBalls} nb, ${i.extras.byes} b, ${i.extras.legByes} lb)`
      );
    if (lines.length > 0) sections.push(`${lines.join('; ')}.`);
  }

  // Boundaries / sixes / fours (English + Hinglish)
  if (/\b(six|sixes|four|fours|boundar(y|ies)|chauke?|chhakke?|chakka|chaka|kitne\s*[46])\b/i.test(q)) {
    const totalFours = facts.innings.reduce((s, i) => s + i.fours, 0);
    const totalSixes = facts.innings.reduce((s, i) => s + i.sixes, 0);
    sections.push(
      `Across the match there have been ${totalFours} fours and ${totalSixes} sixes. In the current innings (${activeInn.battingTeam}), there are ${activeInn.fours} fours and ${activeInn.sixes} sixes.`
    );
  }

  // Highest-scoring / biggest / best over (English + Hinglish)
  if (/\b(biggest\s*over|highest\s*over|most\s*expensive\s*over|best\s*over|highest[- ]scoring\s*over|(sabse|sbse)\s*(bada|mehnga|mehenga)\s*over)\b/i.test(q)) {
    if (facts.bestOver) {
      sections.push(
        `Innings ${facts.bestOver.innings}, Over ${facts.bestOver.over} (${facts.bestOver.team} vs ${facts.bestOver.bowler}) is the highest-scoring over with ${facts.bestOver.runs} runs and ${facts.bestOver.wickets} wicket${facts.bestOver.wickets === 1 ? '' : 's'}.`
      );
    }
  }

  // Last ball / latest delivery (English + Hinglish)
  if (/\b(last\s*ball|latest\s*ball|previous\s*ball|what\s*just\s*happened|recent\s*ball|pichli\s*ball|abhi\s*kya\s*hua)\b/i.test(q)) {
    const lb = facts.lastBall;
    sections.push(
      `Ball ${lb.label} (seq #${lb.seq}): ${lb.batter} vs ${lb.bowler} — ${lb.isWicket ? 'WICKET!' : `${lb.totalRuns} run${lb.totalRuns === 1 ? '' : 's'}`}${lb.extraType ? ` (${lb.extraType})` : ''}.`
    );
  }

  // Target / chase / required run rate / need (English + Hinglish)
  if (/\b(target|need|required|chase|chasing|how\s*many\s*to\s*win|rrr|kitne\s*(runs?\s*)?chahiye|jeetne\s*ke\s*liye)\b/i.test(q)) {
    if (!facts.target) {
      sections.push(
        `The first innings is still in progress (${state.scoreboard.battingTeam} ${state.scoreboard.runs}/${state.scoreboard.wickets} in ${state.scoreboard.overs} overs), so no target has been set yet.`
      );
    } else {
      sections.push(facts.resultText);
    }
  }

  // Winner / result (past tense — future "who will win / kon jeetega" already refused above)
  if (/\b(who\s*won|winner|result|won\s*the\s*match|status|(kon|kaun|koun)\s*(jeet\s*gaya|jeeta))\b/i.test(q)) {
    sections.push(facts.resultText);
  }

  // Run rate
  if (/\b(run\s*rate|scoring\s*rate|crr|economy)\b/i.test(q) && !matchedPlayer && !asksBowlingNow) {
    const sb = state.scoreboard;
    sections.push(
      `${sb.battingTeam} are scoring at ${sb.runRate} runs per over (${sb.runs}/${sb.wickets} in ${sb.overs} overs)${sb.requiredRunRate !== null ? `, with a required run rate of ${sb.requiredRunRate}` : ''}.`
    );
  }

  // Venue (English + Hinglish)
  if (/\b(venue|stadium|where\s*is\s*the\s*match|ground|kaha\s*(ho|chal)\s*rah|match\s*kaha)\b/i.test(q)) {
    sections.push(`This match is being played at ${facts.venue}.`);
  }

  // Return combined grounded answer if one or more specific intents matched
  if (sections.length > 0) {
    return {
      answer: [...new Set(sections)].join(' '),
      refused: false,
      grounded: true
    };
  }

  // Current score / scoreboard / overs / summary fallback (English + Hinglish)
  if (
    /\b(score|scorecard|summary|overs?|how\s*many\s*runs|what\s*is\s*happening|match\s*state|current|balls?\s*bowled|dot\s*balls?|kitne\s*(run|over)|kya\s*chal\s*rah|match\s*ka\s*haal)\b/i.test(q)
  ) {
    const sb = state.scoreboard;
    const totalDots = facts.innings.reduce((s, i) => s + i.dotBalls, 0);
    return {
      answer: `${sb.battingTeam} are ${sb.runs}/${sb.wickets} in ${sb.overs}/${sb.totalOvers} overs (RR ${sb.runRate}). ${facts.resultText}. Total deliveries recorded: ${facts.totalDeliveries} (${totalDots} dot ball${totalDots === 1 ? '' : 's'}).`,
      refused: false,
      grounded: true
    };
  }

  // Unrecognized or unsupported question: refuse safely instead of guessing!
  return {
    answer:
      "I can't answer that from the stored match data. Try asking who is batting or out right now, the score, top scorer, leading wicket-taker, boundaries, extras, last ball, run rate, target, or a player in this match.",
    refused: true,
    grounded: true
  };
}

export async function answerMatchQuestion(question, state, balls) {
  const cleanQ = String(question || '').trim();
  if (!cleanQ) {
    return { answer: 'Please ask a question about the match.', refused: true, grounded: true, provider: 'grounded-local' };
  }

  const facts = buildMatchFactsSummary(state, balls);
  const det = deterministicAnswer(cleanQ, facts, state);

  // If deterministic guard refused an out-of-scope question or match has no balls, return immediately
  if (det.refused) {
    return { ...det, provider: 'grounded-local' };
  }

  const provider = getActiveProvider();
  if (provider.name !== 'grounded-local') {
    const compactFacts = {
      title: facts.title,
      venue: facts.venue,
      resultText: facts.resultText,
      scoreboard: facts.scoreboard,
      topScorer: facts.topScorer,
      topWicketTaker: facts.topWicketTaker,
      bestOver: facts.bestOver,
      lastBall: facts.lastBall,
      innings: facts.innings.map((i) => ({
        innings: i.innings,
        battingTeam: i.battingTeam,
        runs: i.runs,
        wickets: i.wickets,
        overs: i.overs,
        runRate: i.runRate,
        fours: i.fours,
        sixes: i.sixes,
        dotBalls: i.dotBalls,
        extras: i.extras,
        batters: i.batters.map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, sr: b.strikeRate, out: b.isOut })),
        bowlers: i.bowlers.map((bw) => ({ name: bw.name, overs: bw.overs, runs: bw.runs, wickets: bw.wickets, econ: bw.economy })),
        fow: i.fallOfWickets
      }))
    };

    const llmAnswer = await callLLM({
      systemPrompt:
        'You are Krikbuzz AI match analyst. Answer ONLY from the exact JSON facts provided. Never invent, extrapolate, or estimate any number or fact. If the JSON does not contain the answer, respond strictly with: "I can\'t answer that from the stored match data." Keep answers to 1-2 crisp sentences.',
      userPrompt: `Facts: ${JSON.stringify(compactFacts)}\n\nQuestion: ${cleanQ}`,
      maxTokens: 120,
      temperature: 0.1
    });

    if (llmAnswer) {
      const check = hasUnverifiedNumbers(llmAnswer, compactFacts);
      if (!check.invalid) {
        const refused = /can['’]t answer that from the stored match data/i.test(llmAnswer);
        return {
          answer: llmAnswer,
          refused,
          grounded: true,
          provider: provider.name
        };
      }
    }
  }

  return { ...det, provider: 'grounded-local' };
}
