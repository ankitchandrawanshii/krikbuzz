import React, { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert, MessageSquare, Clock, Loader2 } from 'lucide-react';
import { api } from '../lib/api.js';

const QUICK_CHANTS = ['SIX! 🔥', 'What a delivery!', 'WICKET!!', 'Come on India!'];

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function ChatTab({ matchId, user, messages, onRequireAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [alert, setAlert] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  async function sendMessage(rawText) {
    const clean = (rawText ?? text).trim();
    if (!clean) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setSending(true);
    setAlert(null);
    try {
      await api.sendChat(matchId, clean);
      if (rawText === undefined) setText('');
    } catch (err) {
      if (err.status === 422) {
        setAlert({
          type: 'moderation',
          title: 'Blocked by AI moderation (HTTP 422)',
          body: err.message
        });
      } else if (err.status === 429) {
        setAlert({
          type: 'ratelimit',
          title: 'Rate limit reached (5 msgs / 10s)',
          body: err.message
        });
      } else {
        setAlert({
          type: 'error',
          title: 'Message failed',
          body: err.message
        });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="card-glass flex h-[540px] flex-col rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between border-b border-slate-800/80 pb-2.5">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
            <MessageSquare className="h-4 w-4 text-emerald-400" />
            Live Fan Chat
          </h3>
          <p className="text-[11px] text-slate-400">AI-moderated · 5 msgs / 10s limit</p>
        </div>
        <span className="rounded-full bg-slate-900 px-2.5 py-0.5 font-mono-num text-[11px] text-slate-400">
          {messages.length}
        </span>
      </div>

      {/* Messages */}
      <div className="scroll-thin flex-1 space-y-2.5 overflow-y-auto pr-1" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            <MessageSquare className="mb-2 h-7 w-7 text-slate-700" />
            No messages yet. Kick off the match chat!
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = user && msg.userId === user.id;
            return (
              <div
                key={msg.id}
                className={`animate-slide-up flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="mb-0.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                  <span className="font-semibold text-slate-300">{msg.userName}</span>
                  {msg.userRole === 'admin' && (
                    <span className="rounded bg-amber-400/20 px-1 py-0.2 text-[9px] font-bold uppercase text-amber-300">
                      Admin
                    </span>
                  )}
                  <span className="font-mono-num">{formatTime(msg.createdAt)}</span>
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                    isMine
                      ? 'rounded-tr-sm bg-emerald-500/20 text-emerald-50 border border-emerald-400/30'
                      : 'rounded-tl-sm bg-slate-900 text-slate-200 border border-slate-800'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Alert for 422 Moderation / 429 Rate limit */}
      {alert && (
        <div
          role="alert"
          className={`mt-2.5 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            alert.type === 'moderation'
              ? 'border-rose-500/45 bg-rose-500/15 text-rose-100'
              : 'border-amber-400/45 bg-amber-500/15 text-amber-100'
          }`}
        >
          {alert.type === 'moderation' ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          ) : (
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          )}
          <div className="min-w-0">
            <p className="font-bold">{alert.title}</p>
            <p className="text-[11px] opacity-90">{alert.body}</p>
          </div>
        </div>
      )}

      {/* Quick chant buttons */}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {QUICK_CHANTS.map((chant) => (
          <button
            key={chant}
            type="button"
            disabled={sending}
            onClick={() => sendMessage(chant)}
            className="rounded-full border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-emerald-400/40 hover:text-white disabled:opacity-50"
          >
            {chant}
          </button>
        ))}
      </div>

      {/* Input form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="mt-2.5 flex items-center gap-2"
      >
        <label htmlFor="chat-input" className="sr-only">
          Send a chat message
        </label>
        <input
          id="chat-input"
          type="text"
          maxLength={400}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Cheer your team…' : 'Sign in to join fan chat'}
          onFocus={() => {
            if (!user) onRequireAuth();
          }}
          className="flex-1 rounded-xl border border-slate-700/80 bg-slate-950/80 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-400/20"
        />
        <button
          type="submit"
          disabled={sending || (user && !text.trim())}
          aria-label="Send message"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}
