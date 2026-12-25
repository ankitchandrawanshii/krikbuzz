import React, { useState } from 'react';
import { Trophy, Target, Lock, CheckCircle2, Clock, Award, Loader2 } from 'lucide-react';
import { api } from '../lib/api.js';

const BUCKET_OPTIONS = [
  { id: '0-5', label: '0–5 runs', hint: 'Tight over / wickets', accent: 'hover:border-emerald-400/60' },
  { id: '6-10', label: '6–10 runs', hint: 'Balanced scoring', accent: 'hover:border-amber-400/60' },
  { id: '11+', label: '11+ runs', hint: 'Big hitting over', accent: 'hover:border-sky-400/60' }
];

export default function PredictionsTab({
  matchId,
  match,
  user,
  myPredictions,
  leaderboard,
  onRequireAuth,
  onPredictionSaved
}) {
  const [submittingBucket, setSubmittingBucket] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const target = match?.openPredictionTarget;
  const alreadyPredictedTarget = target
    ? myPredictions.find((p) => p.innings === target.innings && p.over === target.over)
    : null;

  async function handlePredict(bucket) {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!target) return;
    setFeedback(null);
    setSubmittingBucket(bucket);
    try {
      await api.submitPrediction(matchId, {
        innings: target.innings,
        over: target.over,
        bucket
      });
      setFeedback({ type: 'ok', text: `Locked in ${bucket} runs for Innings ${target.innings}, Over ${target.over}!` });
      onPredictionSaved?.();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Could not submit prediction.' });
    } finally {
      setSubmittingBucket(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Over Prediction Card */}
      <div className="card-glass rounded-2xl p-4">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Target className="h-4 w-4 text-amber-400" />
              Over Runs Predictor
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              <span className="font-semibold text-emerald-300">10 pts</span> exact bucket ·{' '}
              <span className="font-semibold text-sky-300">3 pts</span> adjacent bucket
            </p>
          </div>
          {target && (
            <span className="rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 font-mono-num text-[11px] font-bold text-amber-300">
              Inn {target.innings} · Ov {target.over}
            </span>
          )}
        </div>

        {!target ? (
          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-4 text-xs text-slate-400">
            <Lock className="h-4 w-4 shrink-0 text-slate-500" />
            <span>
              {match?.status === 'completed'
                ? 'Match finished — predictions are closed. Waiting for the next live loop!'
                : 'No upcoming over open for prediction right now.'}
            </span>
          </div>
        ) : alreadyPredictedTarget ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-3 text-xs">
            <div className="flex items-center gap-2 text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                You picked <strong>{alreadyPredictedTarget.bucket} runs</strong> for Inn {target.innings}, Over {target.over}.
              </span>
            </div>
            <span className="font-mono-num text-[10px] uppercase tracking-wider text-emerald-300">Locked</span>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {BUCKET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={Boolean(submittingBucket)}
                onClick={() => handlePredict(opt.id)}
                className={`group flex flex-col items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/80 px-2 py-3 text-center transition hover:bg-slate-800/90 disabled:opacity-60 ${opt.accent}`}
              >
                {submittingBucket === opt.id ? (
                  <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                ) : (
                  <>
                    <span className="font-display text-sm font-bold text-white">{opt.label}</span>
                    <span className="mt-0.5 text-[10px] text-slate-400 group-hover:text-slate-300">
                      {opt.hint}
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}

        {!user && target && (
          <button
            type="button"
            onClick={onRequireAuth}
            className="mt-3 w-full rounded-lg border border-amber-400/30 bg-amber-400/10 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-400/20"
          >
            Sign in to save your predictions & join the leaderboard
          </button>
        )}

        {feedback && (
          <div
            role="status"
            className={`mt-3 rounded-xl px-3 py-2 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                : 'border border-rose-500/35 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* My Predictions History */}
      {user && myPredictions.length > 0 && (
        <div className="card-glass rounded-2xl p-4">
          <h4 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
            <Clock className="h-3.5 w-3.5 text-sky-400" />
            Your Predictions
          </h4>
          <div className="scroll-thin max-h-40 space-y-1.5 overflow-y-auto pr-1">
            {myPredictions.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono-num text-slate-400">
                    I{p.innings}·O{p.over}
                  </span>
                  <span className="ml-2 font-semibold text-white">{p.bucket}</span>
                  {p.scoredAt && (
                    <span className="ml-2 text-slate-500">
                      (actual: {p.actualRuns} → {p.actualBucket})
                    </span>
                  )}
                </div>
                {p.scoredAt ? (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono-num text-[11px] font-bold ${
                      p.points === 10
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : p.points === 3
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    +{p.points} pts
                  </span>
                ) : (
                  <span className="text-[11px] text-amber-300">Pending</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Leaderboard */}
      <div className="card-glass rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
            <Trophy className="h-4 w-4 text-amber-400" />
            Live Leaderboard
          </h3>
          <span className="text-[11px] text-slate-500">{leaderboard.length} players</span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
            <Award className="mx-auto mb-2 h-6 w-6 text-slate-600" />
            No predictions scored yet. Be the first fan on the board!
          </div>
        ) : (
          <ol className="space-y-1.5">
            {leaderboard.map((row) => {
              const isMe = user && row.userId === user.id;
              return (
                <li
                  key={row.userId}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs ${
                    isMe
                      ? 'border-amber-400/45 bg-amber-400/10'
                      : 'border-slate-800/80 bg-slate-950/60'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full font-mono-num text-[11px] font-bold ${
                        row.rank === 1
                          ? 'bg-amber-400 text-slate-950'
                          : row.rank === 2
                            ? 'bg-slate-300 text-slate-950'
                            : row.rank === 3
                              ? 'bg-orange-600 text-white'
                              : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {row.rank}
                    </span>
                    <div>
                      <p className="font-semibold text-white">
                        {row.name}
                        {isMe && <span className="ml-1.5 text-[10px] text-amber-300">(you)</span>}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {row.exactHits} exact · {row.nearHits} close · {row.predictions} picks
                      </p>
                    </div>
                  </div>
                  <span className="font-display tabular-nums text-base font-bold text-amber-300">
                    {row.points}
                    <span className="ml-0.5 text-[10px] font-normal text-slate-500">pts</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
