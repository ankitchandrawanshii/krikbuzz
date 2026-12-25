import React, { useState } from 'react';
import { Shield, Play, Pause, StepForward, RotateCcw, Zap } from 'lucide-react';
import { api } from '../lib/api.js';

export default function AdminControls({ matchId, simStatus, onUpdated }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  if (matchId !== 'demo') return null;

  async function run(action, extra = {}) {
    setBusy(true);
    setMsg('');
    try {
      const res = await api.simulate('demo', { action, ...extra });
      if (res.status) onUpdated?.(res.status);
      setMsg(action === 'burst' ? `Emitted ${res.emittedCount} balls` : `Action "${action}" done`);
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-amber-400/30 bg-amber-500/5 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
          <Shield className="h-3.5 w-3.5" />
          Admin Simulator Controls
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => run('step')}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            <StepForward className="h-3.5 w-3.5 text-emerald-400" />
            +1 Ball
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => run('burst', { count: 6 })}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5 text-sky-400" />
            +6 Burst
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => run(simStatus?.running ? 'pause' : 'start')}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            {simStatus?.running ? (
              <>
                <Pause className="h-3.5 w-3.5 text-amber-400" />
                Pause
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 text-emerald-400" />
                Resume
              </>
            )}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => run('reset')}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300 transition hover:bg-slate-800 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>
      {msg && <p className="mt-1.5 text-[10px] text-amber-200/80">{msg}</p>}
    </div>
  );
}
