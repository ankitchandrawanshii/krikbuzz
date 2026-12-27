import React, { useRef, useState } from 'react';
import { Sparkles, Mic, MicOff, Send, Volume2, ShieldCheck, Ban, Loader2 } from 'lucide-react';
import { api } from '../lib/api.js';

const SUGGESTED_QUESTIONS = [
  'Who is batting & who got out?',
  'Who is the top scorer?',
  'Who has the most wickets?',
  'Extras breakdown?',
  'What is the biggest over?',
  "What's the weather today?"
];

export default function AskMatchTab({ matchId }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState([]);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState('');
  const recognitionRef = useRef(null);

  async function ask(rawQ) {
    const clean = (rawQ ?? question).trim();
    if (!clean || loading) return;
    setLoading(true);
    setVoiceNote('');
    if (rawQ === undefined) setQuestion('');

    try {
      const res = await api.askMatch(matchId, clean);
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          question: clean,
          answer: res.answer,
          refused: Boolean(res.refused),
          provider: res.provider || 'grounded-local'
        },
        ...prev
      ]);
    } catch (err) {
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          question: clean,
          answer: err.message || 'Could not reach Ask the Match.',
          refused: true,
          provider: 'error'
        },
        ...prev
      ]);
    } finally {
      setLoading(false);
    }
  }

  function toggleVoice() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNote('Voice input requires Chrome, Edge, or Safari with Speech Recognition support.');
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      setListening(true);
      setVoiceNote('Listening… ask about score, top scorer, wickets, or overs.');
    };
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      setQuestion(transcript);
      setVoiceNote('');
      if (transcript.trim()) {
        ask(transcript);
      }
    };
    rec.onerror = () => {
      setVoiceNote('Could not capture voice. Please check mic permission or type your question.');
      setListening(false);
    };
    rec.onend = () => {
      setListening(false);
    };
    recognitionRef.current = rec;
    rec.start();
  }

  function speakAnswer(text) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    utter.rate = 1.04;
    window.speechSynthesis.speak(utter);
  }

  return (
    <div className="card-glass flex h-[540px] flex-col rounded-2xl p-4">
      <div className="mb-3 border-b border-slate-800/80 pb-2.5">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
          <Sparkles className="h-4 w-4 text-sky-400" />
          Ask the Match AI
        </h3>
        <p className="mt-0.5 text-[11px] text-slate-400">
          Strictly grounded in stored ball-by-ball stats · Never invents numbers
        </p>
      </div>

      {/* Suggested prompts */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => ask(q)}
            className={`rounded-full border px-2.5 py-1 text-[11px] transition disabled:opacity-50 ${
              q.includes('weather')
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200 hover:border-rose-400/60'
                : 'border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-sky-400/50 hover:text-white'
            }`}
          >
            {q}
          </button>
        ))}
      </div>

      {/* Q&A feed */}
      <div className="scroll-thin flex-1 space-y-3 overflow-y-auto pr-1" aria-live="polite">
        {history.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center">
            <Sparkles className="mb-2 h-7 w-7 text-sky-500/50" />
            <p className="text-xs font-medium text-slate-300">Ask anything about this match</p>
            <p className="mt-1 max-w-xs text-[11px] text-slate-500">
              Try a suggested chip above, type a question, or tap the mic to ask by voice. Out-of-scope questions are safely refused!
            </p>
          </div>
        ) : (
          history.map((item) => (
            <article
              key={item.id}
              className="animate-slide-up rounded-xl border border-slate-800 bg-slate-950/70 p-3"
            >
              <p className="text-xs font-semibold text-white">“{item.question}”</p>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">{item.answer}</p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    item.refused
                      ? 'bg-rose-500/15 text-rose-300'
                      : 'bg-sky-500/15 text-sky-300'
                  }`}
                >
                  {item.refused ? <Ban className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
                  {item.refused ? 'Safely refused · no hallucination' : `Grounded · ${item.provider}`}
                </span>
                {'speechSynthesis' in window && (
                  <button
                    type="button"
                    onClick={() => speakAnswer(item.answer)}
                    aria-label="Read answer aloud"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-slate-400 transition hover:bg-slate-800 hover:text-white"
                  >
                    <Volume2 className="h-3 w-3" />
                    Listen
                  </button>
                )}
              </div>
            </article>
          ))
        )}
      </div>

      {voiceNote && (
        <p className="mt-2 text-[11px] text-sky-300" role="status">
          {voiceNote}
        </p>
      )}

      {/* Input row with Voice button (Bonus) */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
        className="mt-2.5 flex items-center gap-2"
      >
        <button
          type="button"
          onClick={toggleVoice}
          aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
          title={listening ? 'Stop listening' : 'Ask the match by voice'}
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
            listening
              ? 'animate-pulse border-rose-400 bg-rose-500 text-white'
              : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-sky-400 hover:text-sky-300'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>

        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about score, batters, bowlers…"
          className="flex-1 rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
        />

        <button
          type="submit"
          disabled={loading || !question.trim()}
          aria-label="Submit question"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-400 text-slate-950 transition hover:bg-sky-300 disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}
